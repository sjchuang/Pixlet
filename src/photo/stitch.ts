import type { Asset } from '../engine/assets';
import type { Rect } from '../lib/geometry';
import type { PhotoDoc } from './model';
import { imageLayer } from './ops';

export interface StitchOptions {
  layout: 'vertical' | 'horizontal' | 'grid';
  columns: number;
  /** Grid cell width divided by height. */
  cellAspect: number;
  /** Longest shared side, in pixels: row height, column width or grid cell width. */
  size: number;
  gap: number;
  margin: number;
  radius: number;
  background: string;
}
type Size = Pick<Asset, 'width' | 'height'>;

export const MAX_SIDE = 16384;

/** Cell positions for a set of images. Everything shrinks together if the result would be too large. */
export function stitchLayout(images: Size[], o: StitchOptions): { width: number; height: number; cells: Rect[] } {
  const place = (size: number, gap: number, margin: number) => {
    const cells: Rect[] = [];
    if (o.layout === 'grid') {
      const cols = Math.max(1, Math.min(o.columns, images.length));
      const h = size / o.cellAspect;
      images.forEach((_, i) => cells.push({ x: margin + (i % cols) * (size + gap), y: margin + Math.floor(i / cols) * (h + gap), w: size, h }));
      const rows = Math.ceil(images.length / cols);
      return { cells, width: margin * 2 + cols * size + (cols - 1) * gap, height: margin * 2 + rows * h + (rows - 1) * gap };
    }
    let at = margin;
    const vertical = o.layout === 'vertical';
    for (const im of images) {
      const len = vertical ? (size * im.height) / im.width : (size * im.width) / im.height;
      cells.push(vertical ? { x: margin, y: at, w: size, h: len } : { x: at, y: margin, w: len, h: size });
      at += len + gap;
    }
    const long = at - gap + margin;
    return vertical ? { cells, width: size + margin * 2, height: long } : { cells, width: long, height: size + margin * 2 };
  };
  const first = place(o.size, o.gap, o.margin);
  const k = Math.min(1, MAX_SIDE / Math.max(first.width, first.height));
  const r = k < 1 ? place(o.size * k, o.gap * k, o.margin * k) : first;
  return { ...r, width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) };
}

/** Builds a normal document, so every picture stays its own editable layer. */
export function stitchDoc(assets: Asset[], o: StitchOptions): PhotoDoc {
  const { width, height, cells } = stitchLayout(assets, o);
  return {
    width, height, background: o.background,
    layers: assets.map((a, i) => {
      const c = cells[i];
      // Cover the cell: crop the source to the cell's shape, centred.
      const k = Math.min(a.width / c.w, a.height / c.h);
      const w = c.w * k;
      const h = c.h * k;
      return { ...imageLayer(a), src: { x: (a.width - w) / 2, y: (a.height - h) / 2, w, h }, cx: c.x + c.w / 2, cy: c.y + c.h / 2, w: c.w, h: c.h, radius: o.radius };
    }),
  };
}
