import { describe, expect, it } from 'vitest';
import { GifFrames, GifWriter, frameIndexAt, gifSchedule, isGif, parseGif } from '../../src/lib/gif';

type Rgba = [number, number, number, number];
const picture = (w: number, h: number, at: (x: number, y: number) => Rgba) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(at(x, y), (y * w + x) * 4);
  return d;
};
async function roundTrip(w: number, h: number, frames: { px: Uint8ClampedArray<ArrayBuffer>; delay: number }[], loop: number | null = 0) {
  const out = new GifWriter(w, h, loop);
  // The writer takes the memory it is given, so hand it copies.
  for (const f of frames) out.add(f.px.slice(), f.delay);
  const gif = parseGif(new Uint8Array(await out.finish().arrayBuffer()));
  return { gif, frames: new GifFrames(gif) };
}
const noise = (seed: number) => (x: number, y: number) => ((x * 7919 + y * 104729 + seed * 1299709) ^ (x * y * 31)) >>> 0;

describe('GIF', () => {
  it('keeps pixels, delays, loop count and holes', async () => {
    const frames = Array.from({ length: 60 }, (_, i) => ({
      delay: 3 + (i % 5),
      // A square moves over a clear backdrop, so pixels both appear and vanish.
      px: picture(37, 23, (x, y) => (Math.abs(x - (i % 37)) < 5 && y > 6 && y < 17 ? [i * 4, x * 6, y * 10, 255] : [0, 0, 0, 0])),
    }));
    const r = await roundTrip(37, 23, frames, 3);
    expect(r.gif).toMatchObject({ width: 37, height: 23, loop: 3 });
    expect(r.gif.starts.length).toBe(60);
    expect(r.gif.duration).toBeCloseTo(frames.reduce((s, f) => s + f.delay, 0) / 100);
    // Out of order too: going back restarts from a checkpoint.
    for (const i of [...frames.keys(), 59, 50, 3, 25, 24, 0, 47]) expect(r.frames.frame(i), `frame ${i}`).toEqual(frames[i].px);
  });

  it('packs long, varied data through every code width', async () => {
    const colors = (n: number, seed: number) => picture(200, 150, (x, y) => {
      const v = noise(seed)(x, y) % n;
      return [v, (v * 3) % 256, 255 - v, 255];
    });
    for (const n of [2, 3, 17, 255, 256]) {
      const frames = [colors(n, 1), colors(n, 2)].map((px) => ({ px, delay: 4 }));
      const r = await roundTrip(200, 150, frames);
      frames.forEach((f, i) => expect(r.frames.frame(i), `${n} colours, frame ${i}`).toEqual(f.px));
    }
  });

  it('stays close with too many colours, and keeps the common ones exact', async () => {
    const px = picture(256, 128, (x, y) => (y < 40 ? [12, 34, 56, 255] : [x, y * 2, 255 - x, 255]));
    const back = (await roundTrip(256, 128, [{ px, delay: 10 }])).frames.frame(0);
    expect(back.subarray(0, 256 * 40 * 4)).toEqual(px.subarray(0, 256 * 40 * 4));
    let error = 0;
    for (let i = 0; i < px.length; i++) error += Math.abs(px[i] - back[i]);
    expect(error / px.length).toBeLessThan(5);
  });

  it('joins repeated pictures into one longer frame', async () => {
    const px = picture(8, 8, () => [9, 9, 9, 255]);
    const { gif } = await roundTrip(8, 8, [{ px, delay: 5 }, { px, delay: 7 }], null);
    expect(gif.starts).toEqual([0]);
    expect(gif).toMatchObject({ duration: 0.12, loop: null });
  });

  it('survives a cut-off file and refuses other data', async () => {
    const out = new GifWriter(64, 64, 0);
    for (let i = 0; i < 4; i++) out.add(picture(64, 64, (x, y) => [noise(i)(x, y) % 256, 0, 0, 255]), 5);
    const bytes = new Uint8Array(await out.finish().arrayBuffer());
    const cut = parseGif(bytes.slice(0, bytes.length * 0.6));
    expect(cut.frames.length).toBeGreaterThan(1);
    expect(() => new GifFrames(cut).frame(cut.frames.length - 1)).not.toThrow();
    expect(() => parseGif(new Uint8Array(20))).toThrow('damaged-gif');
    expect(isGif(new Uint8Array(3))).toBe(false);
  });

  it('finds frames by time and plans them in hundredths', () => {
    const g = { starts: [0, 0.1, 0.35] };
    expect([0, 0.099, 0.1, 0.34, 0.35, 9].map((t) => frameIndexAt(g, t))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(gifSchedule([0.1, 0, 0.35, 0.355, 0.1], 0.5)).toEqual([{ at: 0.05, delay: 10 }, { at: 0.225, delay: 25 }, { at: 0.425, delay: 15 }]);
    expect(gifSchedule([], 1)).toEqual([{ at: 0.5, delay: 100 }]);
  });
});
