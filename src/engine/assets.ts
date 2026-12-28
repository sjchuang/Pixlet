import { signal } from '@preact/signals';
import { type Gif, GifFrames, hasHoles, isGif, parseGif, frameIndexAt } from '../lib/gif';
import { decodePgm, isPgm, readPgmHeader } from '../lib/pgm';
import { ctx2d, makeCanvas, uid } from '../lib/util';

/** An imported file. Documents refer to assets by id and never hold pixels themselves. */
export interface Asset {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio';
  blob: Blob;
  width: number;
  height: number;
  /** Seconds; 0 for images, except animated GIFs. */
  duration: number;
  hasAudio: boolean;
  /** Only for animated GIFs. `loop` is as stored: 0 repeats forever, null plays once. */
  gif?: { loop: number | null; transparent: boolean };
}
export type AssetMeta = Omit<Asset, 'blob'>;

/** Per-asset data that can be rebuilt from the file at any time. */
export interface AssetView {
  thumb?: string;
  /** Peak level per 1/PEAKS_PER_SECOND s, 0-255. */
  peaks?: Uint8Array;
  strip?: { interval: number; frames: HTMLCanvasElement[] };
  /** How far thumbnails and waveform have come, 0-1; undefined when there is nothing left to do. */
  progress?: number;
}
export const PEAKS_PER_SECOND = 50;

const registry = new Map<string, Asset>();
const bitmaps = new Map<string, ImageBitmap | HTMLCanvasElement>();
const mips = new Map<string, HTMLCanvasElement[]>();
export const assetViews = signal<Record<string, AssetView>>({});

export const getAsset = (id: string) => registry.get(id);
export const getBitmap = (id: string) => bitmaps.get(id);
export const putAsset = (a: Asset) => void registry.set(a.id, a);
export const setAssetView = (id: string, patch: AssetView) => {
  assetViews.value = { ...assetViews.peek(), [id]: { ...assetViews.peek()[id], ...patch } };
};

const MAX_IMAGE_SIDE = 16384;

async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  if (isPgm(new Uint8Array(await blob.slice(0, 3).arrayBuffer()))) return decodePgmImage(blob);
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch (cause) {
    // SVG has no intrinsic bitmap, so it goes through an <img>.
    if (!blob.type.includes('svg')) throw new Error('unsupported-image', { cause });
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 1024;
      const h = img.naturalHeight || 1024;
      const c = makeCanvas(w, h);
      ctx2d(c).drawImage(img, 0, 0, w, h);
      return await createImageBitmap(c);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/** The frames of an animated GIF, or null for a still one or anything else. */
export async function readAnimation(blob: Blob): Promise<GifFrames | null> {
  if (!isGif(new Uint8Array(await blob.slice(0, 6).arrayBuffer()))) return null;
  let gif: Gif;
  try {
    gif = parseGif(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    // Leave it to the browser, which may know better.
    return null;
  }
  if (gif.frames.length < 2) return null;
  if (Math.max(gif.width, gif.height) > MAX_IMAGE_SIDE) throw new Error('image-too-large');
  return new GifFrames(gif);
}
export const gifFacts = (f: GifFrames) => ({ width: f.gif.width, height: f.gif.height, duration: f.gif.duration, gif: { loop: f.gif.loop, transparent: hasHoles(f) } });

export function frameCanvas(frames: GifFrames, index: number): HTMLCanvasElement {
  const { width, height } = frames.gif;
  const c = makeCanvas(width, height);
  ctx2d(c).putImageData(new ImageData(frames.frame(index), width, height), 0, 0);
  return c;
}

/** Animated pictures in the photo editor. `bitmaps` holds the frame each one shows now. */
const animations = new Map<string, { frames: GifFrames; index: number }>();
export const getGif = (id: string): Gif | undefined => animations.get(id)?.frames.gif;

/** Moves an animated picture to a moment, repeating it as needed. Returns whether the picture changed. */
export function showMoment(id: string, time: number): boolean {
  const a = animations.get(id);
  if (!a) return false;
  const index = frameIndexAt(a.frames.gif, time % a.frames.gif.duration);
  if (index === a.index) return false;
  a.index = index;
  // A new canvas each time, because later steps tell pictures apart by object.
  bitmaps.set(id, frameCanvas(a.frames, index));
  mips.delete(id);
  return true;
}

async function decodePgmImage(blob: Blob): Promise<ImageBitmap> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let picture: ImageData;
  try {
    const header = readPgmHeader(bytes);
    if (Math.max(header.width, header.height) > MAX_IMAGE_SIDE) throw new Error('image-too-large');
    picture = new ImageData(decodePgm(bytes, header), header.width, header.height);
  } catch (cause) {
    if ((cause as Error).message === 'image-too-large') throw cause;
    throw new Error('unsupported-image', { cause });
  }
  return createImageBitmap(picture);
}

export async function registerImage(asset: Asset): Promise<Asset> {
  const frames = await readAnimation(asset.blob);
  let bmp: ImageBitmap | HTMLCanvasElement;
  let full: Asset;
  if (frames) {
    bmp = frameCanvas(frames, 0);
    animations.set(asset.id, { frames, index: 0 });
    full = { ...asset, ...gifFacts(frames) };
  } else {
    bmp = await decodeImage(asset.blob);
    if (bmp.width > MAX_IMAGE_SIDE || bmp.height > MAX_IMAGE_SIDE) {
      bmp.close();
      throw new Error('image-too-large');
    }
    full = { ...asset, width: bmp.width, height: bmp.height };
  }
  mips.delete(asset.id);
  bitmaps.set(asset.id, bmp);
  registry.set(asset.id, full);
  const k = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
  const c = makeCanvas(bmp.width * k, bmp.height * k);
  ctx2d(c).drawImage(bmp, 0, 0, c.width, c.height);
  setAssetView(asset.id, { thumb: c.toDataURL('image/webp', 0.8) });
  return full;
}

export function importImage(blob: Blob, name: string): Promise<Asset> {
  return registerImage({ id: uid(), name, kind: 'image', blob, width: 0, height: 0, duration: 0, hasAudio: false });
}

/** Picks a pre-shrunk copy just large enough for the size on screen: faster and cleaner than one big downscale. */
export function mipFor(id: string, neededW: number): HTMLCanvasElement | ImageBitmap | null {
  const bmp = bitmaps.get(id);
  if (!bmp) return null;
  let level = 0;
  while (bmp.width / 2 ** (level + 1) >= neededW && level < 6 && Math.min(bmp.width, bmp.height) / 2 ** (level + 1) >= 1) level++;
  if (!level) return bmp;
  const chain = mips.get(id) ?? [];
  mips.set(id, chain);
  for (let i = chain.length; i < level; i++) {
    const src = i ? chain[i - 1] : bmp;
    const c = makeCanvas(src.width / 2, src.height / 2);
    ctx2d(c).drawImage(src, 0, 0, c.width, c.height);
    chain.push(c);
  }
  return chain[level - 1];
}

export const toMeta = ({ blob: _blob, ...meta }: Asset): AssetMeta => meta;
