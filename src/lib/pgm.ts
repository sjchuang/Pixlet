/** PGM (portable graymap), which browsers cannot read or write themselves. Robot maps often come as PGM, so greys must survive exactly. */
export const PGM_TYPE = 'image/x-portable-graymap';

const isSpace = (b: number) => b === 32 || (b >= 9 && b <= 13);

/** "P2" (text) or "P5" (binary), then white space or a comment. */
export const isPgm = (head: Uint8Array) => head[0] === 0x50 && (head[1] === 0x32 || head[1] === 0x35) && (isSpace(head[2]) || head[2] === 0x23);

export interface PgmHeader {
  binary: boolean;
  width: number;
  height: number;
  /** The value that stands for white, up to 65535. */
  max: number;
  /** Where the pixels start. */
  offset: number;
}

/** Reads the next whole number, passing over white space and # comments. */
function nextNumber(b: Uint8Array, at: number): [value: number, end: number] {
  while (at < b.length && (isSpace(b[at]) || b[at] === 0x23)) {
    if (b[at] === 0x23) while (at < b.length && b[at] !== 10 && b[at] !== 13) at++;
    else at++;
  }
  const start = at;
  let value = 0;
  while (at < b.length && b[at] >= 48 && b[at] <= 57) value = value * 10 + b[at++] - 48;
  if (at === start) throw new Error('damaged-pgm');
  return [value, at];
}

export function readPgmHeader(b: Uint8Array): PgmHeader {
  if (!isPgm(b)) throw new Error('damaged-pgm');
  const [width, a] = nextNumber(b, 2);
  const [height, c] = nextNumber(b, a);
  const [max, end] = nextNumber(b, c);
  const binary = b[1] === 0x35;
  // One white space ends the header; anything after it is already a pixel.
  const offset = end + 1;
  // A text pixel takes at least a digit, and all but the last a separator.
  const least = binary ? width * height * (max > 255 ? 2 : 1) : width * height * 2 - 1;
  if (!width || !height || !max || max > 65535 || b.length - offset < least) throw new Error('damaged-pgm');
  return { binary, width, height, max, offset };
}

/** The picture as RGBA. Files whose white is not 255 are scaled to 0-255. */
export function decodePgm(b: Uint8Array, header = readPgmHeader(b)): Uint8ClampedArray<ArrayBuffer> {
  const { binary, width, height, max, offset } = header;
  const out = new Uint8ClampedArray(width * height * 4);
  let at = offset;
  for (let i = 0; i < out.length; i += 4) {
    let v: number;
    if (!binary) [v, at] = nextNumber(b, at);
    else if (max > 255) v = b[at++] * 256 + b[at++];
    else v = b[at++];
    out[i] = out[i + 1] = out[i + 2] = max === 255 ? v : Math.round((v * 255) / max);
    out[i + 3] = 255;
  }
  return out;
}

/** Turns RGBA rows into grey bytes. A pixel that is already grey keeps its exact value. */
export function toGrey(rgba: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = Math.round((rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000);
  return out;
}

/** Binary, 8 bits per pixel. */
export const packPgm = (width: number, height: number, rows: Uint8Array<ArrayBuffer>[]) => new Blob([`P5\n${width} ${height}\n255\n`, ...rows], { type: PGM_TYPE });
