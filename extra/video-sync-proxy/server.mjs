import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM_HOST = process.env.UPSTREAM_HOST || '127.0.0.1';
const UPSTREAM_PORT = Number(process.env.UPSTREAM_PORT || 47777);
const LISTEN_HOST = process.env.LISTEN_HOST || '127.0.0.1';
const LISTEN_PORT = Number(process.env.PORT || 47778);
const STORAGE_DIR = path.resolve(process.env.MYTABS_STORAGE_DIR || path.join(__dirname, 'tabs'));
const MAP_PATH = process.env.MYTABS_VIDEO_MAP || path.resolve(__dirname, 'video-tabs.json');
const SYNC_MANIFEST_PATH = process.env.MYTABS_SYNC_MANIFEST || path.resolve(__dirname, 'mytabs-synced.json');
const UPSTREAM_URL = `http://${UPSTREAM_HOST}:${UPSTREAM_PORT}`;
const OVERLAY_PATH = path.join(__dirname, 'overlay.js');
const SUPPORTED_EXTS = new Set(['.gp', '.gpx', '.gp3', '.gp4', '.gp5', '.musicxml', '.capx']);

let latestCookie = '';
let syncing = false;
let syncWriteFailure = '';
let debounceTimer = null;

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function listTabFiles(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      listTabFiles(full, out);
    } else if (e.isFile() && SUPPORTED_EXTS.has(path.extname(e.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function readManifest() {
  try {
    const manifest = JSON.parse(fs.readFileSync(SYNC_MANIFEST_PATH, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new Error('Invalid sync manifest');
    }
    return manifest;
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

function writeManifest(manifest) {
  fs.mkdirSync(path.dirname(SYNC_MANIFEST_PATH), { recursive: true });
  const temp = `${SYNC_MANIFEST_PATH}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, SYNC_MANIFEST_PATH);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function getHash(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function getFolderPath(filePath) {
  const parent = path.relative(STORAGE_DIR, path.dirname(filePath));
  const folderPath = parent ? parent.split(path.sep) : [];
  if (folderPath.length > 32 || folderPath.some(
    segment => segment.length > 255 || segment === '.' || segment === '..' || /[/\\\p{Cc}]/u.test(segment)
  )) {
    throw new Error('Unsupported folder name or nesting depth');
  }
  return folderPath;
}

function sameFolder(a, b) {
  return Array.isArray(a) && a.length === b.length && a.every((name, i) => name === b[i]);
}

function syncRequest(endpoint, cookie, options = {}) {
  return fetch(UPSTREAM_URL + endpoint, {
    ...options,
    redirect: 'error',
    headers: { ...options.headers, cookie }
  });
}

async function syncJson(endpoint, cookie, options) {
  const response = await syncRequest(endpoint, cookie, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw new Error(data.msg || `HTTP ${response.status}`);
  }
  return data;
}

async function syncStorage(cookie, dryRun = false, requireSession = false) {
  if (!cookie || syncing || !fs.existsSync(STORAGE_DIR)) {
    return { skipped: true, reason: !cookie ? 'no-session' : syncing ? 'busy' : 'missing-storage-dir' };
  }
  if (!dryRun && syncWriteFailure) throw new Error(syncWriteFailure);
  syncing = true;
  const imported = [];
  const updated = [];
  const changes = [];
  const errors = [];
  try {
    // Authenticate explicit requests before exposing names or filesystem errors.
    const library = requireSession ? await syncJson('/api/tabs', cookie) : undefined;
    const manifest = readManifest();
    const groups = new Map();
    for (const filePath of listTabFiles(STORAGE_DIR).sort()) {
      let bytes;
      try {
        bytes = fs.readFileSync(filePath);
      } catch (err) {
        errors.push({ file: path.basename(filePath), msg: err.message });
        continue;
      }
      if (!bytes.length) continue;
      const hash = getHash(bytes);
      let paths = groups.get(hash);
      if (!paths) groups.set(hash, paths = []);
      paths.push(filePath);
    }

    const pending = [];
    for (const [hash, paths] of groups) {
      const known = manifest[hash];
      const filePath = paths.includes(known?.path) ? known.path : paths[0];
      try {
        const folderPath = getFolderPath(filePath);
        if (dryRun || !known || known.path !== filePath || !sameFolder(known.folderPath, folderPath)) {
          pending.push({ hash, known, filePath, folderPath });
        }
      } catch (err) {
        errors.push({ file: path.basename(filePath), msg: err.message });
      }
    }
    if (!dryRun && !pending.length) return { ok: true, imported, updated, errors };
    const { tabs } = library ?? await syncJson('/api/tabs', cookie);
    if (!Array.isArray(tabs)) throw new Error('Invalid upstream tab list');
    const byId = new Map(tabs.map(tab => [String(tab.id), tab]));

    for (const { hash, known, filePath, folderPath } of pending) {
      const fileName = path.basename(filePath);
      let id;
      try {
        if (known) {
          id = String(known.id);
          const tab = byId.get(id);
          if (!tab || !/^\d+$/.test(id)) throw new Error('Saved tab ID is missing from the server');
          // Old manifests lack folderPath. Check the corresponding server file on backfill
          // and moves before updating the existing ID.
          const moved = known.path !== filePath || !sameFolder(known.folderPath, folderPath);
          const changed = !sameFolder(tab.folderPath ?? [], folderPath);
          if (!moved && !changed) continue;
          const source = await syncRequest(`/api/tab/${id}/file`, cookie);
          if (!source.ok) throw new Error(`Could not verify saved tab ID (HTTP ${source.status})`);
          if (getHash(Buffer.from(await source.arrayBuffer())) !== hash) {
            throw new Error('Saved tab ID points to a different score');
          }
          if (dryRun) {
            if (changed) changes.push({ action: 'move', id, file: fileName, folderPath });
            continue;
          }
          if (changed) {
            await syncJson(`/api/tab/${id}/folder`, cookie, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ folderPath })
            });
            updated.push({ id, file: fileName, folderPath });
          }
        } else {
          if (dryRun) {
            changes.push({ action: 'import', file: fileName, folderPath });
            continue;
          }
          const bytes = fs.readFileSync(filePath);
          if (getHash(bytes) !== hash) throw new Error('Score changed during sync');
          const form = new FormData();
          form.append('file', new Blob([bytes]), fileName);
          form.append('title', fileName.replace(/\.[^.]+$/, ''));
          form.append('artist', '');
          form.append('folderPath', JSON.stringify(folderPath));
          const data = await syncJson('/api/new-tab', cookie, { method: 'POST', body: form });
          id = data.id;
          if (!/^\d+$/.test(String(id))) throw new Error('Invalid uploaded tab ID');
          imported.push({ id, file: fileName, folderPath });
        }
      } catch (err) {
        errors.push({ file: fileName, msg: err.message });
        if (/not logged in/i.test(err.message)) break;
        continue;
      }

      manifest[hash] = { ...known, id, path: filePath, folderPath, syncedAt: new Date().toISOString() };
      try {
        writeManifest(manifest);
      } catch (err) {
        // An upload may have succeeded. Don't retry it without reconciling the missing record.
        syncWriteFailure = `Folder sync paused: could not record tab ${id} in the manifest (${err.message}).`;
        throw new Error(syncWriteFailure);
      }
    }
    return dryRun ? { ok: true, changes, errors } : { ok: true, imported, updated, errors };
  } finally {
    syncing = false;
  }
}

if (fs.existsSync(STORAGE_DIR)) {
  try {
    fs.watch(STORAGE_DIR, { recursive: true }, (event, filename) => {
      if (event === 'change' && filename && !SUPPORTED_EXTS.has(path.extname(filename).toLowerCase())) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        syncStorage(latestCookie).catch(err => console.error('Folder sync:', err.message));
      }, 1000);
    });
  } catch (err) {
    console.error('fs.watch error:', err.message);
  }
}

function serveVideo(req, res, tabId) {
  const map = readJson(MAP_PATH, {});
  const entry = map[tabId];
  if (!entry || !entry.video || !fs.existsSync(entry.video)) {
    res.writeHead(404);
    res.end('Video not found');
    return;
  }
  const stat = fs.statSync(entry.video);
  const total = stat.size;
  const range = req.headers.range;
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Number(m[2]) : total - 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': 'video/mp4'
    });
    fs.createReadStream(entry.video, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': total,
      'Content-Type': 'video/mp4'
    });
    fs.createReadStream(entry.video).pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  const [urlPath, query] = (req.url || '/').split('?');
  if (req.headers.cookie && urlPath !== '/__sync') latestCookie = req.headers.cookie;

  if (urlPath === '/__video_overlay.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(OVERLAY_PATH));
    return;
  }
  if (urlPath === '/__videos.json') {
    const map = readJson(MAP_PATH, {});
    const pub = {};
    for (const [k, v] of Object.entries(map)) {
      if (v && v.video && fs.existsSync(v.video)) pub[k] = { title: v.title || `Tab ${k}` };
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(pub));
    return;
  }
  if (urlPath === '/__sync') {
    const dryRun = new URLSearchParams(query).get('dry-run') === '1';
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (req.method !== (dryRun ? 'GET' : 'POST')) {
      res.writeHead(405, { ...headers, Allow: dryRun ? 'GET' : 'POST' });
      res.end(JSON.stringify({ ok: false, msg: 'Method not allowed' }));
      return;
    }
    try {
      const result = await syncStorage(req.headers.cookie, dryRun, true);
      res.writeHead(200, headers);
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ ok: false, msg: err.message }));
    }
    return;
  }
  if (urlPath.startsWith('/__video/')) {
    const tabId = decodeURIComponent(urlPath.slice('/__video/'.length));
    serveVideo(req, res, tabId);
    return;
  }

  if (urlPath === '/api/tabs' && req.headers.cookie) {
    await syncStorage(req.headers.cookie).catch(() => {});
  }

  const headers = { ...req.headers };
  delete headers['accept-encoding'];
  headers.host = `${UPSTREAM_HOST}:${UPSTREAM_PORT}`;

  const proxyReq = http.request(
    { hostname: UPSTREAM_HOST, port: UPSTREAM_PORT, path: req.url, method: req.method, headers },
    (proxyRes) => {
      const ct = String(proxyRes.headers['content-type'] || '');
      if (ct.includes('text/html')) {
        const chunks = [];
        proxyRes.on('data', (c) => chunks.push(c));
        proxyRes.on('end', () => {
          let html = Buffer.concat(chunks).toString('utf8');
          const tag = '<script src="/__video_overlay.js"></script>';
          html = html.includes('</body>') ? html.replace('</body>', tag + '</body>') : html + tag;
          const outHeaders = { ...proxyRes.headers };
          delete outHeaders['content-length'];
          delete outHeaders['content-encoding'];
          res.writeHead(proxyRes.statusCode || 200, outHeaders);
          res.end(html);
        });
      } else {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
      }
    }
  );
  proxyReq.on('error', (err) => {
    res.writeHead(502);
    res.end('Upstream error: ' + err.message);
  });
  req.pipe(proxyReq);
});

server.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = k.toLowerCase() === 'host' ? `${UPSTREAM_HOST}:${UPSTREAM_PORT}` : req.rawHeaders[i + 1];
      raw += `${k}: ${v}\r\n`;
    }
    raw += '\r\n';
    upstream.write(raw);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(`MyTabs video + folder-sync proxy listening on http://${LISTEN_HOST}:${LISTEN_PORT} (watching ${STORAGE_DIR})`);
});
