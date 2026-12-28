import { type Asset } from '../engine/assets';
import { NEUTRAL } from '../engine/color';
import { DEFAULT_TEXT, type TextStyle, layoutText } from '../engine/text';
import { type Box, type Rect, type SnapLines, boundsOf, normDeg, placeRect, rotatePoint } from '../lib/geometry';
import { t } from '../lib/i18n';
import { uid } from '../lib/util';
import type { DrawnLayer, EffectLayer, FlipLayer, ImageLayer, Layer, PhotoDoc, ShapeKind, ShapeLayer, TextLayer } from './model';

const base = (name: string) => ({
  id: uid(), name, visible: true, locked: false, opacity: 1, blend: 'source-over' as const, flipX: false, flipY: false, rot: 0,
});

export function imageLayer(asset: Pick<Asset, 'id' | 'name' | 'width' | 'height'>, frame?: { width: number; height: number }): ImageLayer {
  const { width: w, height: h } = asset;
  const k = frame ? Math.min(1, frame.width / w, frame.height / h) : 1;
  return {
    ...base(asset.name), type: 'image', assetId: asset.id, src: { x: 0, y: 0, w, h }, adjust: NEUTRAL, radius: 0,
    cx: (frame?.width ?? w) / 2, cy: (frame?.height ?? h) / 2, w: w * k, h: h * k,
  };
}

export const docFromAsset = (asset: Asset): PhotoDoc => ({
  width: asset.width, height: asset.height, background: null, layers: [imageLayer(asset)],
});

/** Text boxes always hug their content, so any style change re-measures them. */
export function withTextStyle(l: TextLayer, patch: Partial<TextStyle>): TextLayer {
  const style = { ...l.style, ...patch };
  const { w, h } = layoutText(style);
  // Keep the aligned edge still while the box grows.
  const shift = style.align === 'left' ? (w - l.w) / 2 : style.align === 'right' ? (l.w - w) / 2 : 0;
  const [ox, oy] = rotatePoint(l.w ? shift : 0, 0, l.rot);
  return { ...l, style, w, h, cx: l.cx + ox, cy: l.cy + oy };
}

export function textLayer(doc: PhotoDoc, text: string, at: { x: number; y: number }, style: Partial<TextStyle> = {}): TextLayer {
  const size = Math.round(Math.max(12, Math.min(doc.width, doc.height) * 0.08));
  const l: TextLayer = { ...base(text), type: 'text', cx: at.x, cy: at.y, w: 0, h: 0, style: { ...DEFAULT_TEXT, size, text } };
  return withTextStyle(l, style);
}

export function shapeLayer(kind: ShapeKind, name: string, r: Rect, look: { stroke: string | null; strokeWidth: number; fill: string | null }): ShapeLayer {
  return { ...base(name), type: 'shape', shape: kind, radius: 0, ...look, cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h };
}

export function lineBox(x1: number, y1: number, x2: number, y2: number, strokeWidth: number) {
  return {
    cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, w: Math.hypot(x2 - x1, y2 - y1), h: strokeWidth,
    rot: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI,
  };
}
export function lineEnds(l: Pick<Layer, 'cx' | 'cy' | 'w' | 'rot'>): [[number, number], [number, number]] {
  const [dx, dy] = rotatePoint(l.w / 2, 0, l.rot);
  return [[l.cx - dx, l.cy - dy], [l.cx + dx, l.cy + dy]];
}
export const isLine = (l: Layer): l is ShapeLayer => l.type === 'shape' && (l.shape === 'line' || l.shape === 'arrow');

/** Shapes with an inside, which can be filled and need no outline. */
export const hasInside = (shape: string) => shape === 'rect' || shape === 'ellipse' || shape === 'polygon';

/** A shape through points given in document coordinates. */
export function pointsLayer(kind: 'pen' | 'polygon', name: string, pts: [number, number][], look: { stroke: string | null; strokeWidth: number; fill: string | null }): ShapeLayer {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const w = Math.max(1, Math.max(...xs) - x);
  const h = Math.max(1, Math.max(...ys) - y);
  return {
    ...shapeLayer(kind, name, { x, y, w, h }, look),
    points: pts.map(([px, py]) => [(px - x) / w, (py - y) / h]),
  };
}

/** A polygon's corners in document coordinates. */
export const polygonCorners = (l: ShapeLayer): [number, number][] => (l.points ?? []).map(([px, py]) => {
  const [x, y] = rotatePoint((px - 0.5) * l.w * (l.flipX ? -1 : 1), (py - 0.5) * l.h * (l.flipY ? -1 : 1), l.rot);
  return [l.cx + x, l.cy + y];
});
/** Puts one corner somewhere else in the document. The others stay where they are while the box is refitted around them all. */
export function moveCorner(l: ShapeLayer, index: number, to: [number, number]): ShapeLayer {
  const [fx, fy] = [l.flipX ? -1 : 1, l.flipY ? -1 : 1];
  const local = polygonCorners(l).map((p, i): [number, number] => {
    const [x, y] = i === index ? to : p;
    const [lx, ly] = rotatePoint(x - l.cx, y - l.cy, -l.rot);
    return [lx * fx, ly * fy];
  });
  const { cx, cy, w, h, points } = pointsLayer('polygon', l.name, local, l);
  const [ox, oy] = rotatePoint(cx * fx, cy * fy, l.rot);
  return { ...l, cx: l.cx + ox, cy: l.cy + oy, w, h, points };
}

export function effectLayer(effect: EffectLayer['effect'], name: string, r: Rect, ellipse: boolean, strength: number): EffectLayer {
  return { ...base(name), type: 'effect', effect, ellipse, strength, cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h };
}

/* ---- layer list ---- */

export const addLayer = (d: PhotoDoc, l: Layer): PhotoDoc => ({ ...d, layers: [...d.layers, l] });
export const removeLayer = (d: PhotoDoc, id: string): PhotoDoc => ({ ...d, layers: d.layers.filter((l) => l.id !== id) });
export const patchLayer = (d: PhotoDoc, id: string, patch: Partial<Layer>): PhotoDoc => ({
  ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)),
});
export function moveLayer(d: PhotoDoc, id: string, to: number): PhotoDoc {
  const from = d.layers.findIndex((l) => l.id === id);
  if (from < 0 || from === to || to < 0 || to >= d.layers.length) return d;
  const layers = [...d.layers];
  layers.splice(to, 0, ...layers.splice(from, 1));
  return { ...d, layers };
}
export function duplicateLayer(d: PhotoDoc, id: string): { doc: PhotoDoc; id: string } {
  const i = d.layers.findIndex((l) => l.id === id);
  if (i < 0) return { doc: d, id };
  // A flip's position is its mirror line, so its copy stays put.
  const off = d.layers[i].type === 'flip' ? 0 : Math.min(d.width, d.height) * 0.03;
  const copy = { ...d.layers[i], id: uid(), cx: d.layers[i].cx + off, cy: d.layers[i].cy + off };
  return { doc: { ...d, layers: [...d.layers.slice(0, i + 1), copy, ...d.layers.slice(i + 1)] }, id: copy.id };
}

/* ---- flips ---- */

const flipName = (x: boolean, y: boolean) => (x && y ? t('水平與垂直翻轉', 'Flip both ways') : y ? t('垂直翻轉', 'Flip vertically') : t('水平翻轉', 'Flip horizontally'));

export function flipLayer(d: PhotoDoc, axis: 'x' | 'y'): FlipLayer {
  return { ...base(flipName(axis === 'x', axis === 'y')), type: 'flip', flipX: axis === 'x', flipY: axis === 'y', cx: d.width / 2, cy: d.height / 2, w: d.width, h: d.height };
}

/** Switches one direction of a flip. Its name follows along unless the user chose their own. */
export function toggleFlip(l: FlipLayer, axis: 'x' | 'y'): FlipLayer {
  const next = { ...l, flipX: l.flipX !== (axis === 'x'), flipY: l.flipY !== (axis === 'y') };
  return l.name === flipName(l.flipX, l.flipY) ? { ...next, name: flipName(next.flipX, next.flipY) } : next;
}

/** Flips all there is now. A flip already on top is changed rather than covered by another; one that no longer does anything goes away. */
export function flipAll(d: PhotoDoc, axis: 'x' | 'y'): PhotoDoc {
  const top = d.layers[d.layers.length - 1];
  const centred = top && Math.abs(top.cx - d.width / 2) < 0.5 && Math.abs(top.cy - d.height / 2) < 0.5 && top.rot % 180 === 0;
  if (top?.type !== 'flip' || !top.visible || top.locked || !centred) return addLayer(d, flipLayer(d, axis));
  const next = toggleFlip(top, axis);
  return { ...d, layers: [...d.layers.slice(0, -1), ...(next.flipX || next.flipY ? [next] : [])] };
}

type Placed = Box & Pick<Layer, 'flipX' | 'flipY'>;
function mirror<T extends Placed>(l: T, f: FlipLayer): T {
  let { cx, cy, rot, flipX, flipY } = l;
  const [x, y] = rotatePoint(cx - f.cx, cy - f.cy, -f.rot);
  const [mx, my] = rotatePoint(f.flipX ? -x : x, f.flipY ? -y : y, f.rot);
  [cx, cy] = [f.cx + mx, f.cy + my];
  if (f.flipX) [flipX, rot] = [!flipX, 2 * f.rot - rot];
  if (f.flipY) [flipY, rot] = [!flipY, 2 * f.rot - rot];
  return { ...l, cx, cy, rot: normDeg(rot), flipX, flipY };
}

/** The flips that act on a layer, nearest first. */
const flipsAbove = (d: PhotoDoc, index: number) => d.layers.slice(index + 1).filter((l): l is FlipLayer => l.type === 'flip' && l.visible);

/** Layers as they appear in the picture, with every flip worked into those beneath it. */
export const shownLayers = (d: PhotoDoc): DrawnLayer[] =>
  d.layers.flatMap((l, i) => (l.type === 'flip' ? [] : [flipsAbove(d, i).reduce(mirror, l as DrawnLayer)]));

/** Turns a layer's place in the picture back into the place to store, undoing the flips above it. */
export function storedBox(d: PhotoDoc, id: string, shown: Box): Box {
  const flips = flipsAbove(d, d.layers.findIndex((l) => l.id === id)).reverse();
  const { cx, cy, w, h, rot } = flips.reduce(mirror, { ...shown, flipX: false, flipY: false } as Placed);
  return { cx, cy, w, h, rot };
}

/** Works a flip into the layers beneath it for good and drops the flip itself. */
export function applyFlip(d: PhotoDoc, id: string): PhotoDoc {
  const i = d.layers.findIndex((l) => l.id === id);
  const f = d.layers[i];
  if (f?.type !== 'flip') return d;
  // Another flip beneath keeps mirroring what is under it, across a line that has itself been mirrored.
  return { ...d, layers: [...d.layers.slice(0, i).map((l) => (l.type === 'flip' ? { ...mirror(l, f), flipX: l.flipX, flipY: l.flipY } : mirror(l, f))), ...d.layers.slice(i + 1)] };
}

/* ---- one picture ---- */

type Size = { width: number; height: number };

/** The whole of the source picture as it would lie on the canvas, and the part of it that shows, measured from its top left corner. Takes a layer as it appears. */
export function uncropped(l: ImageLayer, source: Size): { frame: Box; rect: Rect } {
  const kx = l.w / l.src.w;
  const ky = l.h / l.src.h;
  const x = (l.flipX ? source.width - l.src.x - l.src.w : l.src.x) * kx;
  const y = (l.flipY ? source.height - l.src.y - l.src.h : l.src.y) * ky;
  const [w, h] = [source.width * kx, source.height * ky];
  return { frame: placeRect({ x: -x, y: -y, w, h }, l), rect: { x, y, w: l.w, h: l.h } };
}

/** Shows another part of a picture, leaving what shows where it is. `rect` is measured as in `uncropped`, and so is the result: as it appears. */
export function cropPicture(l: ImageLayer, source: Size, rect: Rect): Box & Pick<ImageLayer, 'src'> {
  const { frame } = uncropped(l, source);
  const kx = l.w / l.src.w;
  const ky = l.h / l.src.h;
  let [x0, y0, x1, y1] = [rect.x / kx, rect.y / ky, (rect.x + rect.w) / kx, (rect.y + rect.h) / ky];
  const whole = (v: number) => Math.abs(v - Math.round(v)) < 1e-3;
  const corner = placeRect({ x: 0, y: 0, w: 0, h: 0 }, frame);
  // A picture lying pixel on pixel is cut between pixels, so none of them gets blended.
  if (l.rot % 90 === 0 && Math.abs(kx - 1) < 1e-6 && Math.abs(ky - 1) < 1e-6 && whole(corner.cx) && whole(corner.cy)) [x0, y0, x1, y1] = [x0, y0, x1, y1].map(Math.round);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  return {
    ...placeRect({ x: x0 * kx, y: y0 * ky, w: w * kx, h: h * ky }, frame),
    src: { x: l.flipX ? source.width - x0 - w : x0, y: l.flipY ? source.height - y0 - h : y0, w, h },
  };
}

/** The edges and centre of the canvas and the edges of every upright layer in view, to line up `except` with. */
export function snapLines(d: PhotoDoc, except?: string): SnapLines {
  const lines: SnapLines = { x: [0, d.width / 2, d.width], y: [0, d.height / 2, d.height] };
  for (const l of shownLayers(d)) {
    if (!l.visible || l.id === except || Math.abs(l.rot - Math.round(l.rot / 90) * 90) > 0.01) continue;
    const r = boundsOf(l);
    lines.x.push(r.x, r.x + r.w);
    lines.y.push(r.y, r.y + r.h);
  }
  return lines;
}

/* ---- whole picture ---- */

const mapLayers = (d: PhotoDoc, f: (l: Layer) => Layer): Layer[] => d.layers.map(f);

export function cropDoc(d: PhotoDoc, r: Rect): PhotoDoc {
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  return {
    ...d, width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)),
    layers: mapLayers(d, (l) => ({ ...l, cx: l.cx - x, cy: l.cy - y })),
  };
}

export function rotateDoc90(d: PhotoDoc, dir: 1 | -1): PhotoDoc {
  return {
    ...d, width: d.height, height: d.width,
    layers: mapLayers(d, (l) => {
      const [x, y] = rotatePoint(l.cx - d.width / 2, l.cy - d.height / 2, 90 * dir);
      return { ...l, cx: x + d.height / 2, cy: y + d.width / 2, rot: normDeg(l.rot + 90 * dir) };
    }),
  };
}

/** Rotates the content by any angle about the centre; the canvas keeps its size. */
export function straightenDoc(d: PhotoDoc, deg: number): PhotoDoc {
  if (!deg) return d;
  return {
    ...d,
    layers: mapLayers(d, (l) => {
      const [x, y] = rotatePoint(l.cx - d.width / 2, l.cy - d.height / 2, deg);
      return { ...l, cx: x + d.width / 2, cy: y + d.height / 2, rot: normDeg(l.rot + deg) };
    }),
  };
}

export function scaleLayer(l: Layer, kx: number, ky = kx): Layer {
  const k = Math.sqrt(kx * ky);
  const s = { ...l, cx: l.cx * kx, cy: l.cy * ky, w: l.w * kx, h: l.h * ky };
  if (s.type === 'text') {
    const style = { ...s.style, size: s.style.size * k, strokeWidth: s.style.strokeWidth * k };
    const { w, h } = layoutText(style);
    return { ...s, style, w, h };
  }
  if (s.type === 'shape') return { ...s, strokeWidth: s.strokeWidth * k, radius: s.radius * k, ...(isLine(s) ? { h: s.strokeWidth * k } : {}) };
  if (s.type === 'effect') return { ...s, strength: s.strength * k };
  if (s.type === 'flip') return s;
  return { ...s, radius: s.radius * k };
}

export function resizeDoc(d: PhotoDoc, width: number, height: number): PhotoDoc {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return { ...d, width: w, height: h, layers: mapLayers(d, (l) => scaleLayer(l, w / d.width, h / d.height)) };
}

/** Changes the canvas size only; content stays centred. */
export function resizeCanvas(d: PhotoDoc, width: number, height: number): PhotoDoc {
  return cropDoc(d, { x: (d.width - width) / 2, y: (d.height - height) / 2, w: width, h: height });
}

export const usedAssets = (d: PhotoDoc) => [...new Set(d.layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : [])))];
