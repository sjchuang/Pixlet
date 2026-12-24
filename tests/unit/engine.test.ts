import { describe, expect, it } from 'vitest';
import { NEUTRAL, adjustPixels } from '../../src/engine/color';
import { TimeStretcher, type Stereo } from '../../src/engine/stretch';
import { wrapLines } from '../../src/engine/text';
import { History } from '../../src/lib/history';
import { packProject, unpackProject } from '../../src/lib/project-file';
import { parseSubtitles, toSrt } from '../../src/video/srt';

const px = (rgb: number[], a: Partial<typeof NEUTRAL>) => {
  const d = new Uint8ClampedArray([...rgb, 255]);
  adjustPixels(d, 1, 1, { ...NEUTRAL, ...a });
  return [...d.slice(0, 3)];
};

describe('colour', () => {
  it('neutral settings change nothing', () => expect(px([12, 130, 250], {})).toEqual([12, 130, 250]));
  it('moves the right way', () => {
    expect(px([100, 100, 100], { brightness: 50 })[0]).toBeGreaterThan(120);
    expect(px([60, 60, 60], { contrast: 50 })[0]).toBeLessThan(50);
    const [r, g, b] = px([200, 80, 40], { saturation: -100 });
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
    const warm = px([128, 128, 128], { temperature: 60 });
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });
});

describe('time stretching', () => {
  const tone = (hz: number) => {
    let n = 0;
    return async (k: number): Promise<Stereo> => {
      const l = Float32Array.from({ length: k }, (_, i) => Math.sin((2 * Math.PI * hz * (n + i)) / 48000) * 0.5);
      n += k;
      return [l, l.slice()];
    };
  };
  const pitch = (d: Float32Array) => {
    let crossings = 0;
    for (let i = 1; i < d.length; i++) if (d[i - 1] < 0 && d[i] >= 0) crossings++;
    return (crossings * 48000) / d.length;
  };
  it.each([0.5, 1.5, 2, 4, 16])('keeps pitch and level at %s×', async (speed) => {
    const s = new TimeStretcher(speed);
    let pulled = 0;
    const source = tone(440);
    const [l] = await s.read(48000, (k) => { pulled += k; return source(k); });
    expect(Math.abs(pitch(l) - 440)).toBeLessThan(6);
    expect(Math.max(...l.slice(4096))).toBeGreaterThan(0.45);
    expect(Math.max(...l)).toBeLessThan(0.56);
    expect(Math.abs(pulled / 48000 - speed)).toBeLessThan(0.35);
  });
});

describe('text wrapping', () => {
  const m = (s: string) => [...s].reduce((n, c) => n + (c > '\u2e80' ? 2 : 1), 0);
  it('breaks Latin at words and Chinese anywhere', () => {
    expect(wrapLines('hello big world', 9, m)).toEqual(['hello big', 'world']);
    expect(wrapLines('今天天氣很好', 6, m)).toEqual(['今天天', '氣很好']);
  });
  it('keeps closing punctuation off the start of a line', () => expect(wrapLines('今天好，走吧', 6, m)).toEqual(['今天', '好，走', '吧']));
  it('splits words that are too long and keeps newlines', () => {
    expect(wrapLines('abcdefgh', 3, m)).toEqual(['abc', 'def', 'gh']);
    expect(wrapLines('a\n\nb', 3, m)).toEqual(['a', '', 'b']);
  });
});

describe('subtitles', () => {
  it('round-trips SRT', () => {
    const cues = [{ start: 1.5, end: 3, text: '你好\n世界' }, { start: 3661.007, end: 3662, text: 'bye' }];
    expect(parseSubtitles(toSrt(cues))).toEqual(cues);
  });
  it('reads VTT, CRLF, a BOM and tags', () => {
    expect(parseSubtitles('\uFEFFWEBVTT\r\n\r\n00:01.000 --> 00:02.500 align:start\r\n<i>Hi</i>\r\n')).toEqual([{ start: 1, end: 2.5, text: 'Hi' }]);
  });
  it('skips broken cues', () => expect(parseSubtitles('1\n00:00:05,000 --> 00:00:02,000\nx\n\nnonsense')).toEqual([]));
});

describe('undo history', () => {
  it('merges one gesture into one step', () => {
    const h = new History(0);
    h.commit(1, '!a');
    h.commit(2, '!a');
    h.commit(3, '!b');
    h.undo();
    expect(h.peek()).toBe(2);
    h.undo();
    expect(h.peek()).toBe(0);
    h.redo();
    expect(h.peek()).toBe(2);
    h.commit(9);
    expect(h.canRedo.value).toBe(false);
  });
});

describe('project files', () => {
  const meta = { id: 'a', name: 'a.png', kind: 'image' as const, width: 1, height: 1, duration: 0, hasAudio: false };
  it('round-trips the document and its files', async () => {
    const blob = packProject({ kind: 'photo', name: '測試', doc: { x: 1 }, assets: [{ meta, blob: new Blob(['hello'], { type: 'image/png' }) }, { meta: { ...meta, id: 'b' }, blob: new Blob(['!']) }] });
    const p = await unpackProject(blob);
    expect(p).toMatchObject({ kind: 'photo', name: '測試', doc: { x: 1 } });
    expect(await p.assets[0].blob.text()).toBe('hello');
    expect(p.assets[0].blob.type).toBe('image/png');
    expect(await p.assets[1].blob.text()).toBe('!');
  });
  it('rejects other and truncated files', async () => {
    await expect(unpackProject(new Blob(['nope, not this one']))).rejects.toThrow('not-a-project');
    const good = packProject({ kind: 'photo', name: 'x', doc: {}, assets: [{ meta, blob: new Blob(['hello']) }] });
    await expect(unpackProject(good.slice(0, good.size - 2))).rejects.toThrow('damaged-project');
  });
});
