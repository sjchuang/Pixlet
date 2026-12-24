import { type Box, rad } from '../lib/geometry';
import { ctx2d, makeCanvas } from '../lib/util';

/**
 * Pixelates or blurs what is already on the canvas inside a region.
 * `scale` is device pixels per document unit, so previews and exports look alike.
 */
export function drawRegionEffect(
  ctx: CanvasRenderingContext2D, box: Box, mode: 'mosaic' | 'blur', strength: number, ellipse: boolean, scale: number,
) {
  // Blur needs pixels from beyond the edge, or the region's border fades out.
  const pad = mode === 'blur' ? strength * 2 : 0;
  const w = Math.max(1, Math.ceil((box.w + pad * 2) * scale));
  const h = Math.max(1, Math.ceil((box.h + pad * 2) * scale));
  if (w > 16384 || h > 16384) return;

  // Copy the region upright, so the mosaic grid follows the region's rotation.
  const region = makeCanvas(w, h);
  const rc = ctx2d(region);
  rc.translate(w / 2, h / 2);
  rc.rotate(-rad(box.rot));
  rc.translate(-box.cx * scale, -box.cy * scale);
  rc.drawImage(ctx.canvas, 0, 0);

  let result: HTMLCanvasElement;
  if (mode === 'mosaic') {
    const cols = Math.max(1, Math.round(box.w / strength));
    const rows = Math.max(1, Math.round(box.h / strength));
    result = shrink(region, cols, rows);
  } else {
    result = blurred(region, strength * scale);
  }

  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.translate(box.cx, box.cy);
  ctx.rotate(rad(box.rot));
  ctx.beginPath();
  if (ellipse) ctx.ellipse(0, 0, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
  else ctx.rect(-box.w / 2, -box.h / 2, box.w, box.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = mode === 'blur';
  ctx.drawImage(result, -box.w / 2 - pad, -box.h / 2 - pad, box.w + pad * 2, box.h + pad * 2);
  ctx.restore();
}

/** Averages down in halves; one big step would sample too few pixels and leak detail. */
function shrink(src: HTMLCanvasElement, cols: number, rows: number): HTMLCanvasElement {
  let cur = src;
  while (cur.width > cols || cur.height > rows) {
    const next = makeCanvas(Math.max(cols, Math.ceil(cur.width / 2)), Math.max(rows, Math.ceil(cur.height / 2)));
    ctx2d(next).drawImage(cur, 0, 0, next.width, next.height);
    cur = next;
  }
  return cur;
}

export function blurred(src: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  // Large radii are blurred on a smaller copy: same look, far fewer pixels.
  const k = Math.max(1, Math.min(16, Math.floor(radius / 6)));
  const small = shrink(src, Math.max(1, Math.round(src.width / k)), Math.max(1, Math.round(src.height / k)));
  const out = makeCanvas(small.width, small.height);
  const ctx = ctx2d(out);
  if ('filter' in ctx) {
    ctx.filter = `blur(${radius / k}px)`;
    ctx.drawImage(small, 0, 0);
    return out;
  }
  // Safari: approximate with one more shrink and a smooth enlargement.
  const tiny = shrink(small, Math.max(1, Math.round(small.width / (radius / k))), Math.max(1, Math.round(small.height / (radius / k))));
  (ctx as CanvasRenderingContext2D).drawImage(tiny, 0, 0, small.width, small.height);
  return out;
}
