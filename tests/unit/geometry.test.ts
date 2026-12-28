import { describe, expect, it } from 'vitest';
import { hitBox, inscribedRect, localLines, normDeg, resizeBox, resizeRect, rotatePoint, snapEdge, snapMove, snapRect, snapRectMove, snapResize } from '../../src/lib/geometry';

describe('resizeBox', () => {
  it('keeps the opposite corner still, also when rotated', () => {
    const b = { cx: 100, cy: 50, w: 80, h: 40, rot: 30 };
    const corner = (x: typeof b) => {
      const [dx, dy] = rotatePoint(-x.w / 2, -x.h / 2, x.rot);
      return [x.cx + dx, x.cy + dy];
    };
    const r = resizeBox(b, 'se', 25, 13, false);
    expect(corner(r)[0]).toBeCloseTo(corner(b)[0]);
    expect(corner(r)[1]).toBeCloseTo(corner(b)[1]);
    expect(r.w).not.toBeCloseTo(b.w);
  });
  it('keeps proportions and a minimum size', () => {
    const r = resizeBox({ cx: 0, cy: 0, w: 80, h: 40, rot: 0 }, 'nw', 500, 500, true, 4);
    expect(r.w / r.h).toBeCloseTo(2);
    expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(4);
  });
});

describe('resizeRect', () => {
  const bounds = { w: 200, h: 100 };
  it('stays in bounds', () => {
    expect(resizeRect({ x: 50, y: 20, w: 50, h: 50 }, 'se', 999, 999, bounds, null)).toEqual({ x: 50, y: 20, w: 150, h: 80 });
  });
  it.each(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const)('holds the ratio and bounds when dragging %s', (h) => {
    for (const d of [-300, -10, 10, 300]) {
      const r = resizeRect({ x: 60, y: 30, w: 60, h: 40 }, h, d, d, bounds, 1.5);
      expect(r.w / r.h).toBeCloseTo(1.5);
      expect(r.x).toBeGreaterThanOrEqual(-1e-6);
      expect(r.y).toBeGreaterThanOrEqual(-1e-6);
      expect(r.x + r.w).toBeLessThanOrEqual(200 + 1e-6);
      expect(r.y + r.h).toBeLessThanOrEqual(100 + 1e-6);
    }
  });
});

it('inscribedRect corners lie inside the rotated picture', () => {
  for (const deg of [0, 5, -12, 45]) {
    for (const aspect of [1.5, 1, 0.5]) {
      const r = inscribedRect(300, 200, deg, aspect);
      for (const sy of [-1, 1]) {
        const [x, y] = rotatePoint(r.w / 2, (r.h / 2) * sy, -deg);
        expect(Math.abs(x)).toBeLessThanOrEqual(150 + 1e-6);
        expect(Math.abs(y)).toBeLessThanOrEqual(100 + 1e-6);
      }
    }
  }
});

it('snaps to the centre and edges', () => {
  expect(snapMove({ cx: 98, cy: 23, w: 40, h: 40, rot: 0 }, { w: 200, h: 100 }, 5)).toMatchObject({ dx: 2, dy: -3, guideX: 100, guideY: 0 });
  expect(snapMove({ cx: 70, cy: 35, w: 40, h: 20, rot: 0 }, { w: 200, h: 100 }, 5)).toMatchObject({ dx: 0, dy: 0 });
});

it('hits rotated boxes and normalises angles', () => {
  expect(hitBox({ cx: 0, cy: 0, w: 100, h: 10, rot: 90 }, 0, 45)).toBe(true);
  expect(hitBox({ cx: 0, cy: 0, w: 100, h: 10, rot: 90 }, 45, 0)).toBe(false);
  expect(normDeg(270)).toBe(-90);
  expect(normDeg(-180)).toBe(180);
});

describe('snapEdge', () => {
  it('goes horizontal, vertical or diagonal, whichever is nearest', () => {
    expect(snapEdge([10, 20], [90, 27], null, 0).point).toEqual([90, 20]);
    expect(snapEdge([10, 20], [4, -80], null, 0).point).toEqual([10, -80]);
    expect(snapEdge([10, 20], [60, 80], null, 0).point).toEqual([65, 75]);
    expect(snapEdge([10, 20], [-40, 80], null, 0).point).toEqual([-45, 75]);
    expect(snapEdge([10, 20], [10, 20], null, 0).point).toEqual([10, 20]);
  });
  it('lines up with the first corner when near', () => {
    // The last corner of a rectangle that starts at (10, 10).
    expect(snapEdge([100, 60], [14, 63], [10, 10], 8)).toEqual({ point: [10, 60], aligned: true });
    expect(snapEdge([100, 60], [30, 63], [10, 10], 8)).toEqual({ point: [30, 60], aligned: false });
  });
});

describe('snapping while resizing and cropping', () => {
  const lines = { x: [0, 100, 200], y: [0, 50, 100] };
  const frame = { cx: 100, cy: 50, w: 200, h: 100, rot: 0 };
  const local = localLines(lines, frame);
  it('pulls the held edges onto lines and leaves the others', () => {
    const { rect, guides } = snapRect({ x: 20, y: 10, w: 77, h: 60 }, 'se', local, 5);
    expect(rect).toEqual({ x: 20, y: 10, w: 80, h: 60 });
    expect(guides).toEqual({ x: 100, y: null });
    expect(snapRect({ x: 20, y: 10, w: 70, h: 60 }, 'se', local, 5).rect.w).toBe(70);
  });
  it('keeps the ratio, and ignores lines that would push it out of bounds', () => {
    const { rect } = snapRect({ x: 20, y: 10, w: 78, h: 39 }, 'se', local, 5, { aspect: true });
    expect(rect.w / rect.h).toBeCloseTo(2);
    // Both sides are near a line; the nearer one, y = 50, wins.
    expect(rect.y + rect.h).toBeCloseTo(50);
    const low = { x: 20, y: 0, w: 178, h: 100 };
    expect(snapRect(low, 'e', local, 5, { aspect: true, bounds: frame }).rect).toEqual(low);
  });
  it('snaps a moving frame without leaving the bounds', () => {
    expect(snapRectMove({ x: 57, y: 30, w: 40, h: 30 }, local, 5, frame)).toEqual({ rect: { x: 60, y: 30, w: 40, h: 30 }, guides: { x: 100, y: null } });
  });
  it.each([0, 90, 180, -90])('resizes a box turned by %s° up to a line on the canvas', (rot) => {
    const start = { cx: 60, cy: 40, w: 30, h: 30, rot };
    // Whichever handle now faces right, dragged to x = 97.
    const handle = ({ 0: 'e', 90: 'n', 180: 'w', [-90]: 's' } as const)[rot as 0 | 90 | 180 | -90];
    const { box, guides } = snapResize(start, resizeBox(start, handle, 22, 0, false), handle, lines, 5, false);
    const [w] = rotatePoint(box.w, box.h, rot).map(Math.abs);
    expect(box.cx + w / 2).toBeCloseTo(100);
    expect(box.cx - w / 2).toBeCloseTo(45);
    expect(guides).toEqual({ x: 100, y: null });
  });
  it('leaves a box at an angle alone', () => {
    const start = { cx: 60, cy: 40, w: 30, h: 30, rot: 20 };
    const next = resizeBox(start, 'se', 20, 5, false);
    const { box } = snapResize(start, next, 'se', lines, 5, false);
    for (const k of ['cx', 'cy', 'w', 'h'] as const) expect(box[k]).toBeCloseTo(next[k]);
  });
});
