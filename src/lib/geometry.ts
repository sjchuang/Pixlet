/** A rotated rectangle: centre, size, and clockwise rotation in degrees. */
export interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const rad = (deg: number) => (deg * Math.PI) / 180;
export const normDeg = (d: number) => {
  const r = (((d + 180) % 360) + 360) % 360 - 180;
  return r === -180 ? 180 : r;
};

export function rotatePoint(x: number, y: number, deg: number): [number, number] {
  // Quarter turns must be exact, or edges drift off the pixel grid.
  const quarter = deg % 90 === 0;
  const c = quarter ? Math.round(Math.cos(rad(deg))) : Math.cos(rad(deg));
  const s = quarter ? Math.round(Math.sin(rad(deg))) : Math.sin(rad(deg));
  return [x * c - y * s, x * s + y * c];
}

export function hitBox(b: Box, x: number, y: number, pad = 0): boolean {
  const [lx, ly] = rotatePoint(x - b.cx, y - b.cy, -b.rot);
  return Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad;
}

/** Drags one handle of a rotated box by (dx, dy) while the opposite side stays put. */
export function resizeBox(b: Box, handle: Handle, dx: number, dy: number, keepAspect: boolean, min = 4): Box {
  const [lx, ly] = rotatePoint(dx, dy, -b.rot);
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  let w = Math.max(min, b.w + lx * sx);
  let h = Math.max(min, b.h + ly * sy);
  if (keepAspect && sx && sy) {
    // Project the drag on the diagonal so the corner follows the pointer smoothly.
    const k = Math.max(min / b.w, min / b.h, ((b.w + lx * sx) * b.w + (b.h + ly * sy) * b.h) / (b.w * b.w + b.h * b.h));
    w = b.w * k;
    h = b.h * k;
  }
  const [ox, oy] = rotatePoint(((w - b.w) / 2) * sx, ((h - b.h) / 2) * sy, b.rot);
  return { cx: b.cx + ox, cy: b.cy + oy, w, h, rot: b.rot };
}

const SNAP_DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1]] as const;
const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;

/**
 * Snaps the edge from `from` to `to` to the nearest horizontal, vertical or 45° diagonal.
 * Within `tolerance` of a spot where the edge back to `first` would be one of those too, it goes there and sets `aligned`.
 */
export function snapEdge(from: [number, number], to: [number, number], first: [number, number] | null, tolerance: number): { point: [number, number]; aligned: boolean } {
  const vx = to[0] - from[0];
  const vy = to[1] - from[1];
  const [dx, dy] = SNAP_DIRECTIONS[(Math.round(Math.atan2(vy, vx) / (Math.PI / 4)) + 4) % 4];
  const along = (vx * dx + vy * dy) / (dx * dx + dy * dy);
  let best = along;
  let distance = tolerance / Math.hypot(dx, dy);
  let aligned = false;
  if (first) {
    for (const [ex, ey] of SNAP_DIRECTIONS) {
      const parallel = cross(dx, dy, ex, ey);
      if (!parallel) continue;
      const k = cross(first[0] - from[0], first[1] - from[1], ex, ey) / parallel;
      // At zero length there is no edge.
      if (Math.abs(k) < 1e-6 || Math.abs(k - along) > distance) continue;
      best = k;
      distance = Math.abs(k - along);
      aligned = true;
    }
  }
  return { point: [from[0] + dx * best, from[1] + dy * best], aligned };
}

/** Snaps a moving box to the frame's edges and centre. Returns the shift and the guides it hit. */
export function snapMove(b: Box, frame: { w: number; h: number }, tolerance: number) {
  const upright = Math.abs(normDeg(b.rot * 2)) < 0.01 || Math.abs(Math.abs(normDeg(b.rot * 2)) - 180) < 0.01;
  const swapped = Math.abs(Math.sin(rad(b.rot))) > 0.5;
  const w = swapped ? b.h : b.w;
  const h = swapped ? b.w : b.h;
  const axis = (c: number, size: number, len: number) => {
    const candidates: [number, number][] = [[len / 2 - c, len / 2]];
    if (upright) candidates.push([-(c - size / 2), 0], [len - (c + size / 2), len]);
    candidates.sort((p, q) => Math.abs(p[0]) - Math.abs(q[0]));
    return Math.abs(candidates[0][0]) <= tolerance ? candidates[0] : null;
  };
  const sx = axis(b.cx, w, frame.w);
  const sy = axis(b.cy, h, frame.h);
  return { dx: sx?.[0] ?? 0, dy: sy?.[0] ?? 0, guideX: sx?.[1] ?? null, guideY: sy?.[1] ?? null };
}

/** The largest centred rectangle of ratio w:h that stays inside a w × h image rotated by `deg`. */
export function inscribedRect(w: number, h: number, deg: number, aspect = w / h): { w: number; h: number } {
  const a = Math.abs(rad(deg));
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  // Corners (±rw/2, ±rh/2) rotated back into image space must stay within the image.
  const rh = Math.min(w / (aspect * c + s), h / (aspect * s + c));
  return { w: rh * aspect, h: rh };
}

/** Moves or resizes an axis-aligned rectangle inside bounds, optionally at a fixed aspect ratio. */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, bounds: { w: number; h: number }, aspect: number | null, min = 8): Rect {
  let x0 = r.x;
  let y0 = r.y;
  let x1 = r.x + r.w;
  let y1 = r.y + r.h;
  if (handle.includes('w')) x0 = Math.min(Math.max(0, x0 + dx), x1 - min);
  if (handle.includes('e')) x1 = Math.max(Math.min(bounds.w, x1 + dx), x0 + min);
  if (handle.includes('n')) y0 = Math.min(Math.max(0, y0 + dy), y1 - min);
  if (handle.includes('s')) y1 = Math.max(Math.min(bounds.h, y1 + dy), y0 + min);
  if (aspect) {
    const horizontal = handle === 'e' || handle === 'w';
    const vertical = handle === 'n' || handle === 's';
    let w = x1 - x0;
    let h = y1 - y0;
    if (vertical) w = h * aspect;
    else if (horizontal) h = w / aspect;
    else if (w / h > aspect) w = h * aspect;
    else h = w / aspect;
    // The side opposite the handle is the anchor; a one-axis drag grows around the other axis' centre.
    const maxW = vertical ? 2 * Math.min(r.x + r.w / 2, bounds.w - r.x - r.w / 2) : handle.includes('w') ? r.x + r.w : bounds.w - r.x;
    const maxH = horizontal ? 2 * Math.min(r.y + r.h / 2, bounds.h - r.y - r.h / 2) : handle.includes('n') ? r.y + r.h : bounds.h - r.y;
    const k = Math.min(1, maxW / w, maxH / h);
    w *= k;
    h *= k;
    const x = vertical ? r.x + r.w / 2 - w / 2 : handle.includes('w') ? r.x + r.w - w : r.x;
    const y = horizontal ? r.y + r.h / 2 - h / 2 : handle.includes('n') ? r.y + r.h - h : r.y;
    return { x, y, w, h };
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function fitAspect(w: number, h: number, aspect: number | null): Rect {
  if (!aspect) return { x: 0, y: 0, w, h };
  const rw = Math.min(w, h * aspect);
  const rh = rw / aspect;
  return { x: (w - rw) / 2, y: (h - rh) / 2, w: rw, h: rh };
}
