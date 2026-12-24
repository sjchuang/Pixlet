import { type Asset } from '../engine/assets';
import { NEUTRAL } from '../engine/color';
import { DEFAULT_TEXT, type TextStyle, layoutText } from '../engine/text';
import { type Rect, normDeg, rotatePoint } from '../lib/geometry';
import { uid } from '../lib/util';
import type { EffectLayer, ImageLayer, Layer, PhotoDoc, ShapeKind, ShapeLayer, TextLayer } from './model';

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

export function penLayer(name: string, pts: [number, number][], stroke: string, strokeWidth: number): ShapeLayer {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const w = Math.max(1, Math.max(...xs) - x);
  const h = Math.max(1, Math.max(...ys) - y);
  return {
    ...shapeLayer('pen', name, { x, y, w, h }, { stroke, strokeWidth, fill: null }),
    points: pts.map(([px, py]) => [(px - x) / w, (py - y) / h]),
  };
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
  const off = Math.min(d.width, d.height) * 0.03;
  const copy = { ...d.layers[i], id: uid(), cx: d.layers[i].cx + off, cy: d.layers[i].cy + off };
  return { doc: { ...d, layers: [...d.layers.slice(0, i + 1), copy, ...d.layers.slice(i + 1)] }, id: copy.id };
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

export function flipDoc(d: PhotoDoc, axis: 'x' | 'y'): PhotoDoc {
  return {
    ...d,
    layers: mapLayers(d, (l) => ({
      ...l, rot: normDeg(-l.rot),
      ...(axis === 'x' ? { cx: d.width - l.cx, flipX: !l.flipX } : { cy: d.height - l.cy, flipY: !l.flipY }),
    })),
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
