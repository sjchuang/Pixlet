# Changelog

Stable versions are x.y.0. Any other last number is a beta on the way to the next stable version.

## [Unreleased]

## [0.1.2] - 2026-12-28

**Photo editor**

- **Polygon** tool (`G`): click each corner, hold Shift for horizontal, vertical or 45° edges, and click the first corner or press Enter to finish; drag a finished polygon's corners to reshape it
- Crop a single picture without cropping the canvas: double-click it, or use **Crop this picture**. What is cut away can be brought back later
- Edges snap to the canvas and to other layers while cropping and resizing, with a line showing where; hold Alt to turn that off

**Installing**

- The one-line install gives the newest version, betas included

## [0.1.1] - 2026-12-28

The first beta.

**Photo editor**

- Open PGM pictures, such as robot maps, and save them back as 8-bit PGM with untouched pixels unchanged
- Animated GIFs play while you edit, every edit applies to all frames, and saving as GIF keeps timing, looping and transparency

**Video editor**

- Point at a gap on the timeline to delete it and join the clips on either side
- The camera button is now **Screenshot**: it saves the current frame straight to Downloads, named by date and time
- New videos are called "New Project", then "New Project (1)" and so on, instead of taking the first file's name
- Animated GIFs are moving clips you can trim, split and change speed; a project started from a GIF takes its size and exports with its timing
- GIF export no longer needs FFmpeg, and the backdrop can be transparent

**Updates**

- **Settings** on the home screen has a **Beta Updates** switch: turn it on to be offered betas, leave it off to only get stable versions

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
