# Changelog

This project follows [Semantic Versioning](https://semver.org).

## [Unreleased]

**Photo editor**

- Open PGM pictures, such as robot maps, and save them back as 8-bit PGM with untouched pixels unchanged

**Video editor**

- Point at a gap on the timeline to delete it and join the clips on either side
- The camera button is now **Screenshot**: it saves the current frame straight to Downloads, named by date and time
- New videos are called "New Project", then "New Project (1)" and so on, instead of taking the first file's name

## [0.1.0] - 2026-12-24

The first release.

**Photo editor**

- Crop, straighten, rotate, resize
- Flip layers that act on what lies beneath
- 13 adjustments and 10 filters
- Text, arrows, shapes, pen
- Mosaic and blur that stay editable
- Picture stitching
- Layers

**Video editor**

- Multitrack timeline, trim, split, copy and paste
- Speed from 0.1× to 16×, with pitch kept
- Volume, fades, detached audio
- Subtitles (SRT) and 8 transitions
- Per-clip colour grading
- Preset and custom frame sizes
- MP4, WebM and GIF export

**Ways to install**

- Windows installer, portable program, one-line install
- `pip install pixlet` on Windows, macOS and Linux
- Automatic updates for the Windows program

**Languages**

- English and Traditional Chinese

**Known limits**

- The programs are unsigned, so Windows shows a warning
- Formats that need FFmpeg (such as AVI, WMV) import slowly; keep them under about 1 GB
