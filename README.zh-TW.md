# Pixlet

輕量、開源的照片與影片編輯器。介面簡約，檔案全程在你的電腦上處理。

[English](README.md) · [更新紀錄](CHANGELOG.md) · [架構說明](docs/ARCHITECTURE.md)

![影片編輯器](docs/video.webp)
![照片編輯器](docs/photo.webp)

## 功能

**照片**

- 裁切、拉直、旋轉、調整大小，也能只裁切其中一張圖片；邊線靠近時自動對齊
- 翻轉也是圖層，可以決定要翻轉哪些東西
- 亮度、對比、曝光、亮部、暗部、飽和度、色溫、色調等 13 項調整，以及 10 種濾鏡
- 文字、箭頭、線條、矩形、橢圓、畫筆
- 馬賽克與模糊，加上後仍可移動、調整或刪除
- 多張圖片拼接：網格、直向、橫向
- 圖層：排序、混合模式、不透明度、鎖定、合併
- 可編輯 GIF 動圖，修改會套用到每一格
- 可開啟 PGM 地圖，並匯出 JPG、PNG、WebP、GIF、PGM

**影片**

- 多軌時間軸，可自動貼齊
- 裁切、分割、刪除並補上空隙
- 0.1× 到 16× 變速，聲音保持原本音高
- 影片尺寸可選常用比例，也可以自訂寬高
- 音量、淡入淡出、分離音訊、波形顯示
- 字幕：直接輸入，或匯入、匯出 SRT，也能匯入 VTT
- 8 種轉場，可用於片段之間，或作為進場、出場
- 每個片段可獨立調色、裁切畫面、縮放、旋轉
- GIF 動圖可以剪輯、變速、上字幕，存回 GIF 時保留原本的時間與循環
- 匯出 MP4（H.264）、WebM（VP9）、GIF，最高 4K 60 fps

兩個編輯器可以互通：影片的任一格能直接拿去修圖，修好的圖片也能放進影片。

AI 工具（自動去背、物件移除、影像超解析、自動字幕）規劃在後續版本。

## 安裝

**Windows 一行指令**：在 PowerShell 貼上，就會下載並安裝最新版本（包含 Beta 版）。

```powershell
irm https://raw.githubusercontent.com/sjchuang/pixlet/main/install.ps1 | iex
```

**pip**：需要 Python 3.9 以上，安裝後輸入 `pixlet` 開啟。

```bash
pip install pixlet
pixlet
```

64 位元 Windows 會開啟桌面程式。macOS 和 Linux 會在瀏覽器開啟，程式仍然在自己的電腦上執行。如果 Linux 不允許直接用 pip 安裝，請改用 `pipx install pixlet`。

Pixlet 會自動檢查並在背景下載新版本。下載完成後會出現「重新啟動以更新」按鈕，開啟中的作品會先保存成草稿，重新啟動後就能接著編輯。在首頁的「設定」可以關閉自動檢查。用 pip 安裝的版本請執行 `pip install -U pixlet` 更新。

**Beta 版**可以搶先使用新功能。正式版的版號最後一碼是 `.0`，例如 0.2.0；其他像 0.1.1 都是 Beta 版。在「設定」開啟「接收 Beta 更新」就會收到，pip 則執行 `pip install -U --pre pixlet`。關閉時只會更新到正式版。0.1.0 還沒有這個設定，第一個 Beta 版請到 Releases 下載。

**自行下載**：到 [Releases](https://github.com/sjchuang/pixlet/releases) 選擇檔案。

| 檔案 | 說明 |
| --- | --- |
| `Pixlet-…-windows-x64-portable.exe` | 免安裝版，直接執行 |
| `Pixlet-…-windows-x64-setup.exe` | Windows 10／11 安裝檔 |
| `Pixlet-…-web.zip` | 網頁版，放到任何網頁伺服器即可使用 |

目前的程式沒有數位簽章，第一次執行下載的檔案時，Windows 可能顯示「已保護您的電腦」。請按「其他資訊」，再按「仍要執行」。

在瀏覽器使用時，建議用最新的 Chrome 或 Edge。其他瀏覽器可能缺少部分影片功能。

介面預設為英文，按首頁右上角的「中文」就能切換成繁體中文，Pixlet 會記住你的選擇。文字和字幕可以輸入任何語言。

## 快速鍵

| 影片 | | 照片 | |
| --- | --- | --- | --- |
| 播放／暫停 | `空白鍵` | 選取、裁切、文字 | `V` `C` `T` |
| 分割 | `S` | 箭頭、線條、矩形、橢圓、多邊形、畫筆 | `A` `L` `R` `O` `G` `P` |
| 刪除 | `Delete` | 馬賽克、模糊 | `M` `B` |
| 刪除並補上空隙 | `Shift+Delete` | 符合視窗 | `Ctrl+0` |
| 前後一格／一秒 | `←` `→`／加 `Shift` | 平移畫面 | 按住`空白鍵`拖曳 |
| 複製、貼上片段 | `Ctrl+C` `Ctrl+V` | | |

共用：復原 `Ctrl+Z`、重做 `Ctrl+Y`、複製 `Ctrl+D`、儲存專案 `Ctrl+S`、匯出 `Ctrl+E`。

## 開發

需要 Node.js 22 以上。桌面版另外需要 [Rust 與 Tauri 的必要工具](https://tauri.app/start/prerequisites/)。

```bash
npm install
npm run dev          # 在瀏覽器開發，http://localhost:5173
npm run tauri dev    # 桌面視窗
npm run tauri build  # Windows 安裝檔
npm test             # 單元測試
npx playwright install chromium
npm run build && npm run test:e2e
```

歡迎參與，請先看 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 授權

[GPL-3.0-or-later](LICENSE)。內含的第三方軟體列在 [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt)。
