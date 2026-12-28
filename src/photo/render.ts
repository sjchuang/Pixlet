import { getAsset, mipFor } from '../engine/assets';
import { isNeutral } from '../engine/color';
import { drawRegionEffect } from '../engine/effects';
import { applyColor, backendEpoch } from '../engine/gpu';
import { drawText, layoutText } from '../engine/text';
import { rad } from '../lib/geometry';
import { ctx2d, makeCanvas } from '../lib/util';
import type { ImageLayer, PhotoDoc, ShapeLayer } from './model';
import { shownLayers } from './ops';

/** Adjusted copies per layer, so moving a layer or editing another does not repeat the colour pass. */
const adjusted = new Map<string, { source: unknown; adjust: unknown; epoch: number; canvas: HTMLCanvasElement }>();
const MAX_CACHED = 24;

function layerPixels(l: ImageLayer, scale: number): { img: CanvasImageSource; k: number } | null {
  const asset = getAsset(l.assetId);
  if (!asset) return null;
  const neededW = Math.abs((l.w * scale * asset.width) / l.src.w);
  const src = mipFor(l.assetId, neededW);
  if (!src) return null;
  const k = src.width / asset.width;
  if (isNeutral(l.adjust)) return { img: src, k };
  const hit = adjusted.get(l.id);
  if (hit && hit.source === src && hit.adjust === l.adjust && hit.epoch === backendEpoch.peek()) return { img: hit.canvas, k };
  const { image, w, h } = applyColor(src, l.adjust);
  const canvas = hit?.canvas ?? makeCanvas(w, h);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = ctx2d(canvas);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h, 0, 0, w, h);
  adjusted.delete(l.id);
  adjusted.set(l.id, { source: src, adjust: l.adjust, epoch: backendEpoch.peek(), canvas });
  if (adjusted.size > MAX_CACHED) adjusted.delete(adjusted.keys().next().value!);
  return { img: canvas, k };
}

function drawShape(ctx: CanvasRenderingContext2D, l: ShapeLayer) {
  const { w, h, strokeWidth: sw } = l;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = sw;
  if (l.stroke) ctx.strokeStyle = l.stroke;
  ctx.beginPath();
  switch (l.shape) {
    case 'rect':
    case 'ellipse':
      if (l.shape === 'rect') ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(l.radius, w / 2, h / 2));
      else ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      if (l.fill) {
        ctx.fillStyle = l.fill;
        ctx.fill();
      }
      if (l.stroke && sw > 0) ctx.stroke();
      return;
    case 'polygon':
      for (const [x, y] of l.points ?? []) ctx.lineTo((x - 0.5) * w, (y - 0.5) * h);
      ctx.closePath();
      if (l.fill) {
        ctx.fillStyle = l.fill;
        ctx.fill();
      }
      if (l.stroke && sw > 0) ctx.stroke();
      return;
    case 'line':
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
      ctx.stroke();
      return;
    case 'arrow': {
      const head = Math.min(w, Math.max(sw * 3.6, 10));
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2 - head * 0.8, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2 - head, head * 0.52);
      ctx.lineTo(w / 2 - head * 0.8, 0);
      ctx.lineTo(w / 2 - head, -head * 0.52);
      ctx.closePath();
      ctx.fillStyle = l.stroke ?? '#000';
      ctx.fill();
      return;
    }
    case 'pen': {
      const p = (l.points ?? []).map(([x, y]) => [(x - 0.5) * w, (y - 0.5) * h] as const);
      if (!p.length) return;
      ctx.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
      ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      ctx.stroke();
    }
  }
}

/** Draws the document at `scale` device pixels per document pixel. Screen and export share this path. */
export function renderPhoto(canvas: HTMLCanvasElement, doc: PhotoDoc, scale: number, opts: { background?: string | null; skip?: string } = {}) {
  const w = Math.max(1, Math.round(doc.width * scale));
  const h = Math.max(1, Math.round(doc.height * scale));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = ctx2d(canvas);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const bg = doc.background ?? opts.background;
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  }
  for (const l of shownLayers(doc)) {
    if (!l.visible || l.id === opts.skip) continue;
    ctx.save();
    ctx.globalAlpha = l.opacity;
    if (l.type === 'effect') {
      drawRegionEffect(ctx, l, l.effect, l.strength, l.ellipse, scale);
      ctx.restore();
      continue;
    }
    ctx.globalCompositeOperation = l.blend;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.translate(l.cx, l.cy);
    ctx.rotate(rad(l.rot));
    ctx.scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1);
    if (l.type === 'image') {
      const px = layerPixels(l, scale);
      if (px) {
        if (l.radius) {
          ctx.beginPath();
          ctx.roundRect(-l.w / 2, -l.h / 2, l.w, l.h, Math.min(l.radius, l.w / 2, l.h / 2));
          ctx.clip();
        }
        ctx.drawImage(px.img, l.src.x * px.k, l.src.y * px.k, l.src.w * px.k, l.src.h * px.k, -l.w / 2, -l.h / 2, l.w, l.h);
      }
    } else if (l.type === 'text') drawText(ctx, l.style, layoutText(l.style));
    else drawShape(ctx, l);
    ctx.restore();
  }
}
