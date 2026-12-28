import { getAsset } from '../engine/assets';
import { type Box, fitAspect, hitBox, inscribedRect } from '../lib/geometry';
import type { DrawnLayer, ImageLayer, PhotoDoc } from './model';
import { cropDoc, cropPicture, patchLayer, shownLayers, storedBox, straightenDoc, uncropped } from './ops';
import { edit, fitRequest, history, selectedId, tool } from './store';
import { cropState } from './view';

/** The picture layer being cropped on its own, if any. */
export const croppingLayer = () => (tool.value === 'crop' ? cropState.value?.layer ?? null : null);

function pictureOf(d: PhotoDoc, id: string | null) {
  const l = shownLayers(d).find((x): x is ImageLayer => x.id === id && x.type === 'image');
  const source = l && getAsset(l.assetId);
  return l && source ? { l, source, ...uncropped(l, source) } : null;
}

/** What is being cropped, as it lies on the canvas. */
export function cropFrame(d: PhotoDoc): Box | null {
  const c = cropState.value;
  if (!c) return null;
  if (c.layer) return pictureOf(d, c.layer)?.frame ?? null;
  return { cx: d.width / 2, cy: d.height / 2, w: d.width, h: d.height, rot: 0 };
}

/** The document while cropping: straightened, or with all of the picture in view. */
export function cropPreview(d: PhotoDoc): PhotoDoc {
  const c = cropState.value;
  const p = c?.layer ? pictureOf(d, c.layer) : null;
  if (!p) return straightenDoc(d, c?.angle ?? 0);
  const { width: w, height: h } = p.source;
  return patchLayer(d, p.l.id, { ...storedBox(d, p.l.id, p.frame), src: { x: 0, y: 0, w, h }, radius: 0 });
}

export function startCrop() {
  const d = history.peek();
  if (!d) return;
  cropState.value = { rect: { x: 0, y: 0, w: d.width, h: d.height }, angle: 0, aspect: null, layer: null };
  selectedId.value = null;
  tool.value = 'crop';
}

export function startLayerCrop(id: string) {
  const d = history.peek();
  const p = d && pictureOf(d, id);
  if (!p) return;
  selectedId.value = id;
  cropState.value = { rect: p.rect, angle: 0, aspect: null, layer: id };
  tool.value = 'crop';
}

/** Crops a picture the way that suits it: a lone one that fills the canvas takes the canvas along, so no empty border is left. */
export function cropByDoubleClick(l: DrawnLayer) {
  const d = history.peek()!;
  const fills = [[0, 0], [d.width, 0], [0, d.height], [d.width, d.height]].every(([x, y]) => hitBox(l, x, y, 0.5));
  if (fills && shownLayers(d).length === 1) startCrop();
  else startLayerCrop(l.id);
}

export function setCrop(patch: { angle?: number; aspect?: number | null }) {
  const f = cropFrame(history.peek()!);
  if (!f) return;
  const c = { ...cropState.peek()!, ...patch };
  // Straightening tilts the picture, so keep the frame clear of the empty corners.
  const area = c.angle ? inscribedRect(f.w, f.h, c.angle, c.aspect ?? f.w / f.h) : fitAspect(f.w, f.h, c.aspect);
  cropState.value = { ...c, rect: { x: (f.w - area.w) / 2, y: (f.h - area.h) / 2, w: area.w, h: area.h } };
}

export function applyCrop() {
  const c = cropState.peek();
  if (!c || tool.peek() !== 'crop') return;
  tool.value = 'select';
  if (!c.layer) {
    edit((d) => cropDoc(straightenDoc(d, c.angle), c.rect));
    fitRequest.value++;
    return;
  }
  const d = history.peek()!;
  const p = pictureOf(d, c.layer);
  const same = (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(c.rect[k] - (p?.rect[k] ?? c.rect[k])) < 1e-6);
  if (!p || same) return;
  const { src, ...box } = cropPicture(p.l, p.source, c.rect);
  edit((x) => patchLayer(x, p.l.id, { src, ...storedBox(x, p.l.id, box) }));
}
/** Turning to something else keeps the crop of a single picture. */
export const finishLayerCrop = () => void (croppingLayer() && applyCrop());
