# Architecture

Pixlet is a TypeScript web app (Preact, Vite). The desktop version is the same app in a Tauri window, which uses the WebView2 that ships with Windows instead of bundling a browser.

```
src/
  engine/   shared media engine, no interface
  lib/      history, geometry, files, project format, autosave
  ui/       shared controls, home screen
  photo/    photo editor
  video/    video editor
src-tauri/  desktop window, installer and updates
```

## Shared engine

| Part | Used for |
| --- | --- |
| **WebGPU** (`gpu.ts`) | Colour adjustments. Falls back to WebGL2, then to plain CPU code. `color.ts` is the reference; the two shaders mirror it, and a test compares them. |
| **Canvas 2D** (`text.ts`, `effects.ts`, each editor's renderer) | Everything drawn: layers, text, shapes, mosaic, transitions. |
| **WebCodecs**, through Mediabunny (`media.ts`, `video/exporter.ts`) | Reading and writing video with the computer's own codecs. |
| **FFmpeg**, as WebAssembly (`ffmpeg.ts`) | Importing formats the web view cannot decode, and H.264/AAC where no encoder is built in. Loads on first use. |
| **GIF** (`lib/gif.ts`) | Reading and writing animated GIFs in plain code, so frames, timing, looping and transparency survive. The photo editor shows one frame at a time (`photo/animation.ts`); the video editor treats a GIF as a clip. |
| **ONNX Runtime** | Not included yet. It arrives with the AI tools, as another module in `engine/`. |

## Rules that keep it simple

- **Documents are immutable.** Every edit is a pure function in `ops.ts` that returns a new document. Undo is a list of past documents.
- **Documents never hold pixels.** They refer to imported files by id (`assets.ts`).
- **One renderer per editor.** Preview and export call the same `renderPhoto` or `renderFrame`, and the same audio `Mixer`, so what you see and hear is what you get.
- **Edits do not destroy.** Crops, mosaics and colour are settings on a layer or clip.

## Video timing

`visibleAt(project, t)` says which clips show at a moment and how far any transition has run. A transition straddles the cut: the outgoing clip runs past its end and the incoming one starts early, holding the first or last frame when the source has nothing more. Clips never overlap on a track, so adding a transition never changes the project's length.

During playback the audio clock leads. Frames may be skipped to keep up; sound is not.

## Project files

A `.pixlet` file is `PIXLET01`, a 4-byte header length, a JSON header, then the imported files' bytes. Recent projects are also autosaved to IndexedDB.

## Updates

The desktop program asks GitHub for the releases (`src-tauri/src/update.rs`) and picks the newest: only x.y.0 versions, or betas too when Beta Updates is on. It downloads the matching file and checks it against the SHA-256 digest GitHub lists. The installed program then runs the new installer; the portable one renames itself aside and moves the new file into place. The page (`lib/update.ts`) only starts each step and shows how it goes.
