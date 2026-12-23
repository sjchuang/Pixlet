import { signal } from '@preact/signals';
import { getAsset, getBitmap } from '../engine/assets';
import { FrameReader } from '../engine/media';
import { ctx2d, makeCanvas } from '../lib/util';
import { renderFrame } from './compositor';
import { Mixer, SAMPLE_RATE, audibleClips, toAudioBuffer } from './mixer';
import { type VideoProject, type VisualClip, clipEnd, isVisual } from './model';
import { projectDuration, sourceTime, visibleAt } from './ops';

const PREVIEW_SIDE = 1280;
const BLOCK = 9600;
const LOOKAHEAD = 0.6;
const PRELOAD = 1.2;

export const time = signal(0);
export const playing = signal(false);

/** Preview player. The audio clock leads; pictures follow it and may skip, sound never does. */
class Player {
  private canvas: HTMLCanvasElement | null = null;
  private readers = new Map<string, FrameReader>();
  private project: VideoProject | null = null;
  private audio: AudioContext | null = null;
  private run = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private refreshing = false;
  private dirty = false;
  private soundKey = '';

  attach(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    if (canvas) this.refresh();
  }

  setProject(p: VideoProject | null) {
    if (p === this.project) return;
    this.project = p;
    if (!p) {
      this.stop();
      this.closeReaders(new Set());
      return;
    }
    if (!playing.peek()) this.refresh();
    // Picture edits show up in the running loop; only a change in sound needs a restart.
    else if (soundOf(p) !== this.soundKey) void this.play();
  }

  seek(t: number) {
    const end = this.project ? projectDuration(this.project) : 0;
    time.value = Math.min(Math.max(0, t), end);
    if (playing.peek()) void this.play();
    else this.refresh();
  }

  toggle() {
    if (playing.peek()) this.pause();
    else void this.play();
  }

  pause() {
    this.stop();
    this.refresh();
  }

  private stop() {
    this.run++;
    playing.value = false;
    for (const s of this.sources) s.stop();
    this.sources.clear();
  }

  private lookup = (c: VisualClip) => {
    if (c.type === 'image') return getBitmap(c.assetId) ?? null;
    return this.readers.get(c.id)?.current ?? null;
  };

  private reader(c: VisualClip): FrameReader | null {
    if (c.type !== 'video') return null;
    let r = this.readers.get(c.id);
    if (!r && getAsset(c.assetId)) this.readers.set(c.id, (r = new FrameReader(c.assetId, PREVIEW_SIDE)));
    return r ?? null;
  }

  private closeReaders(keep: Set<string>) {
    for (const [id, r] of this.readers) {
      if (keep.has(id)) continue;
      r.close();
      this.readers.delete(id);
    }
  }

  private draw(p: VideoProject, t: number) {
    const c = this.canvas;
    if (!c) return;
    const k = Math.min(1, PREVIEW_SIDE / Math.max(p.width, p.height));
    const w = Math.round(p.width * k);
    const h = Math.round(p.height * k);
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    renderFrame(ctx2d(c, { alpha: false }), p, t, this.lookup);
  }

  /** While paused: decodes the exact frame, then draws. Fast scrubbing only shows the latest request. */
  refresh() {
    if (this.refreshing) {
      this.dirty = true;
      return;
    }
    this.refreshing = true;
    void (async () => {
      do {
        this.dirty = false;
        const p = this.project;
        if (!p || playing.peek()) break;
        const t = stillTime(p, time.peek());
        const items = visibleAt(p, t);
        try {
          await Promise.all(items.map(({ clip }) => (clip.type === 'video' ? this.reader(clip)?.frameAt(sourceTime(clip, t)) : null)));
        } catch (e) {
          console.warn('preview frame', e);
        }
        if (playing.peek()) break;
        this.closeReaders(new Set(items.map((i) => i.clip.id)));
        this.draw(p, t);
      } while (this.dirty);
      this.refreshing = false;
    })();
  }

  async play() {
    const p = this.project;
    if (!p) return;
    const end = projectDuration(p);
    if (end <= 0) return;
    this.stop();
    const run = this.run;
    this.soundKey = soundOf(p);
    const from = time.peek() >= end - 0.02 ? 0 : time.peek();
    time.value = from;
    playing.value = true;
    this.audio ??= new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
    const ac = this.audio;
    await ac.resume();
    if (run !== this.run) return;
    const mixer = new Mixer(p, from);
    const first = await mixer.next(BLOCK);
    if (run !== this.run) return mixer.close();
    const t0 = ac.currentTime + 0.05;
    let queued = 0;
    const schedule = (block: [Float32Array, Float32Array]) => {
      const at = t0 + queued / SAMPLE_RATE;
      queued += BLOCK;
      const late = ac.currentTime - at;
      if (late >= BLOCK / SAMPLE_RATE) return;
      const node = ac.createBufferSource();
      node.buffer = toAudioBuffer(block);
      node.connect(ac.destination);
      node.onended = () => this.sources.delete(node);
      node.start(Math.max(at, ac.currentTime), Math.max(0, late));
      this.sources.add(node);
    };
    schedule(first);
    void (async () => {
      try {
        while (run === this.run && from + queued / SAMPLE_RATE < end + 0.1) {
          if (t0 + queued / SAMPLE_RATE - ac.currentTime > LOOKAHEAD) await new Promise((r) => setTimeout(r, 60));
          else {
            const block = await mixer.next(BLOCK);
            if (run === this.run) schedule(block);
          }
        }
      } catch (e) {
        console.warn('preview audio', e);
      } finally {
        mixer.close();
      }
    })();

    const tick = () => {
      if (run !== this.run) return;
      const p = this.project!;
      const visuals = p.tracks.flatMap((t) => (t.hidden ? [] : t.clips.filter(isVisual)));
      const t = Math.max(from, from + ac.currentTime - t0);
      if (t >= end) {
        this.stop();
        time.value = end;
        this.refresh();
        return;
      }
      time.value = t;
      const active = new Set<string>();
      for (const { clip } of visibleAt(p, t)) {
        active.add(clip.id);
        if (clip.type === 'video') this.reader(clip)?.request(sourceTime(clip, t));
      }
      for (const c of visuals) {
        // Open the next clips early so cuts land without a hitch.
        if (active.has(c.id) || c.start < t || c.start > t + PRELOAD || clipEnd(c) < t) continue;
        active.add(c.id);
        const r = this.reader(c);
        if (r && !r.current) r.request(c.type === 'video' ? sourceTime(c, Math.max(t, c.start - (c.transIn?.duration ?? 0) / 2)) : 0);
      }
      this.closeReaders(active);
      this.draw(p, t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

export const player = new Player();

const soundOf = (p: VideoProject) => JSON.stringify([projectDuration(p), audibleClips(p)]);

/** Parked at the very end there is nothing on screen; show the last frame instead. */
const stillTime = (p: VideoProject, t: number) => {
  const end = projectDuration(p);
  return t >= end && end > 0 ? end - 1 / 60 : t;
};

/** The current picture at the project's full size. */
export async function renderStill(p: VideoProject, at: number): Promise<HTMLCanvasElement> {
  const t = stillTime(p, at);
  const c = makeCanvas(p.width, p.height);
  const readers = new Map<string, FrameReader>();
  try {
    for (const { clip } of visibleAt(p, t)) {
      if (clip.type !== 'video') continue;
      const r = new FrameReader(clip.assetId, 8192);
      readers.set(clip.id, r);
      await r.frameAt(sourceTime(clip, t));
    }
    renderFrame(ctx2d(c), p, t, (q) => (q.type === 'image' ? getBitmap(q.assetId) ?? null : readers.get(q.id)?.current ?? null));
    return c;
  } finally {
    for (const r of readers.values()) r.close();
  }
}
