import { AudioBufferSink } from 'mediabunny';
import { getAsset } from '../engine/assets';
import { openMedia } from '../engine/media';
import { type Stereo, TimeStretcher } from '../engine/stretch';
import { type SoundClip, type VideoProject, clipEnd, hasSound } from './model';
import { sourceTime } from './ops';

export const SAMPLE_RATE = 48000;
const silence = (n: number): Stereo => [new Float32Array(n), new Float32Array(n)];

/** Streams a clip's sound at 48 kHz stereo, starting anywhere, with its speed applied. */
class ClipSound {
  private iter: AsyncGenerator<{ buffer: AudioBuffer; timestamp: number }, void, unknown> | null = null;
  private buf: { data: Stereo; rate: number; start: number } | null = null;
  private pos: number;
  private ended = false;
  private stretcher: TimeStretcher | null;
  private carry: Stereo = silence(0);

  constructor(private clip: SoundClip, from: number) {
    this.pos = sourceTime(clip, from);
    this.stretcher = Math.abs(clip.speed - 1) > 1e-3 ? new TimeStretcher(clip.speed) : null;
  }

  async read(n: number): Promise<Stereo> {
    if (!this.stretcher) return this.source(n);
    // The stretcher works in fixed blocks, so keep the surplus for next time.
    const missing = n - this.carry[0].length;
    if (missing > 0) {
      const more = await this.stretcher.read(missing, (k) => this.source(k));
      this.carry = this.carry.map((c, i) => {
        const j = new Float32Array(c.length + more[i].length);
        j.set(c);
        j.set(more[i], c.length);
        return j;
      }) as Stereo;
    }
    const out = this.carry.map((c) => c.slice(0, n)) as Stereo;
    this.carry = this.carry.map((c) => c.slice(n)) as Stereo;
    return out;
  }

  /** Source audio from the current position, resampled to 48 kHz. Gaps and the end read as silence. */
  private async source(n: number): Promise<Stereo> {
    const out = silence(n);
    let i = 0;
    while (i < n && !this.ended) {
      if (!this.buf || this.pos >= this.buf.start + this.buf.data[0].length / this.buf.rate - 1e-9) {
        await this.advance();
        continue;
      }
      const { data, rate, start } = this.buf;
      const step = rate / SAMPLE_RATE;
      let at = (this.pos - start) * rate;
      if (at < -0.5) {
        const skip = Math.min(n - i, Math.ceil(-at / step));
        i += skip;
        this.pos += skip / SAMPLE_RATE;
        continue;
      }
      const len = data[0].length;
      const from = i;
      for (; i < n && at < len; i++, at += step) {
        const k = Math.max(0, Math.floor(at));
        const f = Math.max(0, at - k);
        const next = k + 1 < len ? k + 1 : k;
        out[0][i] = data[0][k] + (data[0][next] - data[0][k]) * f;
        out[1][i] = data[1][k] + (data[1][next] - data[1][k]) * f;
      }
      this.pos += (i - from) / SAMPLE_RATE;
    }
    return out;
  }

  private async advance() {
    if (!this.iter) {
      const { audio } = await openMedia(this.clip.assetId);
      if (!audio) {
        this.ended = true;
        return;
      }
      this.iter = new AudioBufferSink(audio).buffers(this.pos);
    }
    const r = await this.iter.next();
    if (r.done) {
      this.ended = true;
      return;
    }
    const { buffer, timestamp } = r.value;
    const l = buffer.getChannelData(0);
    this.buf = { data: [l, buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l], rate: buffer.sampleRate, start: timestamp };
  }

  close() {
    void this.iter?.return().catch(() => {});
  }
}

/** Gain at a moment within a clip: its volume shaped by its fades. */
export function gainAt(c: SoundClip, t: number): number {
  const into = t - c.start;
  const left = clipEnd(c) - t;
  if (into < 0 || left <= 0) return 0;
  return c.volume * (c.fadeIn > 0 ? Math.min(1, into / c.fadeIn) : 1) * (c.fadeOut > 0 ? Math.min(1, left / c.fadeOut) : 1);
}

export function audibleClips(p: VideoProject): { clip: SoundClip; level: number }[] {
  return p.tracks.flatMap((t) => (t.muted || t.volume <= 0 ? [] : t.clips.filter(hasSound)
    .filter((c) => c.volume > 0 && getAsset(c.assetId)?.hasAudio).map((clip) => ({ clip, level: t.volume }))));
}

/** Mixes the whole timeline in order. Preview and export both read from here, so they sound the same. */
export class Mixer {
  private readers = new Map<string, ClipSound>();
  private clips;
  private frame: number;

  constructor(project: VideoProject, from: number) {
    this.clips = audibleClips(project);
    this.frame = Math.round(from * SAMPLE_RATE);
  }

  async next(frames: number): Promise<Stereo> {
    const t0 = this.frame / SAMPLE_RATE;
    const t1 = (this.frame + frames) / SAMPLE_RATE;
    const out = silence(frames);
    for (const { clip, level } of this.clips) {
      if (clipEnd(clip) <= t0) {
        this.readers.get(clip.id)?.close();
        this.readers.delete(clip.id);
        continue;
      }
      if (clip.start >= t1) continue;
      const offset = Math.max(0, Math.round((clip.start - t0) * SAMPLE_RATE));
      if (offset >= frames) continue;
      let reader = this.readers.get(clip.id);
      if (!reader) this.readers.set(clip.id, (reader = new ClipSound(clip, Math.max(clip.start, t0))));
      const [l, r] = await reader.read(frames - offset);
      for (let i = 0; i < l.length; i++) {
        const g = gainAt(clip, t0 + (offset + i) / SAMPLE_RATE) * level;
        out[0][offset + i] += l[i] * g;
        out[1][offset + i] += r[i] * g;
      }
    }
    for (const ch of out) for (let i = 0; i < ch.length; i++) if (ch[i] > 1 || ch[i] < -1) ch[i] = Math.sign(ch[i]);
    this.frame += frames;
    return out;
  }

  close() {
    for (const r of this.readers.values()) r.close();
    this.readers.clear();
  }
}

export function toAudioBuffer([l, r]: Stereo): AudioBuffer {
  const b = new AudioBuffer({ numberOfChannels: 2, length: l.length, sampleRate: SAMPLE_RATE });
  b.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
  b.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
  return b;
}
