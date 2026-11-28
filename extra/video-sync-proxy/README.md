# Video Overlay & Folder Auto-Sync Proxy

Lightweight zero-dependency Node.js reverse proxy for **It's MyTabs** that adds:

1. **Floating top-right reference video overlay** on `/tab/<id>` pages—completely unsynced from alphaTab playback, with `.5x` / `.75x` / `1x` speed buttons, width cycle (`220` / `300` / `380px`), collapse toggle, drag handle, and byte-range `.mp4` streaming.
2. **Automatic local folder sync**—watches a local folder recursively for `.gp`, `.gpx`, `.gp3`, `.gp4`, `.gp5`, `.musicxml`, and `.capx` files and uploads new files (deduplicated by SHA-256 hash) to It's MyTabs using your active browser session cookie. It mirrors relative subfolders and updates folder labels on existing tabs when files move.

## Usage

```bash
MYTABS_STORAGE_DIR=/path/to/your/guitar-tabs \
MYTABS_VIDEO_MAP=/path/to/video-tabs.json \
MYTABS_SYNC_MANIFEST=/path/to/mytabs-synced.json \
UPSTREAM_PORT=47777 \
PORT=47778 \
node extra/video-sync-proxy/server.mjs
```

Then open `http://127.0.0.1:47778/` in your browser. Copy `video-tabs.example.json` to `video-tabs.json` and map each It's MyTabs tab ID to its local `.mp4` file.

## Preview and backfill

While signed in through the proxy, open `/__sync?dry-run=1` to preview new imports, folder changes and stale mappings without writing to the library. The preview needs the same browser session as the library. A subsequent library load runs sync, or send an authenticated `POST /__sync` to run it explicitly.

Keep the existing sync manifest when updating the proxy. Its hash-to-tab IDs let the backfill preserve tab links and media settings. Mappings for missing files are retained; a server ID that no longer matches the local score is reported for review. If identical files appear in several folders, the still-present recorded copy is preferred.
