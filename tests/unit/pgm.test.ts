import { describe, expect, it } from 'vitest';
import { decodePgm, isPgm, packPgm, readPgmHeader, toGrey } from '../../src/lib/pgm';

const bytes = (head: string, ...pixels: number[]) => new Uint8Array([...new TextEncoder().encode(head), ...pixels]);
const greys = (b: Uint8Array) => [...toGrey(decodePgm(b))];

describe('PGM', () => {
  it('reads binary files, even when a pixel looks like white space or a comment', () => expect(greys(bytes('P5\n# map\n3 2\n255\n', 10, 35, 32, 0, 205, 254))).toEqual([10, 35, 32, 0, 205, 254]));
  it('reads text files with comments', () => expect(greys(bytes('P2 # c\n3 1 # size\n255\n0 128\n# more\n255'))).toEqual([0, 128, 255]));
  it('scales other depths to 0-255', () => {
    expect(greys(bytes('P5 3 1 65535\n', 0, 0, 0x80, 0x80, 0xff, 0xff))).toEqual([0, 128, 255]);
    expect(greys(bytes('P2 3 1 15 0 5 15'))).toEqual([0, 85, 255]);
  });
  it('keeps every grey exactly through a save', async () => {
    const all = Array.from({ length: 256 }, (_, i) => i);
    const grey = toGrey(decodePgm(bytes('P5\n16 16\n255\n', ...all)));
    const saved = new Uint8Array(await packPgm(16, 16, [grey]).arrayBuffer());
    expect([...saved]).toEqual([...bytes('P5\n16 16\n255\n', ...all)]);
  });
  it('turns away damaged files and other formats', () => {
    for (const b of [bytes('P5\n9 9\n255\n', 1, 2), bytes('P5\n0 9\n255\n'), bytes('P5\n1 1\n70000\n', 1, 1), bytes('P2 2 1 255 1 x'), bytes('P5\n99999999 99999999\n255\n', 1)]) expect(() => decodePgm(b)).toThrow('damaged-pgm');
    expect(isPgm(bytes('P6\n1 1\n255\n'))).toBe(false);
    expect(readPgmHeader(bytes('P5 1 1 255\n', 7)).offset).toBe(11);
  });
});
