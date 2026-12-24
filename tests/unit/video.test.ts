import { describe, expect, it } from 'vitest';
import { type Clip, type VideoClip, type VideoProject, clipEnd } from '../../src/video/model';
import { gainAt } from '../../src/video/mixer';
import {
  clipFromAsset, closeGapBefore, closeGaps, detachAudio, findClip, frameSize, insertClip, moveClip, nearestGap, newProject, patchClip, projectDuration, removeClip, setSpeed, sourceTime, splitClip,
  textClip, trimClip, visibleAt,
} from '../../src/video/ops';
import { freeName } from '../../src/lib/util';
import { exportSizes, outputSize } from '../../src/video/exporter';

const video = (duration = 10) => clipFromAsset({ id: 'v', name: 'v.mp4', kind: 'video', duration }) as VideoClip;
const setup = (...lengths: number[]) => {
  let p = newProject();
  const ids = lengths.map((n) => {
    const c = video(n);
    p = insertClip(p, c, 'end');
    return c.id;
  });
  return { p, ids };
};
const clips = (p: VideoProject, kind = 'video') => p.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
const spans = (p: VideoProject) => clips(p).map((c) => [+c.start.toFixed(4), +clipEnd(c).toFixed(4)]);
const noOverlap = (p: VideoProject) => p.tracks.every((t) => t.clips.every((c, i) => !i || c.start >= clipEnd(t.clips[i - 1]) - 1e-6));

describe('placing clips', () => {
  it('appends in order', () => expect(spans(setup(4, 6).p)).toEqual([[0, 4], [4, 10]]));
  it('finds the nearest gap that fits', () => {
    const busy = [{ start: 2, duration: 2 }, { start: 6, duration: 4 }];
    expect(nearestGap(busy, 1, 2.2)).toBe(1);
    expect(nearestGap(busy, 2, 3)).toBe(4);
    expect(nearestGap(busy, 3, 5)).toBe(10);
    expect(nearestGap(busy, 1, 20)).toBe(20);
  });
  it('never overlaps while moving', () => {
    const { p, ids } = setup(4, 6, 2);
    for (let t = 0; t < 15; t += 0.7) for (const id of ids) expect(noOverlap(moveClip(p, id, t))).toBe(true);
  });
  it('refuses tracks of another kind', () => {
    const { p, ids } = setup(4);
    const audio = p.tracks.find((t) => t.kind === 'audio')!;
    expect(findClip(moveClip(p, ids[0], 3, audio.id), ids[0])!.track.kind).toBe('video');
  });
});

describe('editing clips', () => {
  it('splits without losing or repeating source', () => {
    const { p, ids } = setup(10);
    const fast = setSpeed(p, ids[0], 2);
    const r = splitClip(fast, ids[0], 2)!;
    const [a, b] = clips(r.project) as VideoClip[];
    expect([a.duration, b.start, b.duration, b.inPoint]).toEqual([2, 2, 3, 4]);
    expect(sourceTime(a, 2)).toBe(sourceTime(b, 2));
    expect(splitClip(p, ids[0], 0)).toBeNull();
    expect(splitClip(p, ids[0], 12)).toBeNull();
  });
  it('trims within neighbours and source', () => {
    const { p, ids } = setup(4, 6);
    const start = trimClip(p, ids[1], 'start', 1, 6);
    expect(spans(start)[1][0]).toBe(4);
    const cut = trimClip(p, ids[1], 'start', 6, 6);
    expect((findClip(cut, ids[1])!.clip as VideoClip).inPoint).toBe(2);
    expect(spans(trimClip(cut, ids[1], 'start', 0, 6))[1][0]).toBe(4);
    expect(spans(trimClip(p, ids[0], 'end', 9, 4))[0][1]).toBe(4);
    expect(spans(trimClip(p, ids[1], 'end', 99, 6))[1][1]).toBe(10);
    expect(findClip(trimClip(p, ids[1], 'end', 0, 6), ids[1])!.clip.duration).toBeCloseTo(0.1);
  });
  it('ripple delete closes the hole', () => {
    const { p, ids } = setup(4, 6, 2);
    expect(spans(removeClip(p, ids[1], true))).toEqual([[0, 4], [4, 6]]);
    expect(spans(removeClip(p, ids[1]))).toEqual([[0, 4], [10, 12]]);
    expect(spans(closeGaps(removeClip(p, ids[1]), p.tracks[1].id))).toEqual([[0, 4], [4, 6]]);
  });
  it('closes one gap and keeps the others', () => {
    const { p, ids } = setup(4, 6, 2);
    const q = moveClip(moveClip(p, ids[2], 20), ids[1], 7);
    expect(spans(q)).toEqual([[0, 4], [7, 13], [20, 22]]);
    expect(spans(closeGapBefore(q, ids[1]))).toEqual([[0, 4], [4, 10], [17, 19]]);
    expect(spans(closeGapBefore(q, ids[2]))).toEqual([[0, 4], [7, 13], [13, 15]]);
    expect(spans(closeGapBefore(moveClip(p, ids[0], 30), ids[1]))).toEqual([[0, 6], [6, 8], [26, 30]]);
  });
  it('speed changes ripple through touching clips but leave gaps alone', () => {
    const { p, ids } = setup(4, 6, 2);
    expect(spans(setSpeed(p, ids[0], 2))).toEqual([[0, 2], [2, 8], [8, 10]]);
    expect(spans(setSpeed(p, ids[0], 0.5))).toEqual([[0, 8], [8, 14], [14, 16]]);
    const gap = moveClip(p, ids[2], 20);
    expect(spans(setSpeed(gap, ids[0], 0.5))).toEqual([[0, 8], [8, 14], [20, 22]]);
    expect(noOverlap(setSpeed(gap, ids[0], 0.1))).toBe(true);
  });
  it('detached audio stays in sync even when the spot is taken', () => {
    const { p, ids } = setup(4, 6);
    const music = { ...clipFromAsset({ id: 'm', name: 'm.mp3', kind: 'audio', duration: 30 }) } as Clip;
    const r = detachAudio(insertClip(p, music, 0), ids[1]);
    const sound = clips(r, 'audio').find((c) => c.id !== music.id)!;
    expect([sound.start, sound.duration]).toEqual([4, 6]);
    expect((findClip(r, ids[1])!.clip as VideoClip).volume).toBe(0);
    expect(r.tracks.filter((t) => t.kind === 'audio')).toHaveLength(2);
  });
});

describe('what is on screen', () => {
  it('transitions straddle a cut and use both clips', () => {
    const { p, ids } = setup(4, 6);
    const q = patchClip(p, ids[1], { transIn: { type: 'fade', duration: 1 } });
    expect(visibleAt(q, 3.4).map((v) => [v.clip.id, v.trans])).toEqual([[ids[0], undefined]]);
    const mid = visibleAt(q, 4);
    expect(mid.map((v) => [v.clip.id, v.trans?.role, v.trans?.p])).toEqual([[ids[0], 'out', 0.5], [ids[1], 'in', 0.5]]);
    expect(visibleAt(q, 4.6).map((v) => [v.clip.id, v.trans])).toEqual([[ids[1], undefined]]);
  });
  it('every moment shows each track exactly once outside transitions', () => {
    const { p, ids } = setup(3, 3, 3);
    let q = patchClip(p, ids[1], { transIn: { type: 'wipe', duration: 9 } });
    q = patchClip(q, ids[2], { transIn: { type: 'wipe', duration: 9 } });
    for (let t = 0; t < 9; t += 0.05) expect([1, 2]).toContain(visibleAt(q, t).length);
  });
  it('a lone clip fades in and out', () => {
    const { p, ids } = setup(4);
    const q = patchClip(p, ids[0], { transIn: { type: 'fade', duration: 1 }, transOut: { type: 'fade', duration: 1 } });
    expect(visibleAt(q, 0.25)[0].trans).toMatchObject({ role: 'in', p: 0.25 });
    expect(visibleAt(q, 3.75)[0].trans).toMatchObject({ role: 'out', p: 0.75 });
  });
  it('text sits above video, and the project is as long as its last clip', () => {
    const { p } = setup(4);
    const q = insertClip(p, textClip('hi', 0), 3);
    expect(visibleAt(q, 3.5).map((v) => v.clip.type)).toEqual(['video', 'text']);
    expect(projectDuration(q)).toBe(6);
  });
});

it('numbers names that are taken', () => {
  expect(freeName('New Project', ['a'])).toBe('New Project');
  expect(freeName('New Project', ['New Project', 'New Project (2)'])).toBe('New Project (1)');
  expect(freeName('New Project', ['New Project', 'New Project (1)'])).toBe('New Project (2)');
});

it('fades shape the volume', () => {
  const c = { ...video(10), volume: 0.5, fadeIn: 2, fadeOut: 4 };
  expect([0, 1, 5, 8, 10].map((t) => gainAt(c, t))).toEqual([0, 0.25, 0.5, 0.25, 0]);
});

it('output sizes are even', () => {
  expect(outputSize({ width: 2520, height: 1080 }, 480)).toEqual({ width: 1120, height: 480 });
  expect(outputSize({ width: 1080, height: 1920 }, 720)).toEqual({ width: 720, height: 1280 });
  expect(outputSize({ width: 1000, height: 600 }, 600)).toEqual({ width: 1000, height: 600 });
  expect(exportSizes({ width: 1000, height: 600 }, [360, 720])).toEqual([360, 600, 720]);
  expect(exportSizes({ width: 4096, height: 400 }, [360, 720])).toEqual([360, 400]);
  expect(frameSize(7680, 4320)).toEqual({ width: 4096, height: 2304 });
  expect(frameSize(1001, 3)).toEqual({ width: 1002, height: 64 });
});
