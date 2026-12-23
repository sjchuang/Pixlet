import { describe, expect, it } from 'vitest';
import type { ImageLayer, PhotoDoc } from '../../src/photo/model';
import { cropDoc, duplicateLayer, flipDoc, imageLayer, lineBox, lineEnds, moveLayer, penLayer, resizeDoc, rotateDoc90, straightenDoc } from '../../src/photo/ops';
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
  it('flipping twice is the identity', () => {
    expect(pick(flipDoc(flipDoc(doc(), 'x'), 'x'))).toEqual(pick(doc()));
    expect(flipDoc(doc(), 'x').layers[0]).toMatchObject({ cx: 300, rot: -10, flipX: true });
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
  it('pen points are stored within the box', () => {
    const l = penLayer('p', [[10, 10], [30, 50], [20, 20]], '#fff', 3);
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
