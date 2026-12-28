import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, type InputAudioTrack, type InputVideoTrack, canDecodeVideo } from 'mediabunny';
import { ctx2d, makeCanvas, uid } from '../lib/util';
import { type GifFrames, frameIndexAt } from '../lib/gif';
import { type Asset, PEAKS_PER_SECOND, frameCanvas, getAsset, gifFacts, putAsset, readAnimation, setAssetView } from './assets';
import { runFFmpeg } from './ffmpeg';

export interface OpenMedia {
  input: Input;
  video: InputVideoTrack | null;
  audio: InputAudioTrack | null;
}
const open = new Map<string, Promise<OpenMedia>>();

async function openBlob(blob: Blob): Promise<OpenMedia> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
  return { input, video, audio };
}

export function openMedia(assetId: string): Promise<OpenMedia> {
  let p = open.get(assetId);
  if (!p) {
    const asset = getAsset(assetId);
    if (!asset) return Promise.reject(new Error(`missing asset ${assetId}`));
    p = openBlob(asset.blob);
    open.set(assetId, p);
  }
  return p;
}

async function readable(blob: Blob): Promise<OpenMedia | null> {
  try {
    const m = await openBlob(blob);
    if (!m.video && !m.audio) return null;
    if (m.video && !(await m.video.canDecode())) return null;
    if (m.audio && !(await m.audio.canDecode())) return null;
    return m;
  } catch {
    return null;
  }
}

const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|opus|flac|wma|aif|aiff|ac3|amr)$/i;

/** Imports video or audio. Formats the browser cannot decode are converted with FFmpeg first. */
export async function importMedia(file: Blob, name: string, onConvert?: (ratio: number) => void, signal?: AbortSignal): Promise<Asset> {
  let blob = file;
  let media = await readable(blob);
  if (!media) {
    onConvert?.(0);
    const audioOnly = AUDIO_EXT.test(name) || file.type.startsWith('audio/');
    if (audioOnly) {
      blob = await runFFmpeg({ input: file, args: ['-vn', '-ar', '48000', '-c:a', 'pcm_s16le'], outExt: 'wav', outType: 'audio/wav', signal });
    } else {
      const h264 = await canDecodeVideo('avc');
      blob = await runFFmpeg({
        input: file,
        args: h264
          ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']
          : ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '6M', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '160k', '-ar', '48000'],
        outExt: h264 ? 'mp4' : 'webm',
        outType: h264 ? 'video/mp4' : 'video/webm',
        duration: await probeDuration(file),
        onProgress: onConvert,
        signal,
      });
    }
    media = await readable(blob);
    if (!media) throw new Error('unsupported-media');
  }
  const { input, video, audio } = media;
  const asset: Asset = {
    id: uid(),
    name,
    kind: video ? 'video' : 'audio',
    blob,
    width: video ? await video.getDisplayWidth() : 0,
    height: video ? await video.getDisplayHeight() : 0,
    duration: await input.computeDuration(),
    hasAudio: !!audio,
  };
  if (!(asset.duration > 0)) throw new Error('unsupported-media');
  putAsset(asset);
  open.set(asset.id, Promise.resolve(media));
  void buildViews(asset.id);
  return asset;
}

/** Imports an animated GIF as a clip without sound. Returns null when the file is not one. */
export async function importGif(blob: Blob, name: string): Promise<Asset | null> {
  const frames = await readAnimation(blob);
  if (!frames) return null;
  const asset: Asset = { id: uid(), name, kind: 'video', blob, hasAudio: false, ...gifFacts(frames) };
  putAsset(asset);
  void buildViews(asset.id);
  return asset;
}

/** Each caller gets its own place in the animation. */
export async function openGif(assetId: string): Promise<GifFrames | null> {
  const asset = getAsset(assetId);
  return asset?.gif ? readAnimation(asset.blob) : null;
}

/** Best effort: a readable container still tells its length even if its codec cannot be decoded. */
async function probeDuration(blob: Blob): Promise<number | undefined> {
  try {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    return (await input.computeDuration()) || undefined;
  } catch {
    return undefined;
  }
}

export async function buildViews(assetId: string) {
  const a = getAsset(assetId);
  // Pictures first, then sound: each fills its share of one bar.
  const split = a?.kind === 'audio' ? 0 : a?.hasAudio ? 0.5 : 1;
  const progress = (n: number) => setAssetView(assetId, { progress: Math.min(1, n) });
  progress(0);
  try {
    await buildStrip(assetId, (n) => progress(n * split));
    await buildPeaks(assetId, (n) => progress(split + n * (1 - split)));
  } catch (e) {
    console.warn('preview data failed', e);
  } finally {
    setAssetView(assetId, { progress: undefined });
  }
}

async function buildStrip(assetId: string, onProgress: (ratio: number) => void) {
  const asset = getAsset(assetId)!;
  const count = Math.min(60, Math.max(1, Math.ceil(asset.duration)));
  const interval = asset.duration / count;
  const h = 96;
  const w = Math.max(8, Math.round((asset.width / asset.height) * h));
  const gif = await openGif(assetId);
  if (gif) {
    const frames = Array.from({ length: count }, (_, i) => {
      const c = makeCanvas(w, h);
      ctx2d(c).drawImage(frameCanvas(gif, frameIndexAt(gif.gif, (i + 0.5) * interval)), 0, 0, w, h);
      return c;
    });
    setAssetView(assetId, { thumb: frames[0].toDataURL('image/webp', 0.8), strip: { interval, frames } });
    return;
  }
  const { video } = await openMedia(assetId);
  if (!video) return;
  const sink = new CanvasSink(video, { height: h, width: w, fit: 'fill' });
  const first = await video.getFirstTimestamp();
  const times = Array.from({ length: count }, (_, i) => Math.max(first, (i + 0.5) * interval));
  const frames: HTMLCanvasElement[] = [];
  for await (const f of sink.canvasesAtTimestamps(times)) {
    const c = f?.canvas ?? frames[frames.length - 1] ?? makeCanvas(8, 8);
    frames.push(c as HTMLCanvasElement);
    onProgress(frames.length / count);
    if (frames.length === 1) setAssetView(assetId, { thumb: (c as HTMLCanvasElement).toDataURL('image/webp', 0.8) });
  }
  setAssetView(assetId, { strip: { interval, frames } });
}

async function buildPeaks(assetId: string, onProgress: (ratio: number) => void) {
  const asset = getAsset(assetId)!;
  if (!asset.hasAudio) return;
  const { audio } = await openMedia(assetId);
  if (!audio) return;
  const peaks = new Uint8Array(Math.ceil(asset.duration * PEAKS_PER_SECOND) + 1);
  let lastPublish = performance.now();
  for await (const { buffer, timestamp } of new AudioBufferSink(audio).buffers()) {
    for (let ch = 0; ch < Math.min(2, buffer.numberOfChannels); ch++) {
      const d = buffer.getChannelData(ch);
      for (let i = 0; i < d.length; i += 4) {
        const at = Math.floor((timestamp + i / buffer.sampleRate) * PEAKS_PER_SECOND);
        if (at < 0 || at >= peaks.length) continue;
        const v = Math.min(255, Math.abs(d[i]) * 255);
        if (v > peaks[at]) peaks[at] = v;
      }
    }
    if (performance.now() - lastPublish > 500) {
      lastPublish = performance.now();
      onProgress(timestamp / asset.duration);
      setAssetView(assetId, { peaks: peaks.slice() });
    }
  }
  setAssetView(assetId, { peaks });
}

interface Frame {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  timestamp: number;
}

/**
 * Reads a video's frames in time order. `frameAt` pulls forward through one decoder, so playback
 * and export decode each frame once; jumping backwards or far ahead restarts it. Animated GIFs
 * go through their own reader.
 */
export class FrameReader {
  current: Frame['canvas'] | null = null;
  private iter: AsyncGenerator<Frame, void, unknown> | null = null;
  private next: Frame | null = null;
  private currentTs = -Infinity;
  private busy: Promise<void> | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  private closed = false;
  private sink: Promise<{ sink: CanvasSink; first: number } | null>;
  private gif: Promise<GifFrames | null>;

  constructor(assetId: string, private maxSide: number) {
    this.gif = openGif(assetId);
    this.gif.catch(() => {});
    this.sink = this.createSink(assetId);
    this.sink.catch(() => {});
  }

  private async createSink(assetId: string) {
    if (getAsset(assetId)?.gif) return null;
    const { video } = await openMedia(assetId);
    if (!video) return null;
    const w = await video.getDisplayWidth();
    const h = await video.getDisplayHeight();
    const k = Math.min(1, this.maxSide / Math.max(w, h));
    const sink = new CanvasSink(video, {
      width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k)), fit: 'fill', poolSize: 5,
      alpha: await video.canBeTransparent(),
    });
    return { sink, first: await video.getFirstTimestamp() };
  }

  /** Exact frame for a source time. Overlapping calls are answered in order. */
  frameAt(time: number): Promise<Frame['canvas'] | null> {
    const result = this.lock.then(() => this.advance(time));
    this.lock = result.catch(() => {});
    return result;
  }

  private async advance(time: number) {
    const gif = await this.gif;
    if (gif && !this.closed) {
      const index = frameIndexAt(gif.gif, time);
      if (index !== this.currentTs) this.current = frameCanvas(gif, index);
      this.currentTs = index;
      return this.current;
    }
    const s = await this.sink;
    if (!s || this.closed) return null;
    const t = Math.max(s.first, time);
    const backwards = t < this.currentTs - 1e-4;
    const farAhead = !!this.next && t > this.next.timestamp + 3;
    if (!this.iter || backwards || farAhead) {
      await this.iter?.return();
      this.iter = s.sink.canvases(t);
      this.currentTs = -Infinity;
      await this.pull();
    }
    while (!this.closed && this.next && (this.next.timestamp <= t + 1e-4 || this.currentTs === -Infinity)) {
      this.current = this.next.canvas;
      this.currentTs = this.next.timestamp;
      await this.pull();
    }
    return this.current;
  }

  private async pull() {
    const r = await this.iter!.next();
    this.next = r.done ? null : r.value;
  }

  /** Playback: ask for a time without waiting; `current` catches up as frames arrive. */
  request(time: number, onFrame?: () => void) {
    if (this.busy || this.closed) return;
    const before = this.current;
    this.busy = this.frameAt(time)
      .then(() => {
        if (this.current !== before) onFrame?.();
      })
      .catch((e) => {
        if (!this.closed) console.warn('decode', e);
      })
      .finally(() => (this.busy = null));
  }

  close() {
    this.closed = true;
    void this.iter?.return().catch(() => {});
  }
}
