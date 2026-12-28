import { isNeutral } from '../engine/color';
import { applyColor } from '../engine/gpu';
import { type TextLayout, drawText, layoutText } from '../engine/text';
import { rad } from '../lib/geometry';
import { type Picture, TEXT_UNIT, type TextClip, type VideoProject, type VisualClip, isPicture } from './model';
import { type ActiveVisual, visibleAt } from './ops';

export type Frame = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
export type FrameLookup = (clip: VisualClip) => Frame | null;

/** Size of a picture clip in frame pixels, before rotation. */
export function pictureSize(c: Picture, srcW: number, srcH: number, W: number, H: number) {
  const sw = Math.max(0.02, 1 - c.crop.l - c.crop.r) * srcW;
  const sh = Math.max(0.02, 1 - c.crop.t - c.crop.b) * srcH;
  const k = (c.fit === 'cover' ? Math.max : Math.min)(W / sw, H / sh) * c.scale;
  return { w: sw * k, h: sh * k };
}

const layouts = new Map<string, { style: unknown; W: number; layout: TextLayout }>();
/** Text wraps at 90% of the frame's width. Sizes are in text units. */
export function clipTextLayout(c: TextClip, W: number, H: number): TextLayout {
  const wrap = (W / Math.min(W, H)) * TEXT_UNIT * 0.9;
  const hit = layouts.get(c.id);
  if (hit && hit.style === c.style && hit.W === wrap) return hit.layout;
  const layout = layoutText(c.style, wrap);
  layouts.set(c.id, { style: c.style, W: wrap, layout });
  if (layouts.size > 200) layouts.delete(layouts.keys().next().value!);
  return layout;
}

/** Draws one moment of the project. Preview, snapshots and export all go through here. */
export function renderFrame(ctx: CanvasRenderingContext2D, project: VideoProject, t: number, frameOf: FrameLookup) {
  const { width: W, height: H } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = project.background;
  ctx.fillRect(0, 0, W, H);
  for (const item of visibleAt(project, t)) drawItem(ctx, item, W, H, frameOf);
}

function drawItem(ctx: CanvasRenderingContext2D, { clip, trans }: ActiveVisual, W: number, H: number, frameOf: FrameLookup) {
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  let alpha = clip.opacity;
  if (trans) {
    const p = trans.p * trans.p * (3 - 2 * trans.p);
    const entering = trans.role === 'in';
    // `off` is how far the clip is from its resting place, 0 to 1.
    const off = entering ? 1 - p : p;
    switch (trans.type) {
      case 'fade':
        // The outgoing clip stays solid beneath the incoming one, so the background never shows through.
        if (entering || !trans.paired) alpha *= 1 - off;
        break;
      case 'dip':
        alpha *= Math.max(0, entering ? 2 * p - 1 : 1 - 2 * p);
        break;
      case 'slide-left':
        ctx.translate((entering ? off : -off) * W, 0);
        break;
      case 'slide-right':
        ctx.translate((entering ? -off : off) * W, 0);
        break;
      case 'slide-up':
        ctx.translate(0, (entering ? off : -off) * H);
        break;
      case 'wipe':
        ctx.beginPath();
        if (entering) ctx.rect(0, 0, W * p, H);
        else ctx.rect(W * p, 0, W * (1 - p), H);
        ctx.clip();
        break;
      case 'iris': {
        const r = Math.hypot(W, H) / 2;
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, r * (1 - off), 0, Math.PI * 2);
        if (entering || !trans.paired) ctx.clip();
        break;
      }
      case 'zoom': {
        const z = entering ? 1 - 0.3 * off : 1 + 0.5 * off;
        ctx.translate(W / 2, H / 2);
        ctx.scale(z, z);
        ctx.translate(-W / 2, -H / 2);
        if (entering || !trans.paired) alpha *= 1 - off;
        break;
      }
    }
  }
  ctx.globalAlpha = alpha;
  ctx.translate(W / 2 + clip.x * W, H / 2 + clip.y * H);
  ctx.rotate(rad(clip.rotation));
  if (isPicture(clip)) {
    const src = frameOf(clip);
    if (src?.width) {
      const { w, h } = pictureSize(clip, src.width, src.height, W, H);
      const { image, w: iw, h: ih } = isNeutral(clip.adjust) ? { image: src, w: src.width, h: src.height } : applyColor(src, clip.adjust);
      const { l, r, t, b } = clip.crop;
      ctx.scale(clip.flipX ? -1 : 1, clip.flipY ? -1 : 1);
      ctx.drawImage(image, l * iw, t * ih, Math.max(0.02, 1 - l - r) * iw, Math.max(0.02, 1 - t - b) * ih, -w / 2, -h / 2, w, h);
    }
  } else {
    const k = (Math.min(W, H) / TEXT_UNIT) * clip.scale;
    ctx.scale(k, k);
    drawText(ctx, clip.style, clipTextLayout(clip, W, H));
  }
  ctx.restore();
}
