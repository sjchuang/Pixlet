# Changelog

This project follows [Semantic Versioning](https://semver.org).

## [0.1.0] - Unreleased

第一個版本。 The first release.

**照片編輯器 Photo editor**

- 裁切、拉直、旋轉、調整大小 · Crop, straighten, rotate, resize
- 只作用於下方圖層的翻轉圖層 · Flip layers that act on what lies beneath
- 13 項調整與 10 種濾鏡 · 13 adjustments and 10 filters
- 文字、箭頭、圖形、畫筆 · Text, arrows, shapes, pen
- 可再編輯的馬賽克與模糊 · Mosaic and blur that stay editable
- 圖片拼接 · Picture stitching
- 圖層管理 · Layers

**影片編輯器 Video editor**

- 多軌時間軸、裁切、分割 · Multitrack timeline, trim, split
- 變速且保持音高 · Speed changes that keep pitch
- 音量、淡入淡出、分離音訊 · Volume, fades, detached audio
- 字幕（SRT）與 8 種轉場 · Subtitles (SRT) and 8 transitions
- 片段調色 · Per-clip colour grading
- 匯出 MP4、WebM、GIF · MP4, WebM and GIF export

**安裝方式 Ways to install**

- Windows 安裝檔、免安裝版、一行指令 · Windows installer, portable program, one-line install
- `pip install pixlet`，適用 Windows、macOS、Linux · on Windows, macOS and Linux

**已知限制 Known limits**

- 程式未簽章，Windows 會顯示提醒 · The programs are unsigned, so Windows shows a warning
- 需要 FFmpeg 轉檔的格式（如 AVI、WMV）匯入較慢，單檔請勿超過約 1 GB · Formats that need FFmpeg (such as AVI, WMV) import slowly; keep them under about 1 GB
