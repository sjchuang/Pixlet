import { computed, signal } from '@preact/signals';
import { getAsset, importImage, registerImage, toMeta } from '../engine/assets';
import { History } from '../lib/history';
import { t } from '../lib/i18n';
import { PGM_TYPE, packPgm, toGrey } from '../lib/pgm';
import type { ProjectFile } from '../lib/project-file';
import { canvasToBlob, ctx2d, makeCanvas, stripExt, uid } from '../lib/util';
import type { Layer, PhotoDoc } from './model';
import { addLayer, applyFlip, docFromAsset, imageLayer, patchLayer, usedAssets } from './ops';
import { renderPhoto } from './render';

export type Tool = 'select' | 'crop' | 'text' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'pen' | 'polygon' | 'mosaic' | 'blur';

export const history = new History<PhotoDoc | null>(null);
export const title = signal('');
/** Which autosave slot this document writes to. */
export const draftId = { current: uid() };
export const tool = signal<Tool>('select');
export const selectedId = signal<string | null>(null);
/** Set when a text layer was just made, so its field takes focus. */
export const editingText = signal<string | null>(null);
/** Remembers the last look used, so consecutive shapes match. */
export const look = signal({ stroke: '#ef4444' as string | null, fill: null as string | null, width: 0, strength: 0, ellipse: false });
export const selected = computed<Layer | null>(() => history.value?.layers.find((l) => l.id === selectedId.value) ?? null);
/** The polygon being drawn: its corners so far, and where the last click landed before any snapping. In document coordinates. */
export const polygon = signal<{ corners: [number, number][]; clicked: [number, number] | null } | null>(null);
/** Bumped to ask the stage to fit the picture in view. */
export const fitRequest = signal(0);
/** Where animated pictures are, in seconds, and whether they run. */
export const clock = signal(0);
export const playing = signal(true);

export function edit(fn: (d: PhotoDoc) => PhotoDoc, key?: string) {
  const d = history.peek();
  if (d) history.commit(fn(d), key);
}
export const patchSelected = (patch: Partial<Layer>, key?: string) => {
  const id = selectedId.peek();
  if (id) edit((d) => patchLayer(d, id, patch), key && `${key}-${id}`);
};

export function openDoc(doc: PhotoDoc, name: string, draft = uid()) {
  draftId.current = draft;
  history.reset(doc);
  title.value = name;
  selectedId.value = null;
  polygon.value = null;
  tool.value = 'select';
  clock.value = 0;
  playing.value = true;
  // First edit scales default stroke and strength to the picture.
  const side = Math.min(doc.width, doc.height);
  look.value = { ...look.peek(), width: Math.max(2, Math.round(side / 120)), strength: Math.max(4, Math.round(side / 45)) };
  fitRequest.value++;
}

/** Opens the first picture as a new document when none is open; otherwise adds each as a layer. */
export async function addPictures(files: { blob: Blob; name: string }[], asNew = false): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (const f of files) {
    try {
      const asset = await importImage(f.blob, f.name);
      const doc = history.peek();
      if (!doc || asNew) {
        openDoc(docFromAsset(asset), stripExt(f.name));
        asNew = false;
      } else {
        const l = imageLayer(asset, doc);
        edit((d) => addLayer(d, l));
        selectedId.value = l.id;
        tool.value = 'select';
      }
    } catch (e) {
      errors.push(e);
    }
  }
  return errors;
}

/** Formats that hold one picture. GIF is written by `animation.ts`. */
export type StillType = 'image/png' | 'image/jpeg' | 'image/webp' | typeof PGM_TYPE;

/** Reads the canvas a band at a time, so a large picture is never held in memory twice. */
function canvasToPgm(c: HTMLCanvasElement): Blob {
  const ctx = ctx2d(c);
  const rows: Uint8Array<ArrayBuffer>[] = [];
  for (let y = 0; y < c.height; y += 1024) rows.push(toGrey(ctx.getImageData(0, y, c.width, Math.min(1024, c.height - y)).data));
  return packPgm(c.width, c.height, rows);
}

export async function exportPhoto(type: StillType, quality: number, scale: number): Promise<Blob> {
  const c = makeCanvas(1, 1);
  renderPhoto(c, history.peek()!, scale, { background: type === 'image/jpeg' || type === PGM_TYPE ? '#ffffff' : null });
  if (type === PGM_TYPE) return canvasToPgm(c);
  const blob = await canvasToBlob(c, type, quality);
  if (blob.type !== type) throw new Error(t('這個瀏覽器不支援此格式。', 'This browser does not support that format.'));
  return blob;
}

/** Merging would freeze an animated picture on one frame. */
export const isMoving = (l?: Layer) => l?.type === 'image' && !!getAsset(l.assetId)?.gif;

/** Bakes a layer and the one beneath it into a single picture layer. A flip is worked into everything beneath it instead. */
export async function mergeDown(id: string) {
  const d = history.peek()!;
  const i = d.layers.findIndex((l) => l.id === id);
  if (i < 1) return;
  if (d.layers[i].type === 'flip') {
    history.commit(applyFlip(d, id));
    selectedId.value = null;
    return;
  }
  if (d.layers[i - 1].type === 'flip' || isMoving(d.layers[i]) || isMoving(d.layers[i - 1])) return;
  const c = makeCanvas(1, 1);
  renderPhoto(c, { ...d, background: null, layers: [{ ...d.layers[i - 1], visible: true }, { ...d.layers[i], visible: true }] }, 1);
  const asset = await importImage(await canvasToBlob(c, 'image/png'), d.layers[i - 1].name);
  if (history.peek() !== d) return;
  const merged = imageLayer(asset);
  history.commit({ ...d, layers: [...d.layers.slice(0, i - 1), merged, ...d.layers.slice(i + 1)] });
  selectedId.value = merged.id;
}

export function toProject(): ProjectFile | null {
  const doc = history.peek();
  if (!doc) return null;
  const assets = usedAssets(doc).flatMap((id) => {
    const a = getAsset(id);
    return a ? [{ meta: toMeta(a), blob: a.blob }] : [];
  });
  return { kind: 'photo', name: title.peek(), doc, assets };
}

export async function loadProject(p: ProjectFile, draft?: string) {
  for (const { meta, blob } of p.assets) await registerImage({ ...meta, blob });
  openDoc(p.doc as PhotoDoc, p.name, draft);
}

export function startNew() {
  draftId.current = uid();
  history.reset(null);
}
