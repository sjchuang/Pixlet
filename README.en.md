# Pixlet

A lightweight, open-source editor for photos and videos. The interface is simple, and your files never leave your computer.

[繁體中文](README.md) · [Changelog](CHANGELOG.md) · [Architecture](docs/ARCHITECTURE.md)

![Video editor](docs/video.webp)

## Features

**Photos:** crop, straighten, rotate, flip and resize; 13 light and colour adjustments and 10 filters; text, arrows, shapes and pen; mosaic and blur that stay editable; stitching as a grid, column or row; layers with blend modes; JPG, PNG and WebP export.

**Videos:** a multitrack timeline with snapping; trim, split and ripple delete; 0.1× to 16× speed with pitch kept; preset or custom frame sizes; volume, fades and detached audio; subtitles with SRT import and export; 8 transitions; per-clip colour grading, crop and transform; MP4 (H.264), WebM (VP9) and GIF export, up to 4K at 60 fps.

AI tools (background removal, object removal, super-resolution, automatic subtitles) are planned for later versions.

## Install

**One line on Windows**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/sjchuang/pixlet/main/install.ps1 | iex
```

**pip**, with Python 3.9 or later:

```bash
pip install pixlet
pixlet
```

On 64-bit Windows this opens the desktop program. On macOS and Linux it opens in your browser, still running on your own computer. If your Linux does not let pip install programs, use `pipx install pixlet`.

**Download** the portable program, the installer or the web build from [Releases](https://github.com/sjchuang/pixlet/releases). The programs are not code-signed yet, so Windows may show a SmartScreen warning the first time: choose **More info**, then **Run anyway**.

In a browser, Pixlet works best in current Chrome or Edge.

The interface starts in Chinese or English to match your system. The button at the top right of the home screen switches.

## Develop

You need Node.js 22 or later, and [Tauri's prerequisites](https://tauri.app/start/prerequisites/) for the desktop app.

```bash
npm install
npm run dev          # browser, http://localhost:5173
npm run tauri dev    # desktop window
npm run tauri build  # Windows installer
npm test
npx playwright install chromium
npm run build && npm run test:e2e
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[GPL-3.0-or-later](LICENSE). Bundled software is listed in [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).
