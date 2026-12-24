import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { getBitmap } from '../engine/assets';
import { runFFmpeg } from '../engine/ffmpeg';
import { FrameReader } from '../engine/media';
import type { SaveTarget } from '../lib/files';
import { ctx2d, makeCanvas } from '../lib/util';
import { renderFrame } from './compositor';
import { Mixer, SAMPLE_RATE, audibleClips, toAudioBuffer } from './mixer';
import type { VideoProject } from './model';
import { projectDuration, sourceTime, visibleAt } from './ops';

export type VideoFormat = 'mp4' | 'webm' | 'gif';
export interface ExportOptions {
  format: VideoFormat;
  /** The frame's short side. */
  shortSide: number;
  fps: number;
  quality: 'small' | 'balanced' | 'high';
}
export type ExportStage = 'render' | 'convert';

export function outputSize(p: Pick<VideoProject, 'width' | 'height'>, shortSide: number) {
  const k = shortSide / Math.min(p.width, p.height);
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { width: even(p.width), height: even(p.height) };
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
  const { width, height } = outputSize(p, o.shortSide);
  const duration = projectDuration(p);
  const sound = o.format !== 'gif' && audibleClips(p).length > 0;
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
    const args = o.format === 'gif'
      ? ['-vf', `fps=${o.fps},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`, '-loop', '0']
      : [
        ...(avc ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(bitrate), '-pix_fmt', 'yuv420p', '-r', String(o.fps)]),
        ...(sound ? ['-c:a', 'aac', '-b:a', String(AUDIO_BITRATE)] : ['-an']), '-movflags', '+faststart',
      ];
    blob = await runFFmpeg({
      input: blob, args, outExt: o.format, outType: o.format === 'gif' ? 'image/gif' : 'video/mp4', duration,
      onProgress: (r) => onProgress('convert', r), signal,
    });
  }
  signal.throwIfAborted();
  await target.write(blob);
  return blob.size;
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

  const readers = new Map<string, FrameReader>();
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
        if (!r) readers.set(clip.id, (r = new FrameReader(clip.assetId, Math.max(f.width, f.height) * Math.max(1, clip.scale) * (clip.fit === 'cover' ? 2 : 1) * cropZoom(clip.crop))));
        return r.frameAt(sourceTime(clip, t));
      }));
      renderFrame(ctx, p, t, (c) => (c.type === 'image' ? getBitmap(c.assetId) ?? null : readers.get(c.id)?.current ?? null));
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
    for (const r of readers.values()) r.close();
  }
}

const cropZoom = (c: { l: number; t: number; r: number; b: number }) => 1 / Math.max(0.1, Math.min(1 - c.l - c.r, 1 - c.t - c.b));
