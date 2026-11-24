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
const STORAGE_DIR = process.env.MYTABS_STORAGE_DIR || path.resolve(__dirname, 'tabs');
const MAP_PATH = process.env.MYTABS_VIDEO_MAP || path.resolve(__dirname, 'video-tabs.json');
const SYNC_MANIFEST_PATH = process.env.MYTABS_SYNC_MANIFEST || path.resolve(__dirname, 'mytabs-synced.json');
const OVERLAY_PATH = path.join(__dirname, 'overlay.js');
const SUPPORTED_EXTS = new Set(['.gp', '.gpx', '.gp3', '.gp4', '.gp5', '.musicxml', '.capx']);

let latestCookie = '';
let syncing = false;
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

async function syncStorage(cookieOverride) {
  const cookie = cookieOverride || latestCookie;
  if (!cookie || syncing || !fs.existsSync(STORAGE_DIR)) {
    return { skipped: true, reason: !cookie ? 'no-session' : syncing ? 'busy' : 'missing-storage-dir' };
  }
  syncing = true;
  const imported = [];
  const errors = [];
  try {
    const manifest = readJson(SYNC_MANIFEST_PATH, {});
    const files = listTabFiles(STORAGE_DIR);
    for (const filePath of files) {
      let buf;
      try {
        buf = fs.readFileSync(filePath);
      } catch {
        continue;
      }
      if (!buf.length) continue;
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      if (manifest[hash]) continue;

      const fileName = path.basename(filePath);
      const title = fileName.replace(/\.[^.]+$/, '');
      const form = new FormData();
      form.append('file', new Blob([buf]), fileName);
      form.append('title', title);
      form.append('artist', '');

      try {
        const res = await fetch(`http://${UPSTREAM_HOST}:${UPSTREAM_PORT}/api/new-tab`, {
          method: 'POST',
          headers: { cookie },
          body: form
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          manifest[hash] = { id: data.id, path: filePath, syncedAt: new Date().toISOString() };
          fs.writeFileSync(SYNC_MANIFEST_PATH, JSON.stringify(manifest, null, 2));
          imported.push({ id: data.id, file: fileName });
        } else {
          errors.push({ file: fileName, msg: data.msg || `HTTP ${res.status}` });
          if (String(data.msg || '').toLowerCase().includes('not logged in')) break;
        }
      } catch (err) {
        errors.push({ file: fileName, msg: err.message });
      }
    }
    return { ok: true, imported, errors };
  } finally {
    syncing = false;
  }
}

if (fs.existsSync(STORAGE_DIR)) {
  try {
    fs.watch(STORAGE_DIR, { recursive: true }, (_ev, filename) => {
      if (!filename) return;
      if (!SUPPORTED_EXTS.has(path.extname(String(filename)).toLowerCase())) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        syncStorage().catch(() => {});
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
  if (req.headers.cookie) latestCookie = req.headers.cookie;
  const urlPath = (req.url || '/').split('?')[0];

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
    const result = await syncStorage(req.headers.cookie);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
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
