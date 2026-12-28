# Pixlet

A lightweight, open-source editor for photos and videos. The interface is simple, and your files never leave your computer.

[繁體中文](README.zh-TW.md) · [Changelog](CHANGELOG.md) · [Architecture](docs/ARCHITECTURE.md)

![Video editor](docs/video.webp)
![Photo editor](docs/photo.webp)

## Features

**Photos:** crop, straighten, rotate and resize, the whole canvas or one picture; edges that snap into line; flips as layers, so you choose what they turn; 13 light and colour adjustments and 10 filters; text, arrows, shapes and pen; mosaic and blur that stay editable; stitching as a grid, column or row; layers with blend modes; opens PGM maps; animated GIFs, with edits applied to every frame; JPG, PNG, WebP, GIF and PGM export.

**Videos:** a multitrack timeline with snapping; trim, split and ripple delete; 0.1× to 16× speed with pitch kept; preset or custom frame sizes; volume, fades and detached audio; subtitles with SRT import and export; 8 transitions; per-clip colour grading, crop and transform; animated GIFs as clips; MP4 (H.264), WebM (VP9) and GIF export, up to 4K at 60 fps.

AI tools (background removal, object removal, super-resolution, automatic subtitles) are planned for later versions.

## Install

**One line on Windows**, in PowerShell. It installs the newest version, betas included:

```powershell
irm https://raw.githubusercontent.com/sjchuang/pixlet/main/install.ps1 | iex
```

**pip**, with Python 3.9 or later:

```bash
pip install pixlet
pixlet
```

On 64-bit Windows this opens the desktop program. On macOS and Linux it opens in your browser, still running on your own computer. If your Linux does not let pip install programs, use `pipx install pixlet`.

Pixlet looks for new versions by itself and downloads them in the background. When one is ready, a **Restart to update** button appears; your open work is saved and comes back as a draft. **Settings** on the home screen turns this off. Copies installed with pip are updated with `pip install -U pixlet`.

**Betas** bring new features early. Stable versions end in `.0`, such as 0.2.0; any other last number, such as 0.1.1, is a beta. Turn on **Beta Updates** in Settings to be offered them, or run `pip install -U --pre pixlet`. While it is off, Pixlet only offers stable versions. Version 0.1.0 does not have this setting yet, so download the first beta from Releases.

**Download** the portable program, the installer or the web build from [Releases](https://github.com/sjchuang/pixlet/releases). The programs are not code-signed yet, so Windows may show a SmartScreen warning the first time: choose **More info**, then **Run anyway**.

In a browser, Pixlet works best in current Chrome or Edge.

The interface is in English. The button at the top right of the home screen switches to Traditional Chinese, and Pixlet remembers the choice. Text and subtitles can be typed in any language.

## Shortcuts

| Video | | Photo | |
| --- | --- | --- | --- |
| Play / pause | `Space` | Select, crop, text | `V` `C` `T` |
| Split | `S` | Arrow, line, rectangle, ellipse, polygon, pen | `A` `L` `R` `O` `G` `P` |
| Delete | `Delete` | Mosaic, blur | `M` `B` |
| Delete and close the gap | `Shift+Delete` | Fit to window | `Ctrl+0` |
| Step one frame / one second | `←` `→` / with `Shift` | Pan | hold `Space` and drag |
| Copy, paste a clip | `Ctrl+C` `Ctrl+V` | | |

Both: undo `Ctrl+Z`, redo `Ctrl+Y`, duplicate `Ctrl+D`, save project `Ctrl+S`, export `Ctrl+E`.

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
