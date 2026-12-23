import type { AssetMeta } from '../engine/assets';

/**
 * A `.pixlet` file: magic, header length (uint32 LE), a JSON header, then each asset's bytes in
 * order. Assets are appended as Blobs and sliced on open, so large videos never pass through memory.
 */
export type ProjectKind = 'photo' | 'video';
export interface ProjectFile {
  kind: ProjectKind;
  name: string;
  doc: unknown;
  assets: { meta: AssetMeta; blob: Blob }[];
}
interface Header {
  version: number;
  kind: ProjectKind;
  name: string;
  doc: unknown;
  assets: { meta: AssetMeta; size: number; type: string }[];
}

const MAGIC = 'PIXLET01';
const VERSION = 1;
const MAX_HEADER = 64 * 1024 * 1024;

export function packProject(p: ProjectFile): Blob {
  const header: Header = {
    version: VERSION,
    kind: p.kind,
    name: p.name,
    doc: p.doc,
    assets: p.assets.map(({ meta, blob }) => ({ meta, size: blob.size, type: blob.type })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const len = new DataView(new ArrayBuffer(4));
  len.setUint32(0, json.byteLength, true);
  return new Blob([MAGIC, len.buffer, json, ...p.assets.map((a) => a.blob)], { type: 'application/x-pixlet' });
}

export async function unpackProject(file: Blob): Promise<ProjectFile> {
  const head = await file.slice(0, 12).arrayBuffer();
  if (head.byteLength < 12 || new TextDecoder().decode(head.slice(0, 8)) !== MAGIC) throw new Error('not-a-project');
  const len = new DataView(head).getUint32(8, true);
  if (len > MAX_HEADER || 12 + len > file.size) throw new Error('damaged-project');
  let header: Header;
  try {
    header = JSON.parse(await file.slice(12, 12 + len).text());
  } catch {
    throw new Error('damaged-project');
  }
  if (header.version > VERSION) throw new Error('newer-project');
  if ((header.kind !== 'photo' && header.kind !== 'video') || !header.doc || !Array.isArray(header.assets)) throw new Error('damaged-project');
  let at = 12 + len;
  const assets = header.assets.map(({ meta, size, type }) => {
    if (at + size > file.size) throw new Error('damaged-project');
    const blob = file.slice(at, at + size, type);
    at += size;
    return { meta, blob };
  });
  return { kind: header.kind, name: header.name, doc: header.doc, assets };
}
