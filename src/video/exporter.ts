import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { getAsset, getBitmap } from '../engine/assets';
import { runFFmpeg } from '../engine/ffmpeg';
import { FrameReader, openGif } from '../engine/media';
import type { SaveTarget } from '../lib/files';
import { GifWriter, gifSchedule } from '../lib/gif';
import { ctx2d, makeCanvas } from '../lib/util';
import { renderFrame } from './compositor';
import { Mixer, SAMPLE_RATE, audibleClips, toAudioBuffer } from './mixer';
import { type VideoProject, clipEnd, isVisual } from './model';
import { projectDuration, sourceTime, visibleAt } from './ops';

export type VideoFormat = 'mp4' | 'webm' | 'gif';
export interface ExportOptions {
  format: VideoFormat;
  /** The frame's short side. */
  shortSide: number;
  /** 0 follows the timing of the project's own GIFs; only for GIF. */
  fps: number;
  quality: 'small' | 'balanced' | 'high';
}
export type ExportStage = 'render' | 'convert';

export function outputSize(p: Pick<VideoProject, 'width' | 'height'>, shortSide: number, format: VideoFormat = 'mp4') {
  const k = shortSide / Math.min(p.width, p.height);
  // Video encoders need even sides; GIF does not.
  const step = format === 'gif' ? 1 : 2;
  const side = (n: number) => Math.max(step, Math.round((n * k) / step) * step);
  return { width: side(p.width), height: side(p.height) };
}

/** Resolutions to offer: the usual ones, plus the project's own size. */
export function exportSizes(p: Pick<VideoProject, 'width' | 'height'>, usual: number[]) {
  const own = Math.min(p.width, p.height);
  const fits = usual.filter((s) => s === own || Math.max(...Object.values(outputSize(p, s))) <= 5120);
  return [...new Set([...fits, own])].sort((a, b) => a - b);
}

const BITS_PER_PIXEL = { small: 0.045, balanced: 0.085, high: 0.15 };
export const videoBitrate = (w: number, h: number, fps: number, q: ExportOptions['quality']) =>
  Math.round(Math.max(400_000, w * h * fps * BITS_PER_PIXEL[q]));
const AUDIO_BITRATE = 192_000;

/**
 * Renders the project to a file. The platform's own encoders are used where they exist; when
 * H.264 or AAC is missing, FFmpeg finishes the job from an intermediate file.
 */
export async function exportVideo(p: VideoProject, o: ExportOptions, target: SaveTarget, onProgress: (stage: ExportStage, ratio: number) => void, signal: AbortSignal): Promise<number> {
  if (o.format === 'gif') return exportGif(p, o, target, onProgress, signal);
  const { width, height } = outputSize(p, o.shortSide);
  const duration = projectDuration(p);
  const sound = audibleClips(p).length > 0;
  const bitrate = videoBitrate(width, height, o.fps, o.quality);
  const quality = new Quality({ bitrate });
  const audioQuality = new Quality({ bitrate: AUDIO_BITRATE });
  const avc = o.format === 'mp4' && (await canEncodeVideo('avc', { width, height, frameRate: o.fps, quality }));
  const aac = avc && (!sound || (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SAMPLE_RATE, quality: audioQuality })));
  const direct = o.format === 'webm' || (avc && aac);

  // Intermediates get more bits, because they are compressed a second time.
  const vQuality = direct || avc ? quality : new Quality({ bitrate: bitrate * 2 });
  const vp9 = await canEncodeVideo('vp9', { width, height, frameRate: o.fps, quality: vQuality });
  const container = avc ? new Mp4OutputFormat() : new WebMOutputFormat();
  const stream = direct && target.handle ? await target.handle.createWritable() : null;
  let written = 0;
  const out = new Output({
    format: container,
    target: stream
      ? new StreamTarget(new WritableStream({
        async write(chunk) {
          written = Math.max(written, chunk.position + chunk.data.byteLength);
          await stream.write(chunk as unknown as FileSystemWriteChunkType);
        },
      }), { chunked: true })
      : new BufferTarget(),
  });
  try {
    await render(p, out, { width, height, fps: o.fps, duration, sound }, avc ? 'avc' : vp9 ? 'vp9' : 'vp8', avc && aac ? 'aac' : 'opus', vQuality, audioQuality,
      (r) => onProgress('render', r), signal);
  } catch (e) {
    await out.cancel().catch(() => {});
    await stream?.abort().catch(() => {});
    throw e;
  }
  if (stream) {
    await stream.close();
    return written;
  }
  let blob = new Blob([(out.target as BufferTarget).buffer!], { type: avc ? 'video/mp4' : 'video/webm' });
  if (!direct) {
    onProgress('convert', 0);
    const args = [
      ...(avc ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(bitrate), '-pix_fmt', 'yuv420p', '-r', String(o.fps)]),
      ...(sound ? ['-c:a', 'aac', '-b:a', String(AUDIO_BITRATE)] : ['-an']), '-movflags', '+faststart',
    ];
    blob = await runFFmpeg({
      input: blob, args, outExt: 'mp4', outType: 'video/mp4', duration,
      onProgress: (r) => onProgress('convert', r), signal,
    });
  }
  signal.throwIfAborted();
  await target.write(blob);
  return blob.size;
}

/** GIF clips on the timeline, lowest row first. */
const gifClips = (p: VideoProject) => p.tracks.filter((t) => !t.hidden).reverse().flatMap((t) => t.clips).flatMap((c) => (c.type === 'video' && getAsset(c.assetId)?.gif ? [c] : []));

/** Whether the project is a GIF being edited: GIFs, perhaps with pictures and text, but no other video and no sound. */
export const isGifProject = (p: VideoProject) =>
  gifClips(p).length > 0 && p.tracks.every((t) => t.clips.every((c) => c.type !== 'audio' && (c.type !== 'video' || !!getAsset(c.assetId)?.gif)));

/** Every moment the picture may change, when nothing but GIFs and transitions moves. */
async function gifChanges(p: VideoProject): Promise<number[]> {
  const at: number[] = [];
  for (const c of p.tracks.flatMap((t) => (t.hidden ? [] : t.clips.filter(isVisual)))) {
    at.push(c.start, clipEnd(c));
    // Transitions have no frames of their own. They run across the cut, so cover both sides.
    for (const [cut, tr] of [[c.start, c.transIn], [clipEnd(c), c.transOut]] as const) {
      if (tr) for (let s = -tr.duration; s <= tr.duration; s += 1 / 15) at.push(cut + s);
    }
  }
  for (const c of gifClips(p)) {
    const gif = (await openGif(c.assetId))!.gif;
    for (const s of gif.starts) {
      const t = c.start + (s - c.inPoint) / c.speed;
      if (t > c.start && t < clipEnd(c)) at.push(t);
    }
  }
  return at.filter((t) => t > 0);
}

async function exportGif(p: VideoProject, o: ExportOptions, target: SaveTarget, onProgress: (stage: ExportStage, ratio: number) => void, signal: AbortSignal): Promise<number> {
  const { width, height } = outputSize(p, o.shortSide, 'gif');
  const duration = projectDuration(p);
  const changes = o.fps ? Array.from({ length: Math.ceil(duration * o.fps) }, (_, i) => i / o.fps) : await gifChanges(p);
  const frames = gifSchedule(changes, duration);
  const ctx = ctx2d(makeCanvas(width, height), { willReadFrequently: true });
  const source = gifClips(p)[0];
  const writer = new GifWriter(width, height, source ? getAsset(source.assetId)!.gif!.loop : 0);
  const painter = new Painter(p, ctx);
  try {
    for (const [i, f] of frames.entries()) {
      signal.throwIfAborted();
      await painter.draw(f.at);
      writer.add(ctx.getImageData(0, 0, width, height).data, f.delay);
      onProgress('render', i / frames.length);
      await new Promise((r) => setTimeout(r));
    }
  } finally {
    painter.close();
  }
  signal.throwIfAborted();
  const blob = writer.finish();
  await target.write(blob);
  return blob.size;
}

/** Draws moments of a project in order, keeping a decoder open for each clip on screen. */
class Painter {
  private readers = new Map<string, FrameReader>();

  constructor(private p: VideoProject, private ctx: CanvasRenderingContext2D) {}

  async draw(t: number) {
    const { p, ctx, readers } = this;
    const items = visibleAt(p, t);
    const active = new Set(items.map((x) => x.clip.id));
    for (const [id, r] of readers) {
      if (active.has(id)) continue;
      r.close();
      readers.delete(id);
    }
    await Promise.all(items.map(({ clip }) => {
      if (clip.type !== 'video') return null;
      let r = readers.get(clip.id);
      // Decode only as large as the clip is ever shown.
      if (!r) readers.set(clip.id, (r = new FrameReader(clip.assetId, Math.max(ctx.canvas.width, ctx.canvas.height) * Math.max(1, clip.scale) * (clip.fit === 'cover' ? 2 : 1) * cropZoom(clip.crop))));
      return r.frameAt(sourceTime(clip, t));
    }));
    renderFrame(ctx, p, t, (c) => (c.type === 'image' ? getBitmap(c.assetId) ?? null : readers.get(c.id)?.current ?? null));
  }

  close() {
    for (const r of this.readers.values()) r.close();
  }
}

async function render(
  p: VideoProject, out: Output, f: { width: number; height: number; fps: number; duration: number; sound: boolean },
  vCodec: 'avc' | 'vp9' | 'vp8', aCodec: 'aac' | 'opus', vQuality: Quality, aQuality: Quality, onProgress: (r: number) => void, signal: AbortSignal,
) {
  const canvas = makeCanvas(f.width, f.height);
  const ctx = ctx2d(canvas, { alpha: false });
  const video = new CanvasSource(canvas, { codec: vCodec, quality: vQuality, keyFrameInterval: 2 });
  out.addVideoTrack(video, { frameRate: f.fps });
  const audio = f.sound ? new AudioBufferSource({ codec: aCodec, quality: aQuality }) : null;
  if (audio) out.addAudioTrack(audio);
  await out.start();

  const painter = new Painter(p, ctx);
  const mixer = new Mixer(p, 0);
  const frames = Math.max(1, Math.round(f.duration * f.fps));
  const totalSamples = Math.round((frames / f.fps) * SAMPLE_RATE);
  let samples = 0;
  let lastReport = 0;
  try {
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      const t = i / f.fps;
      while (audio && samples < totalSamples && samples / SAMPLE_RATE <= t + 0.5) {
        const n = Math.min(SAMPLE_RATE / 2, totalSamples - samples);
        await audio.add(toAudioBuffer(await mixer.next(n)));
        samples += n;
      }
      await painter.draw(t);
      await video.add(t, 1 / f.fps);
      if (performance.now() - lastReport > 100) {
        lastReport = performance.now();
        onProgress(i / frames);
        // Give the interface a turn; everything above can finish without one.
        await new Promise((r) => setTimeout(r));
      }
    }
    signal.throwIfAborted();
    await out.finalize();
    onProgress(1);
  } finally {
    mixer.close();
    painter.close();
  }
}

const cropZoom = (c: { l: number; t: number; r: number; b: number }) => 1 / Math.max(0.1, Math.min(1 - c.l - c.r, 1 - c.t - c.b));
