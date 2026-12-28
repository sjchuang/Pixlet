/**
 * Reads and writes GIF. Browsers only play GIFs and have no encoder; doing both here keeps every
 * frame, its timing, the loop count and transparency, and needs no FFmpeg download.
 */
export const GIF_TYPE = 'image/gif';
export const isGif = (head: Uint8Array) => head.length >= 6 && /^GIF8[79]a$/.test(String.fromCharCode(...head.subarray(0, 6)));

interface GifFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  /** What happens to its area before the next frame: 2 clears it, 3 brings back what was there. */
  dispose: number;
  /** Palette index that leaves the picture as it was, or -1. */
  hole: number;
  interlaced: boolean;
  /** Where the colour table starts in the file, and how many colours it has. */
  palette: number;
  colors: number;
  /** Where the compressed pixels start. */
  data: number;
}
export interface Gif {
  width: number;
  height: number;
  /** As stored: 0 repeats forever, null plays once. */
  loop: number | null;
  frames: GifFrame[];
  /** When each frame appears, in seconds. */
  starts: number[];
  duration: number;
  bytes: Uint8Array;
}

/** Reads the structure only; pixels are unpacked as they are needed. A cut-off file keeps the frames before the cut. */
export function parseGif(bytes: Uint8Array): Gif {
  if (!isGif(bytes) || bytes.length < 13) throw new Error('damaged-gif');
  const u16 = (at: number) => bytes[at] | (bytes[at + 1] << 8);
  const colorsIn = (flags: number) => (flags & 0x80 ? 2 << (flags & 7) : 0);
  const skipBlocks = (at: number) => {
    while (at < bytes.length && bytes[at]) at += bytes[at] + 1;
    return at + 1;
  };
  let width = u16(6);
  let height = u16(8);
  const globalColors = colorsIn(bytes[10]);
  const frames: GifFrame[] = [];
  const starts: number[] = [];
  let loop: number | null = null;
  let centis = 0;
  let control = { dispose: 0, hole: -1, delay: 0 };
  let at = 13 + globalColors * 3;
  while (at < bytes.length) {
    const kind = bytes[at++];
    if (kind === 0x21) {
      const label = bytes[at++];
      if (label === 0xf9) {
        const flags = bytes[at + 1];
        control = { dispose: (flags >> 2) & 7, hole: flags & 1 ? bytes[at + 4] : -1, delay: u16(at + 2) };
      } else if (label === 0xff && bytes[at] === 11 && bytes[at + 12] === 3 && bytes[at + 13] === 1) {
        const app = String.fromCharCode(...bytes.subarray(at + 1, at + 12));
        if (app === 'NETSCAPE2.0' || app === 'ANIMEXTS1.0') loop = u16(at + 14);
      }
      at = skipBlocks(at);
    } else if (kind === 0x2c) {
      if (at + 10 > bytes.length) break;
      const flags = bytes[at + 8];
      const local = colorsIn(flags);
      const frame: GifFrame = {
        x: u16(at), y: u16(at + 2), w: u16(at + 4), h: u16(at + 6), dispose: control.dispose, hole: control.hole, interlaced: !!(flags & 0x40),
        palette: local ? at + 9 : 13, colors: local || globalColors, data: at + 9 + local * 3,
      };
      if (frame.data + 1 >= bytes.length) break;
      frames.push(frame);
      starts.push(centis / 100);
      // Browsers show frames that ask for next to no time for a tenth of a second.
      centis += control.delay <= 1 ? 10 : control.delay;
      control = { dispose: 0, hole: -1, delay: 0 };
      at = skipBlocks(frame.data + 1);
    } else if (kind) break;
  }
  if (!frames.length) throw new Error('damaged-gif');
  width ||= frames[0].x + frames[0].w;
  height ||= frames[0].y + frames[0].h;
  if (!width || !height) throw new Error('damaged-gif');
  return { width, height, loop, frames, starts, duration: centis / 100, bytes };
}

/** The frame on screen at a moment, holding the last one after the end. */
export function frameIndexAt(g: Pick<Gif, 'starts'>, time: number): number {
  let lo = 0;
  let hi = g.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.starts[mid] <= time + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Unpacks LZW data into palette indexes. Stops early when the data is damaged. */
function unpack(b: Uint8Array, at: number, out: Uint8Array): number {
  const minSize = b[at++];
  if (minSize < 1 || minSize > 11) return 0;
  const clear = 1 << minSize;
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) suffix[i] = i;
  let size = minSize + 1;
  let next = clear + 2;
  let prev = -1;
  let first = 0;
  let bits = 0;
  let held = 0;
  let left = 0;
  let n = 0;
  while (n < out.length) {
    while (held < size) {
      if (!left) {
        left = b[at++];
        if (!left) return n;
      }
      if (at >= b.length) return n;
      bits |= b[at++] << held;
      held += 8;
      left--;
    }
    let code = bits & ((1 << size) - 1);
    bits >>>= size;
    held -= size;
    if (code === clear) {
      size = minSize + 1;
      next = clear + 2;
      prev = -1;
      continue;
    }
    if (code === clear + 1) return n;
    if (prev < 0) {
      if (code >= clear) return n;
      out[n++] = first = code;
      prev = code;
      continue;
    }
    if (code > next) return n;
    const entry = code;
    let depth = 0;
    if (code === next) {
      stack[depth++] = first;
      code = prev;
    }
    while (code >= clear) {
      stack[depth++] = suffix[code];
      code = prefix[code];
    }
    first = code;
    out[n++] = first;
    while (depth && n < out.length) out[n++] = stack[--depth];
    if (next < 4096) {
      prefix[next] = prev;
      suffix[next++] = first;
      if (next === 1 << size && size < 12) size++;
    }
    prev = entry;
  }
  return n;
}

const CHECKPOINT = 24;
const MAX_CHECKPOINT_BYTES = 192 * 1024 * 1024;

/** Builds whole pictures from a GIF's partial frames. Going forward is cheap; going back restarts from a checkpoint. */
export class GifFrames {
  private readonly pixels: Uint32Array<ArrayBuffer>;
  private current = -1;
  private before: Uint32Array<ArrayBuffer> | null = null;
  private readonly checkpoints = new Map<number, Uint32Array<ArrayBuffer>>();

  constructor(readonly gif: Gif) {
    this.pixels = new Uint32Array(gif.width * gif.height);
  }

  /** RGBA of one frame. The memory is reused by the next call. */
  frame(index: number): Uint8ClampedArray<ArrayBuffer> {
    if (index < this.current || index - this.current > CHECKPOINT) this.rewind(index);
    while (this.current < index) this.step();
    return new Uint8ClampedArray(this.pixels.buffer);
  }

  private rewind(index: number) {
    let from = index - (index % CHECKPOINT);
    while (from > 0 && !this.checkpoints.has(from)) from -= CHECKPOINT;
    if (from <= this.current && this.current <= index) return;
    const saved = this.checkpoints.get(from);
    if (saved) this.pixels.set(saved);
    else this.pixels.fill(0);
    this.before = null;
    this.current = from - 1;
    this.settled = true;
  }

  /** Whether the current frame's disposal has already happened, as in a checkpoint. */
  private settled = true;

  private step() {
    const { gif, pixels } = this;
    if (!this.settled) this.dispose(gif.frames[this.current]);
    const i = ++this.current;
    if (i && i % CHECKPOINT === 0 && !this.checkpoints.has(i) && (this.checkpoints.size + 1) * pixels.byteLength <= MAX_CHECKPOINT_BYTES) this.checkpoints.set(i, pixels.slice());
    const f = gif.frames[i];
    this.before = f.dispose === 3 ? pixels.slice() : null;
    this.settled = false;
    const indexes = new Uint8Array(f.w * f.h);
    const count = unpack(gif.bytes, f.data, indexes);
    const colors = new Uint32Array(256);
    for (let c = 0; c < f.colors; c++) {
      const p = f.palette + c * 3;
      colors[c] = rgb(gif.bytes[p], gif.bytes[p + 1], gif.bytes[p + 2]);
    }
    const rows = f.interlaced ? interlacedRows(f.h) : null;
    const w = Math.min(f.w, gif.width - f.x);
    for (let r = 0; r * f.w < count; r++) {
      const y = f.y + (rows ? rows[r] : r);
      if (y >= gif.height) continue;
      const from = r * f.w;
      const to = y * gif.width + f.x;
      for (let x = 0; x < w && from + x < count; x++) {
        const c = indexes[from + x];
        if (c !== f.hole && c < f.colors) pixels[to + x] = colors[c];
      }
    }
  }

  private dispose(f: GifFrame) {
    if (f.dispose === 3 && this.before) this.pixels.set(this.before);
    else if (f.dispose === 2) {
      const { width, height } = this.gif;
      for (let y = f.y; y < Math.min(height, f.y + f.h); y++) this.pixels.fill(0, y * width + Math.min(f.x, width), y * width + Math.min(f.x + f.w, width));
    }
  }
}

/** Whether the backdrop may show through somewhere. */
export function hasHoles(frames: GifFrames): boolean {
  if (frames.gif.frames.some((f) => f.dispose === 2 && f.hole >= 0)) return true;
  const first = frames.frame(0);
  for (let i = 3; i < first.length; i += 4) if (!first[i]) return true;
  return false;
}

function interlacedRows(h: number): number[] {
  const rows: number[] = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < h; y += step) rows.push(y);
  return rows;
}

/** One pixel as canvas memory holds it: red in the lowest byte. */
const rgb = (r: number, g: number, b: number) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;

/* ---- timing ---- */

/**
 * Turns the moments when a picture may change into frames. GIF counts in hundredths of a second,
 * and players slow down anything shorter than two. `at` is mid-frame, clear of rounding at the edges.
 */
export function gifSchedule(changes: number[], end: number): { at: number; delay: number }[] {
  const last = Math.max(2, Math.round(end * 100));
  const cuts = [0];
  for (const c of changes.map((s) => Math.round(s * 100)).sort((a, b) => a - b)) if (c >= cuts[cuts.length - 1] + 2 && c <= last - 2) cuts.push(c);
  return cuts.map((c, i) => {
    const next = cuts[i + 1] ?? last;
    return { at: Math.min((c + next) / 200, end), delay: next - c };
  });
}

/* ---- writing ---- */

interface Palette {
  /** Red, green and blue per colour. */
  table: number[];
  indexOf(pixel: number, x: number, y: number): number;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Keeps every colour when they fit; otherwise keeps the common ones and averages the rest. */
function makePalette(counts: Map<number, number>, limit: number): Palette {
  const exact = new Map<number, number>();
  const table: number[] = [];
  const add = (r: number, g: number, b: number) => table.push(r, g, b) / 3 - 1;
  const keep = (p: number) => void exact.set(p, add(p & 255, (p >> 8) & 255, (p >> 16) & 255));
  if (counts.size <= limit) {
    for (const p of counts.keys()) keep(p);
    return { table, indexOf: (p) => exact.get(p)! };
  }
  let total = 0;
  for (const n of counts.values()) total += n;
  // Flat areas and a GIF's own colours come through untouched when text or a shape adds more.
  const common = [...counts].filter(([, n]) => n >= total / 1024).sort((a, b) => b[1] - a[1]).slice(0, Math.floor(limit * 0.75));
  for (const [p] of common) keep(p);
  averageColors(counts, exact, limit - exact.size).forEach(([r, g, b]) => add(r, g, b));

  const nearest = new Int16Array(32768).fill(-1);
  const find = (r: number, g: number, b: number) => {
    const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    if (nearest[bin] >= 0) return nearest[bin];
    const [cr, cg, cb] = [(r & 248) + 4, (g & 248) + 4, (b & 248) + 4];
    let best = 0;
    let least = Infinity;
    for (let i = 0; i < table.length; i += 3) {
      const d = 2 * (table[i] - cr) ** 2 + 4 * (table[i + 1] - cg) ** 2 + (table[i + 2] - cb) ** 2;
      if (d < least) {
        least = d;
        best = i / 3;
      }
    }
    return (nearest[bin] = best);
  };
  const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
  return {
    table,
    indexOf(p, x, y) {
      const own = exact.get(p);
      if (own !== undefined) return own;
      const [r, g, b] = [p & 255, (p >> 8) & 255, (p >> 16) & 255];
      const i = find(r, g, b);
      if (Math.abs(table[i * 3] - r) + Math.abs(table[i * 3 + 1] - g) + Math.abs(table[i * 3 + 2] - b) <= 8) return i;
      // A fixed pattern, unlike error diffusion, does not crawl from frame to frame.
      const d = BAYER[(y & 3) * 4 + (x & 3)] - 7.5;
      return find(clamp8(r + d), clamp8(g + d), clamp8(b + d));
    },
  };
}

/** Median cut over 32 levels per channel. */
function averageColors(counts: Map<number, number>, skip: Map<number, number>, limit: number): number[][] {
  const sums = new Map<number, [n: number, r: number, g: number, b: number]>();
  for (const [p, n] of counts) {
    if (skip.has(p)) continue;
    const [r, g, b] = [p & 255, (p >> 8) & 255, (p >> 16) & 255];
    const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const s = sums.get(bin);
    if (s) {
      s[0] += n;
      s[1] += r * n;
      s[2] += g * n;
      s[3] += b * n;
    } else sums.set(bin, [n, r * n, g * n, b * n]);
  }
  type Entry = [n: number, r: number, g: number, b: number];
  const box = (entries: Entry[]) => {
    let axis = 1;
    let side = 0;
    let n = 0;
    for (const e of entries) n += e[0];
    for (const c of [1, 2, 3]) {
      let lo = 255;
      let hi = 0;
      for (const e of entries) {
        if (e[c] < lo) lo = e[c];
        if (e[c] > hi) hi = e[c];
      }
      if (hi - lo > side) [side, axis] = [hi - lo, c];
    }
    return { entries, n, axis, weight: entries.length > 1 ? side * side * Math.sqrt(n) : 0 };
  };
  const boxes = [box([...sums.values()].map(([n, r, g, b]) => [n, r / n, g / n, b / n]))];
  while (boxes.length < limit) {
    let at = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].weight > boxes[at].weight) at = i;
    const { entries, n, axis, weight } = boxes[at];
    if (!weight) break;
    entries.sort((a, b) => a[axis] - b[axis]);
    let half = 0;
    let cut = 0;
    while (cut < entries.length - 1 && (half < n / 2 || !cut)) half += entries[cut++][0];
    boxes.splice(at, 1, box(entries.slice(0, cut)), box(entries.slice(cut)));
  }
  return boxes.filter((b) => b.n).map(({ entries, n }) => [1, 2, 3].map((c) => Math.round(entries.reduce((s, e) => s + e[c] * e[0], 0) / n)));
}

class Bytes {
  private parts: Uint8Array<ArrayBuffer>[] = [];
  private buf = new Uint8Array(65536);
  private n = 0;
  push(...v: number[]) {
    for (const x of v) this.byte(x);
  }
  u16(v: number) {
    this.push(v & 255, v >> 8);
  }
  byte(v: number) {
    if (this.n === this.buf.length) this.flush();
    this.buf[this.n++] = v;
  }
  private flush() {
    this.parts.push(this.buf.slice(0, this.n));
    this.n = 0;
  }
  done(type: string) {
    this.flush();
    return new Blob(this.parts, { type });
  }
}

function pack(out: Bytes, indexes: Uint8Array, minSize: number) {
  const clear = 1 << minSize;
  // Open addressing: key is prefix and next index, plus one so that zero means empty.
  const keys = new Int32Array(16384);
  const codes = new Uint16Array(16384);
  const block = new Uint8Array(255);
  let filled = 0;
  let bits = 0;
  let held = 0;
  let size = minSize + 1;
  let next = clear + 2;
  const flush = () => {
    if (!filled) return;
    out.byte(filled);
    for (let i = 0; i < filled; i++) out.byte(block[i]);
    filled = 0;
  };
  const byte = (v: number) => {
    block[filled++] = v;
    if (filled === 255) flush();
  };
  const emit = (code: number) => {
    bits |= code << held;
    held += size;
    while (held >= 8) {
      byte(bits & 255);
      bits >>>= 8;
      held -= 8;
    }
  };
  out.byte(minSize);
  emit(clear);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const c = indexes[i];
    const key = ((prefix << 8) | c) + 1;
    let slot = (Math.imul(key, 0x9e3779b1) >>> 18) & 16383;
    while (keys[slot] && keys[slot] !== key) slot = (slot + 1) & 16383;
    if (keys[slot]) {
      prefix = codes[slot];
      continue;
    }
    emit(prefix);
    prefix = c;
    if (next === 4096) {
      emit(clear);
      keys.fill(0);
      size = minSize + 1;
      next = clear + 2;
      continue;
    }
    keys[slot] = key;
    codes[slot] = next;
    // The reader is one entry behind, so its codes widen one step later.
    if (next++ === 1 << size) size++;
  }
  emit(prefix);
  // The reader has just added an entry, which may widen the end mark.
  if (next === 1 << size && size < 12) size++;
  emit(clear + 1);
  if (held) byte(bits & 255);
  flush();
  out.byte(0);
}

/** Writes frames one at a time, each holding only what changed since the one before. */
export class GifWriter {
  private out = new Bytes();
  /** The newest frame, kept back until the one after it says whether it must be cleared. */
  private held: { px: Uint32Array; delay: number } | null = null;
  private shown: Uint32Array;

  constructor(private width: number, private height: number, loop: number | null) {
    this.shown = new Uint32Array(width * height);
    for (const c of 'GIF89a') this.out.byte(c.charCodeAt(0));
    this.out.u16(width);
    this.out.u16(height);
    this.out.push(0x70, 0, 0);
    if (loop === null) return;
    this.out.push(0x21, 0xff, 11);
    for (const c of 'NETSCAPE2.0') this.out.byte(c.charCodeAt(0));
    this.out.push(3, 1, loop & 255, loop >> 8, 0);
  }

  /** Takes over the pixel memory. `delay` is in hundredths of a second. */
  add(rgba: Uint8ClampedArray<ArrayBuffer>, delay: number) {
    const px = new Uint32Array(rgba.buffer);
    // A GIF pixel is either there or not.
    for (let i = 0; i < px.length; i++) px[i] = px[i] >>> 24 < 128 ? 0 : (px[i] | 0xff000000) >>> 0;
    const { held } = this;
    if (held) {
      let same = true;
      let uncovers = false;
      for (let i = 0; i < px.length; i++) {
        if (px[i] === held.px[i]) continue;
        same = false;
        if (px[i]) continue;
        uncovers = true;
        break;
      }
      if (same && held.delay + delay <= 65535) {
        held.delay += delay;
        return;
      }
      this.write(held.px, held.delay, uncovers);
    }
    this.held = { px, delay };
  }

  finish(): Blob {
    if (this.held) this.write(this.held.px, this.held.delay, false);
    this.held = null;
    this.out.byte(0x3b);
    return this.out.done(GIF_TYPE);
  }

  private write(px: Uint32Array, delay: number, clearAfter: boolean) {
    const { width, height, shown } = this;
    let [x0, y0, x1, y1] = [width, height, -1, -1];
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (px[i] === shown[i]) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
    // Clearing takes in the whole picture. Nothing changed at all: one empty pixel carries the delay.
    if (clearAfter) [x0, y0, x1, y1] = [0, 0, width - 1, height - 1];
    else if (x1 < 0) [x0, y0, x1, y1] = [0, 0, 0, 0];
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;

    const count = (all: boolean) => {
      const counts = new Map<number, number>();
      let holes = false;
      for (let y = y0; y <= y1; y++) {
        for (let i = y * width + x0, end = i + w; i < end; i++) {
          const p = px[i];
          if (!p || (!all && p === shown[i])) holes = true;
          else counts.set(p, (counts.get(p) ?? 0) + 1);
        }
      }
      return { counts, holes };
    };
    let all = false;
    let { counts, holes } = count(false);
    if (holes && counts.size > 255) {
      // With 256 colours there is no index left for "unchanged"; repeat those pixels if that keeps every colour.
      const whole = count(true);
      if (!whole.holes && whole.counts.size <= 256) {
        all = true;
        ({ counts, holes } = whole);
      }
    }
    const palette = makePalette(counts, holes ? 255 : 256);
    const colors = palette.table.length / 3;
    const hole = holes ? colors : -1;
    const indexes = new Uint8Array(w * h);
    for (let y = y0, n = 0; y <= y1; y++) {
      for (let x = x0, i = y * width + x0; x <= x1; x++, i++, n++) {
        const p = px[i];
        indexes[n] = !p || (!all && p === shown[i]) ? hole : palette.indexOf(p, x, y);
      }
    }
    let depth = 1;
    while (1 << depth < colors + (holes ? 1 : 0)) depth++;

    const { out } = this;
    out.push(0x21, 0xf9, 4, ((clearAfter ? 2 : 1) << 2) | (holes ? 1 : 0));
    out.u16(Math.min(65535, Math.max(2, delay)));
    out.push(holes ? hole : 0, 0, 0x2c);
    for (const v of [x0, y0, w, h]) out.u16(v);
    out.byte(0x80 | (depth - 1));
    for (let i = 0; i < 3 << depth; i++) out.byte(palette.table[i] ?? 0);
    pack(out, indexes, Math.max(2, depth));
    this.shown = clearAfter ? new Uint32Array(px.length) : px;
  }
}
