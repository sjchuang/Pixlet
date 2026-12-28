import { computed, effect, signal } from '@preact/signals';
import { type Asset, getAsset, importImage, registerImage, putAsset, toMeta } from '../engine/assets';
import { buildViews, importGif, importMedia } from '../engine/media';
import { listDrafts, saveDrafts } from '../lib/autosave';
import { History } from '../lib/history';
import type { ProjectFile } from '../lib/project-file';
import { freeName, uid } from '../lib/util';
import type { Clip, VideoProject } from './model';
import { clipFromAsset, findClip, frameFor, insertClip, newProject, patchClip, projectDuration, usedMedia } from './ops';
import { player, time } from './player';

export const history = new History<VideoProject | null>(null);
export const title = signal('');
/** Which autosave slot this project writes to. */
export const draftId = { current: uid() };
export const selectedId = signal<string | null>(null);
/** The open tab in the panel on the right; clips without that tab show their first one. */
export const inspectorTab = signal<'basic' | 'color' | 'audio' | 'trans'>('basic');
/** The clip taken by Ctrl+C, as it was then, and the track it came from. */
export const copied: { current: { clip: Clip; trackId: string } | null } = { current: null };
export const editingText = signal<string | null>(null);
/** Opens a text clip's field and puts the cursor in it. */
export function editText(id: string) {
  selectedId.value = id;
  inspectorTab.value = 'basic';
  editingText.value = id;
}
export const selected = computed(() => (history.value ? findClip(history.value, selectedId.value) : null));
export const duration = computed(() => (history.value ? projectDuration(history.value) : 0));

effect(() => player.setProject(history.value));
effect(() => {
  // Deleting the last clip can leave the playhead beyond the end.
  if (time.peek() > duration.value) player.seek(duration.value);
});

const DEFAULT_TITLE = 'New Project';
/** Numbers a new project's name when a recent draft already has it. */
async function numberTitle() {
  const id = draftId.current;
  // The project just left may still be on its way into the list.
  await saveDrafts();
  const taken = (await listDrafts()).filter((d) => d.id !== id).map((d) => d.name);
  if (draftId.current === id && title.peek() === DEFAULT_TITLE) title.value = freeName(DEFAULT_TITLE, taken);
}

export function ensureProject(): VideoProject {
  if (!history.peek()) {
    history.reset(newProject());
    title.value = DEFAULT_TITLE;
    void numberTitle().catch((e) => console.warn('drafts', e));
  }
  return history.peek()!;
}

export function edit(fn: (p: VideoProject) => VideoProject, key?: string) {
  history.commit(fn(ensureProject()), key);
}
export const patchSelected = (patch: Partial<Clip>, key?: string) => {
  const id = selectedId.peek();
  if (id) edit((p) => patchClip(p, id, patch), key && `${key}-${id}`);
};

/** Files still being imported, the current one first. `ratio` is known only while converting. */
export const importing = signal<{ names: string[]; ratio: number | null } | null>(null);

export type MediaFile = { blob: Blob; name: string };
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|avif|svg|pgm)$/i;

export async function importFile(f: MediaFile, onConvert?: (ratio: number) => void, abort?: AbortSignal): Promise<Asset> {
  const isImage = f.blob.type.startsWith('image/') || IMAGE.test(f.name);
  if (isImage) return (await importGif(f.blob, f.name)) ?? importImage(f.blob, f.name);
  return importMedia(f.blob, f.name, onConvert, abort);
}

/** Puts an asset in the bin and, unless told otherwise, on the timeline. */
export function addAsset(a: Asset, at: number | 'end' | null = 'end', trackId?: string) {
  edit((p) => {
    const next = p.media.includes(a.id) ? p : { ...frameFor(p, a), media: [...p.media, a.id] };
    if (at === null) return next;
    const clip = clipFromAsset(a);
    selectedId.value = clip.id;
    return insertClip(next, clip, at, trackId);
  });
}

export function toProject(): ProjectFile | null {
  const doc = history.peek();
  if (!doc) return null;
  const assets = usedMedia(doc).flatMap((id) => {
    const a = getAsset(id);
    return a ? [{ meta: toMeta(a), blob: a.blob }] : [];
  });
  return { kind: 'video', name: title.peek(), doc, assets };
}

export async function loadProject(p: ProjectFile, draft = uid()) {
  for (const { meta, blob } of p.assets) {
    if (meta.kind === 'image') await registerImage({ ...meta, blob });
    else {
      putAsset({ ...meta, blob });
      void buildViews(meta.id);
    }
  }
  selectedId.value = null;
  copied.current = null;
  time.value = 0;
  draftId.current = draft;
  history.reset(p.doc as VideoProject);
  title.value = p.name;
}

export function startNew() {
  draftId.current = uid();
  selectedId.value = null;
  copied.current = null;
  time.value = 0;
  history.reset(null);
}
