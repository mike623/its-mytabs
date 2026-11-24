# Video Overlay & Folder Auto-Sync Proxy

Lightweight zero-dependency Node.js reverse proxy for **It's MyTabs** that adds:

1. **Floating top-right reference video overlay** on `/tab/<id>` pages—completely unsynced from alphaTab playback, with `.5x` / `.75x` / `1x` speed buttons, width cycle (`220` / `300` / `380px`), collapse toggle, drag handle, and byte-range `.mp4` streaming.
2. **Automatic local folder sync**—watches a local folder recursively for `.gp`, `.gpx`, `.gp3`, `.gp4`, `.gp5`, `.musicxml`, and `.capx` files and uploads new files (deduplicated by SHA-256 hash) to It's MyTabs using your active browser session cookie.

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
