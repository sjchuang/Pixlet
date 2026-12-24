import type { AssetMeta } from '../engine/assets';
import type { ProjectFile, ProjectKind } from './project-file';

/** Keeps recent projects in IndexedDB, so closing the window or starting something new loses nothing. */
const KEEP = 8;
interface Saved {
  id: string;
  kind: ProjectKind;
  name: string;
  doc: unknown;
  assets: AssetMeta[];
  savedAt: number;
}

let db: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  return (db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('pixlet', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('projects', { keyPath: 'id' });
      r.result.createObjectStore('blobs');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export async function saveDraft(id: string, p: ProjectFile) {
  const d = await openDb();
  const tx = d.transaction(['projects', 'blobs'], 'readwrite');
  const finished = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  const projects = tx.objectStore('projects');
  const blobs = tx.objectStore('blobs');
  const saved: Saved = { id, kind: p.kind, name: p.name, doc: p.doc, assets: p.assets.map((a) => a.meta), savedAt: Date.now() };
  projects.put(saved);
  const [existing, all] = await Promise.all([done(blobs.getAllKeys()), done(projects.getAll() as IDBRequest<Saved[]>)]);
  for (const a of p.assets) if (!existing.includes(a.meta.id)) blobs.put(a.blob, a.meta.id);
  const kept = all.sort((a, b) => b.savedAt - a.savedAt).slice(0, KEEP);
  for (const old of all) if (!kept.includes(old)) projects.delete(old.id);
  const used = new Set(kept.flatMap((s) => s.assets.map((a) => a.id)));
  for (const k of existing) if (!used.has(k as string)) blobs.delete(k);
  await finished;
}

export interface Draft {
  id: string;
  kind: ProjectKind;
  name: string;
  savedAt: number;
}

export async function listDrafts(): Promise<Draft[]> {
  const d = await openDb();
  const all = await done(d.transaction('projects').objectStore('projects').getAll() as IDBRequest<Saved[]>);
  return all.map(({ id, kind, name, savedAt }) => ({ id, kind, name, savedAt })).sort((a, b) => b.savedAt - a.savedAt);
}

export async function loadDraft(id: string): Promise<ProjectFile | null> {
  const d = await openDb();
  const tx = d.transaction(['projects', 'blobs']);
  const s = await done(tx.objectStore('projects').get(id) as IDBRequest<Saved | undefined>);
  if (!s) return null;
  const blobs = tx.objectStore('blobs');
  const assets = await Promise.all(s.assets.map(async (meta) => ({ meta, blob: (await done(blobs.get(meta.id))) as Blob })));
  return { kind: s.kind, name: s.name, doc: s.doc, assets: assets.filter((a) => a.blob) };
}

export async function deleteDraft(id: string) {
  const d = await openDb();
  await done(d.transaction('projects', 'readwrite').objectStore('projects').delete(id));
}

/** Each editor's pending save, registered at start-up. */
export const flushes: (() => Promise<boolean>)[] = [];
/** Saves both editors' drafts now. False if either could not be saved. */
export const saveDrafts = async () => (await Promise.all(flushes.map((f) => f()))).every(Boolean);
