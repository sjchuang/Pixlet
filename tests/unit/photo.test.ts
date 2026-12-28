import { describe, expect, it } from 'vitest';
import type { ImageLayer, PhotoDoc } from '../../src/photo/model';
import { cropDoc, cropPicture, snapLines, uncropped, applyFlip, duplicateLayer, flipAll, flipLayer, imageLayer, lineBox, lineEnds, moveCorner, moveLayer, pointsLayer, polygonCorners, resizeDoc, rotateDoc90, shownLayers, storedBox, straightenDoc } from '../../src/photo/ops';
import { rotatePoint } from '../../src/lib/geometry';
import { stitchDoc, stitchLayout } from '../../src/photo/stitch';
import type { Asset } from '../../src/engine/assets';

const asset = (id: string, width: number, height: number) => ({ id, name: id, width, height }) as Asset;
const doc = (): PhotoDoc => {
  const l = { ...imageLayer(asset('a', 400, 200)), cx: 100, cy: 60, w: 80, h: 40, rot: 10 };
  return { width: 400, height: 200, background: null, layers: [l, { ...l, id: 'b', cx: 300 }, { ...l, id: 'c' }] };
};
const pick = (d: PhotoDoc) => d.layers.map(({ cx, cy, rot, flipX, flipY }) => ({ cx: +cx.toFixed(6), cy: +cy.toFixed(6), rot: +rot.toFixed(6), flipX, flipY }));

describe('whole-picture edits', () => {
  it('four quarter turns are the identity', () => {
    let d = doc();
    for (let i = 0; i < 4; i++) d = rotateDoc90(d, 1);
    expect(pick(d)).toEqual(pick(doc()));
    expect(rotateDoc90(doc(), 1)).toMatchObject({ width: 200, height: 400 });
  });
  it('a turn moves the top-left corner to the top-right', () => {
    const d = doc();
    d.layers = [{ ...d.layers[0], cx: 0, cy: 0 }];
    expect(rotateDoc90(d, 1).layers[0]).toMatchObject({ cx: 200, cy: 0 });
    expect(rotateDoc90(d, -1).layers[0]).toMatchObject({ cy: 400 });
  });
  it('straightening back and forth is the identity', () => {
    expect(pick(straightenDoc(straightenDoc(doc(), 17), -17))).toEqual(pick(doc()));
  });
  it('crops to whole pixels and shifts layers', () => {
    const d = cropDoc(doc(), { x: 10.4, y: 20, w: 100.2, h: 50 });
    expect(d).toMatchObject({ width: 100, height: 50 });
    expect(d.layers[0]).toMatchObject({ cx: 90, cy: 40 });
  });
  it('resizes everything together', () => {
    expect(resizeDoc(doc(), 800, 400).layers[0]).toMatchObject({ cx: 200, cy: 120, w: 160, h: 80 });
  });
});

describe('flip layers', () => {
  const shown = (d: PhotoDoc) => pick({ ...d, layers: shownLayers(d) });
  it('flips what is beneath and leaves the layers themselves alone', () => {
    const d = flipAll(doc(), 'x');
    expect(d.layers).toHaveLength(4);
    expect(pick(d).slice(0, 3)).toEqual(pick(doc()));
    expect(shown(d)[0]).toEqual({ cx: 300, cy: 60, rot: -10, flipX: true, flipY: false });
    expect(shown(moveLayer(d, d.layers[3].id, 1)).slice(1)).toEqual(pick(doc()).slice(1));
    expect(shown({ ...d, layers: d.layers.map((l) => (l.type === 'flip' ? { ...l, visible: false } : l)) })).toEqual(pick(doc()));
  });
  it('the same flip again takes it back, the other one joins it', () => {
    expect(flipAll(flipAll(doc(), 'x'), 'x').layers).toHaveLength(3);
    const both = flipAll(flipAll(doc(), 'x'), 'y');
    expect(both.layers).toHaveLength(4);
    expect(both.layers[3]).toMatchObject({ flipX: true, flipY: true, name: 'Flip both ways' });
  });
  it('whole-picture edits act on the flipped picture', () => {
    const flipped = flipAll(doc(), 'x');
    const baked = applyFlip(flipped, flipped.layers[3].id);
    expect(baked.layers).toHaveLength(3);
    for (const f of [(d: PhotoDoc) => rotateDoc90(d, 1), (d: PhotoDoc) => straightenDoc(d, 23), (d: PhotoDoc) => cropDoc(d, { x: 30, y: 10, w: 90, h: 70 }), (d: PhotoDoc) => resizeDoc(d, 800, 400)])
      expect(shown(f(flipped))).toEqual(shown(f(baked)));
  });
  it('stacked and tilted flips can be undone and applied', () => {
    const d = straightenDoc(flipAll(doc(), 'x'), 30);
    d.layers.push({ ...flipLayer(d, 'y'), id: 'top', cy: 80 });
    const at = shownLayers(d)[0];
    const { cx, cy, rot } = storedBox(d, at.id, at);
    expect([cx, cy, rot].map((n) => +n.toFixed(6))).toEqual([d.layers[0].cx, d.layers[0].cy, d.layers[0].rot].map((n) => +n.toFixed(6)));
    expect(shown(applyFlip(d, 'top'))).toEqual(shown(d));
  });
});

describe('layers', () => {
  it('reorders and ignores impossible moves', () => {
    const d = doc();
    expect(moveLayer(d, 'c', 0).layers.map((l) => l.id)[0]).toBe('c');
    expect(moveLayer(d, 'c', 9)).toBe(d);
  });
  it('duplicates above the original with a new id', () => {
    const r = duplicateLayer(doc(), 'b');
    expect(r.doc.layers[2].id).toBe(r.id);
    expect(new Set(r.doc.layers.map((l) => l.id)).size).toBe(4);
  });
  it('lines round-trip through their box', () => {
    const [a, b] = lineEnds(lineBox(10, 20, -30, 70, 4));
    expect([...a, ...b].map((n) => Math.round(n))).toEqual([10, 20, -30, 70]);
  });
  it('moves one polygon corner and leaves the rest, also when rotated and flipped', () => {
    const square = pointsLayer('polygon', 'p', [[10, 10], [50, 10], [50, 50], [10, 50]], { stroke: '#fff', strokeWidth: 3, fill: null });
    const l = { ...square, rot: 30, flipX: true };
    const before = polygonCorners(l);
    polygonCorners(moveCorner(l, 2, [90, -20])).forEach(([x, y], i) => {
      const [ex, ey] = i === 2 ? [90, -20] : before[i];
      expect(x).toBeCloseTo(ex);
      expect(y).toBeCloseTo(ey);
    });
  });
  it('pen points are stored within the box', () => {
    const l = pointsLayer('pen', 'p', [[10, 10], [30, 50], [20, 20]], { stroke: '#fff', strokeWidth: 3, fill: null });
    expect(l).toMatchObject({ cx: 20, cy: 30, w: 20, h: 40 });
    expect(l.points).toEqual([[0, 0], [1, 1], [0.5, 0.25]]);
  });
});

describe('stitching', () => {
  const o = { layout: 'grid' as const, columns: 2, cellAspect: 1, size: 100, gap: 10, margin: 5, radius: 0, background: '#fff' };
  const pics = [asset('a', 400, 200), asset('b', 100, 300), asset('c', 50, 50)];
  it('lays out a grid', () => {
    const r = stitchLayout(pics, o);
    expect(r).toMatchObject({ width: 220, height: 220 });
    expect(r.cells[2]).toEqual({ x: 5, y: 115, w: 100, h: 100 });
  });
  it('keeps proportions in rows and columns', () => {
    expect(stitchLayout(pics, { ...o, layout: 'vertical' })).toMatchObject({ width: 110, height: 50 + 300 + 100 + 20 + 10 });
    expect(stitchLayout(pics, { ...o, layout: 'horizontal' }).cells[0]).toMatchObject({ w: 200, h: 100 });
  });
  it('crops each picture to its cell without stretching', () => {
    for (const l of stitchDoc(pics, o).layers as ImageLayer[]) expect(l.src.w / l.src.h).toBeCloseTo(l.w / l.h);
  });
  it('caps huge results', () => {
    const r = stitchLayout(Array(40).fill(asset('x', 1000, 1000)), { ...o, layout: 'vertical', size: 4000 });
    expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(16384);
  });
});

describe('cropping one picture', () => {
  const size = { width: 400, height: 200 };
  /** Where a source pixel appears on the canvas. */
  const where = (l: ImageLayer, x: number, y: number) => {
    const u = ((x - l.src.x) / l.src.w - 0.5) * l.w * (l.flipX ? -1 : 1);
    const v = ((y - l.src.y) / l.src.h - 0.5) * l.h * (l.flipY ? -1 : 1);
    const [dx, dy] = rotatePoint(u, v, l.rot);
    return [l.cx + dx, l.cy + dy];
  };
  it.each([[0, false, false], [90, false, true], [25, true, false]])('keeps the picture where it is (turned %s°, flipped %s %s)', (rot, flipX, flipY) => {
    const l: ImageLayer = { ...imageLayer(asset('a', 400, 200)), src: { x: 40, y: 20, w: 200, h: 100 }, cx: 90, cy: 70, w: 100, h: 60, rot, flipX, flipY };
    const { rect } = uncropped(l, size);
    const next = { ...l, ...cropPicture(l, size, { x: rect.x + 10, y: rect.y - 5, w: 50, h: 40 }) };
    expect([next.w, next.h]).toEqual([expect.closeTo(50), expect.closeTo(40)]);
    for (const p of [[100, 60], [0, 0]]) where(next, p[0], p[1]).forEach((v, i) => expect(v).toBeCloseTo(where(l, p[0], p[1])[i]));
    // Back to the first frame gives the first layer.
    const back = cropPicture(next, size, rect);
    expect(back.cx).toBeCloseTo(l.cx);
    expect(back.src.x).toBeCloseTo(l.src.x);
    expect(back.src.h).toBeCloseTo(l.src.h);
  });
  it('cuts between pixels when the picture is at its own size', () => {
    const l = imageLayer(asset('a', 400, 200));
    expect(cropPicture(l, size, { x: 10.3, y: 0, w: 100, h: 200 })).toMatchObject({ src: { x: 10, y: 0, w: 100, h: 200 }, cx: 60, cy: 100, w: 100, h: 200 });
  });
  it('lines up with the canvas and with other upright, visible layers', () => {
    const d = doc();
    d.layers = [{ ...d.layers[0], rot: 90 }, d.layers[1], { ...d.layers[2], rot: 0, visible: false }];
    expect(snapLines(d)).toEqual({ x: [0, 200, 400, 80, 120], y: [0, 100, 200, 20, 100] });
    expect(snapLines(d, 'c')).toEqual(snapLines(d));
    expect(snapLines(d, d.layers[0].id).x).toEqual([0, 200, 400]);
  });
});
