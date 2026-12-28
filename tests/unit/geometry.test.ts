import { describe, expect, it } from 'vitest';
import { hitBox, inscribedRect, normDeg, resizeBox, resizeRect, rotatePoint, snapEdge, snapMove } from '../../src/lib/geometry';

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
