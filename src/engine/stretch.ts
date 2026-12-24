/**
 * Changes tempo without changing pitch (WSOLA): overlapping windows are taken from the input at
 * one pace and laid down at another, each nudged to where it best continues the last.
 */
const WINDOW = 2048;
const HOP = WINDOW / 2;
const SEEK = 512;

const HANN = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));

export type Stereo = [Float32Array, Float32Array];

export class TimeStretcher {
  private input: Stereo = [new Float32Array(0), new Float32Array(0)];
  /** Ideal read position within `input`. */
  private pos = 0;
  /** Where the previous window would naturally continue, or -1 at the start. */
  private natural = -1;
  private tail: Stereo = [new Float32Array(HOP), new Float32Array(HOP)];

  constructor(private speed: number) {}

  /** Produces `frames` samples, asking `pull` for input as required. */
  async read(frames: number, pull: (n: number) => Promise<Stereo>): Promise<Stereo> {
    const hops = Math.ceil(frames / HOP);
    const out: Stereo = [new Float32Array(hops * HOP), new Float32Array(hops * HOP)];
    for (let i = 0; i < hops; i++) await this.hop(out, i * HOP, pull);
    return out;
  }

  private async hop(out: Stereo, at: number, pull: (n: number) => Promise<Stereo>) {
    const need = Math.max(Math.floor(this.pos) + SEEK, this.natural) + WINDOW;
    const have = this.input[0].length;
    if (need > have) {
      const more = await pull(Math.max(need - have, 8192));
      this.input = this.input.map((ch, c) => {
        const joined = new Float32Array(ch.length + more[c].length);
        joined.set(ch);
        joined.set(more[c], ch.length);
        return joined;
      }) as Stereo;
    }
    const best = this.natural < 0 ? 0 : this.align(Math.floor(this.pos));
    for (let c = 0; c < 2; c++) {
      const src = this.input[c];
      const tail = this.tail[c];
      for (let i = 0; i < HOP; i++) {
        // The very first half window has nothing to blend with, so it is taken as is.
        out[c][at + i] = this.natural < 0 ? src[best + i] : tail[i] + src[best + i] * HANN[i];
        tail[i] = src[best + HOP + i] * HANN[HOP + i];
      }
    }
    this.natural = best + HOP;
    this.pos += HOP * this.speed;
    const drop = Math.min(Math.max(0, Math.floor(this.pos) - SEEK), this.natural);
    if (drop > 16384) {
      this.input = this.input.map((ch) => ch.slice(drop)) as Stereo;
      this.pos -= drop;
      this.natural -= drop;
    }
  }

  private align(ideal: number): number {
    const [l, r] = this.input;
    let best = ideal;
    let bestScore = -Infinity;
    const score = (at: number, step: number) => {
      let dot = 0;
      let energy = 1e-6;
      for (let i = 0; i < HOP; i += step) {
        const a = l[at + i] + r[at + i];
        dot += a * (l[this.natural + i] + r[this.natural + i]);
        energy += a * a;
      }
      return dot / Math.sqrt(energy);
    };
    const scan = (from: number, to: number, stride: number, step: number) => {
      for (let at = Math.max(0, from); at <= to; at += stride) {
        const s = score(at, step);
        if (s > bestScore) {
          bestScore = s;
          best = at;
        }
      }
    };
    // Coarse search, then refine around the winner.
    scan(ideal - SEEK, ideal + SEEK, 8, 8);
    const centre = best;
    bestScore = -Infinity;
    scan(centre - 8, Math.min(centre + 8, ideal + SEEK), 1, 4);
    return best;
  }
}
