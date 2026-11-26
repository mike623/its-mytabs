# It's MyTabs — Thin macOS Native App

A lightweight native macOS shell (`AppKit` + `WKWebView`, zero external dependencies) that locates and displays your **It's MyTabs** server in a dedicated macOS window.

## Features

- **Auto-detects local servers:** Probes `http://127.0.0.1:47778` (video-sync proxy), `http://127.0.0.1:47777` (default It's MyTabs), `http://localhost:47778`, and `http://localhost:47777` in order.
- **Custom / Tailscale URLs:** Press `⌘,` (**It's MyTabs → Change Server URL…**) to connect to any LAN or Tailscale URL. The URL is saved in `UserDefaults`.
- **Optional env override:** Launch with `MYTABS_SERVER_URL=https://...` to override the saved URL for one run.
- **Native integration:** File open panels for uploading `.gp` / audio files, standard Edit/View shortcuts (`⌘R`, `⌘[`, `⌘]`, `⌘+`/`⌘-`/`⌘0`, `⌘O` to open in browser), remembered window size/position, and app icon generated from `frontend/public/icon.png`.

## Build Locally (macOS 13+)

Requires Xcode Command Line Tools (`swiftc`).

```bash
chmod +x extra/macos-app/build.sh
./extra/macos-app/build.sh --arch universal --zip
```

Output:
- `extra/macos-app/dist/It's MyTabs.app`
- `extra/macos-app/dist/its-mytabs-macos-universal.zip`

For a single-architecture local build (faster):

```bash
./extra/macos-app/build.sh
open "extra/macos-app/dist/It's MyTabs.app"
```

## GitHub Actions

`.github/workflows/macos-app.yml` builds a universal (`arm64` + `x86_64`) ad-hoc signed `.app` bundle on `macos-latest` and uploads `its-mytabs-macos-universal.zip` as a workflow artifact (and attaches it to GitHub Releases when published).

> Note: The app is ad-hoc signed (not Apple-notarized). On first launch after downloading from GitHub Actions, right-click the app and choose **Open**, or run `xattr -cr "It's MyTabs.app"`.
