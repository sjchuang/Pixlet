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

/** Upright lines in the document that things line up with, by position. */
export interface SnapLines { x: number[]; y: number[] }
/** A line as seen from a box: where it lies along one of the box's own axes, and which document line it is. */
export interface LocalLine { at: number; guide?: { axis: 'x' | 'y'; at: number } }
export interface LocalLines { x: LocalLine[]; y: LocalLine[] }
export interface Guides { x: number | null; y: number | null }
export const NO_GUIDES: Guides = { x: null, y: null };

/** Document lines measured from a box's top left corner along its sides. A box at an angle runs along none of them. */
export function localLines(lines: SnapLines, b: Box): LocalLines {
  const out: LocalLines = { x: [], y: [] };
  const turn = Math.round(b.rot / 90) * 90;
  if (Math.abs(b.rot - turn) > 0.01) return out;
  for (const axis of ['x', 'y'] as const) {
    const [ux, uy] = axis === 'x' ? rotatePoint(1, 0, -turn) : rotatePoint(0, 1, -turn);
    for (const at of lines[axis]) {
      const d = at - (axis === 'x' ? b.cx : b.cy);
      if (ux) out.x.push({ at: d * ux + b.w / 2, guide: { axis, at } });
      else out.y.push({ at: d * uy + b.h / 2, guide: { axis, at } });
    }
  }
  return out;
}

function nearest(lines: LocalLine[], at: number, tolerance: number) {
  let best: LocalLine | null = null;
  for (const l of lines) if (Math.abs(l.at - at) <= (best ? Math.abs(best.at - at) - 1e-6 : tolerance)) best = l;
  return best;
}
/** The document lines that the given edges now lie on. */
function guidesAt(lines: LocalLines, xs: number[], ys: number[]): Guides {
  const guides = { ...NO_GUIDES };
  const mark = (list: LocalLine[], edges: number[]) => {
    for (const l of list) if (l.guide && edges.some((e) => Math.abs(e - l.at) < 1e-6)) guides[l.guide.axis] = l.guide.at;
  };
  mark(lines.x, xs);
  mark(lines.y, ys);
  return guides;
}

/** Pulls the edges held by `handle` onto lines within `tolerance`. With `aspect` set, the rectangle keeps the ratio it has. */
export function snapRect(r: Rect, handle: Handle, lines: LocalLines, tolerance: number, { aspect = false, bounds, min = 8 }: { aspect?: boolean; bounds?: { w: number; h: number }; min?: number } = {}): { rect: Rect; guides: Guides } {
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  // The point that stays put while the rest follows the handle, as in `resizeRect`.
  const ax = r.x + (r.w * (1 - sx)) / 2;
  const ay = r.y + (r.h * (1 - sy)) / 2;
  const fits = (q: Rect) => q.w >= min - 1e-6 && q.h >= min - 1e-6
    && (!bounds || (q.x >= -1e-6 && q.y >= -1e-6 && q.x + q.w <= bounds.w + 1e-6 && q.y + q.h <= bounds.h + 1e-6));
  const sized = (w: number, h: number): Rect => ({ x: ax - (w * (1 - sx)) / 2, y: ay - (h * (1 - sy)) / 2, w, h });
  const ex = ax + r.w * sx;
  const ey = ay + r.h * sy;
  const lx = sx ? nearest(lines.x, ex, tolerance) : null;
  const ly = sy ? nearest(lines.y, ey, tolerance) : null;
  const wide = lx && (lx.at - ax) * sx;
  const high = ly && (ly.at - ay) * sy;
  let rect = r;
  if (aspect) {
    const options = [
      ...(wide !== null ? [{ k: wide / r.w, off: Math.abs(lx!.at - ex) }] : []),
      ...(high !== null ? [{ k: high / r.h, off: Math.abs(ly!.at - ey) }] : []),
    ].sort((a, b) => a.off - b.off);
    rect = options.map(({ k }) => sized(r.w * k, r.h * k)).find(fits) ?? r;
  } else {
    if (wide !== null && fits(sized(wide, r.h))) rect = sized(wide, r.h);
    if (high !== null && fits(sized(rect.w, high))) rect = sized(rect.w, high);
  }
  return { rect, guides: guidesAt(lines, sx ? [ax + rect.w * sx] : [], sy ? [ay + rect.h * sy] : []) };
}

/** Pulls a rectangle being moved inside bounds onto lines within `tolerance`, by whichever of its edges is nearest. */
export function snapRectMove(r: Rect, lines: LocalLines, tolerance: number, bounds: { w: number; h: number }): { rect: Rect; guides: Guides } {
  const shift = (list: LocalLine[], from: number, size: number, limit: number) => {
    const offs = [from, from + size].flatMap((e) => list.map((l) => l.at - e)).filter((o) => Math.abs(o) <= tolerance && from + o >= -1e-6 && from + o + size <= limit + 1e-6);
    return offs.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? 0;
  };
  const rect = { ...r, x: r.x + shift(lines.x, r.x, r.w, bounds.w), y: r.y + shift(lines.y, r.y, r.h, bounds.h) };
  return { rect, guides: guidesAt(lines, [rect.x, rect.x + rect.w], [rect.y, rect.y + rect.h]) };
}

/** `snapRect` for a box on the canvas that has just been resized from `start`. */
export function snapResize(start: Box, next: Box, handle: Handle, lines: SnapLines, tolerance: number, keepAspect: boolean, min = 4): { box: Box; guides: Guides } {
  // Measured from the corner of the starting box, whose far side has not moved.
  const r = { x: handle.includes('w') ? start.w - next.w : 0, y: handle.includes('n') ? start.h - next.h : 0, w: next.w, h: next.h };
  const { rect, guides } = snapRect(r, handle, localLines(lines, start), tolerance, { aspect: keepAspect, min });
  return { box: placeRect(rect, start), guides };
}

/** A rectangle measured from a box's top left corner along its sides, as a box in the document. */
export function placeRect(r: Rect, within: Box): Box {
  const [ox, oy] = rotatePoint(r.x + r.w / 2 - within.w / 2, r.y + r.h / 2 - within.h / 2, within.rot);
  return { cx: within.cx + ox, cy: within.cy + oy, w: r.w, h: r.h, rot: within.rot };
}

/** The upright rectangle around a box. */
export function boundsOf(b: Box): Rect {
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => rotatePoint((x * b.w) / 2, (y * b.h) / 2, b.rot));
  const w = Math.max(...corners.map((c) => c[0])) * 2;
  const h = Math.max(...corners.map((c) => c[1])) * 2;
  return { x: b.cx - w / 2, y: b.cy - h / 2, w, h };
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
