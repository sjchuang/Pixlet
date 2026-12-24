import { screen } from '../app-state';
import { type Asset, getAsset } from '../engine/assets';
import { chooseSaveTarget, pickFiles } from '../lib/files';
import { t } from '../lib/i18n';
import { canvasToBlob, uid } from '../lib/util';
import { addPictures } from '../photo/store';
import { busy, explain, notify } from '../ui/kit';
import { type TextClip, clipEnd, isVisual, trackKindOf } from './model';
import { closeGaps, detachAudio, insertClip, newTrack, removeClip, setSpeed, splitClip, textClip, visibleAt } from './ops';
import { renderStill, time } from './player';
import { type Cue, parseSubtitles, toSrt } from './srt';
import { type MediaFile, addAsset, copied, edit, editingText, history, importFile, selected, selectedId, title } from './store';

export const MEDIA_ACCEPT = 'video/*,audio/*,image/*,.mkv,.avi,.flv,.wmv,.mov,.ts,.m4a,.flac';

export async function importFiles(files: MediaFile[], at: number | 'end' | null = 'end', trackId?: string): Promise<number> {
  let added = 0;
  for (const f of files) {
    const abort = new AbortController();
    try {
      busy.value = { label: t(`正在讀取 ${f.name}`, `Reading ${f.name}`), ratio: null };
      const a = await importFile(f, (ratio) => {
        busy.value = { label: t(`正在轉換 ${f.name}`, `Converting ${f.name}`), ratio: ratio || null, cancel: () => abort.abort() };
      }, abort.signal);
      addAsset(a, at, trackId);
      added++;
    } catch (e) {
      if (!abort.signal.aborted) {
        console.warn('import', e);
        notify(`${f.name}: ${explain(new Error('unsupported-media'))}`, 'error');
      }
    } finally {
      busy.value = null;
    }
  }
  return added;
}

export async function chooseMedia() {
  const files = await pickFiles(MEDIA_ACCEPT);
  return importFiles(files.map((f) => ({ blob: f, name: f.name })));
}

export const placeAsset = (a: Asset) => addAsset(a, 'end');

export function addText(style: Partial<TextClip['style']>, y: number, text = t('輸入文字', 'Your text')) {
  const c = textClip(text, time.peek(), style, y);
  edit((p) => insertClip(p, c, time.peek()));
  selectedId.value = c.id;
  editingText.value = c.id;
}

export function splitAtPlayhead() {
  const p = history.peek();
  if (!p) return;
  const at = time.peek();
  const sel = selectedId.peek();
  const own = sel ? splitClip(p, sel, at) : null;
  if (own) {
    history.commit(own.project);
    selectedId.value = own.right;
    return;
  }
  // Nothing useful selected: cut every clip under the playhead.
  let next = p;
  let right: string | null = null;
  for (const c of p.tracks.flatMap((x) => x.clips)) {
    const cut = splitClip(next, c.id, at);
    if (!cut) continue;
    next = cut.project;
    if (!right || c.type === 'video') right = cut.right;
  }
  if (!right) return notify(t('播放頭的位置沒有可以分割的片段。', 'There is no clip to split at the playhead.'));
  history.commit(next);
  selectedId.value = right;
}

export function deleteSelected(ripple = false) {
  const id = selectedId.peek();
  if (!id) return;
  edit((p) => removeClip(p, id, ripple));
  selectedId.value = null;
}

export function duplicateSelected() {
  const s = selected.peek();
  if (!s) return;
  const copy = { ...s.clip, id: uid() };
  edit((p) => insertClip(p, copy, s.clip.start + s.clip.duration, s.track.id));
  selectedId.value = copy.id;
}

export function copySelected() {
  const s = selected.peek();
  if (s) copied.current = { clip: s.clip, trackId: s.track.id };
}

/** Right after copying this does what Ctrl+D does: the copy follows the selected clip. With no clip of its kind selected, it goes to the playhead. */
export function pasteCopied() {
  const from = copied.current;
  if (!from) return;
  const s = selected.peek();
  const after = s?.track.kind === trackKindOf(from.clip) ? s : null;
  const copy = { ...from.clip, id: uid() };
  edit((p) => insertClip(p, copy, after ? clipEnd(after.clip) : time.peek(), after?.track.id ?? from.trackId));
  selectedId.value = copy.id;
}

export const detachSelected = () => {
  const s = selected.peek();
  if (s?.clip.type === 'video') edit((p) => detachAudio(p, s.clip.id));
};
export const canDetach = () => {
  const c = selected.value?.clip;
  return c?.type === 'video' && c.volume > 0 && !!getAsset(c.assetId)?.hasAudio;
};
export const closeTrackGaps = (trackId: string) => edit((p) => closeGaps(p, trackId));
export const changeSpeed = (id: string, speed: number) => edit((p) => setSpeed(p, id, speed), `speed-${id}`);

/* ---- subtitles ---- */

export const SUBTITLE = { size: 52, bold: true, strokeWidth: 8, strokeColor: '#000000' };

export async function importSubtitles() {
  const [f] = await pickFiles('.srt,.vtt', false);
  if (!f) return;
  const cues = parseSubtitles(await readText(f));
  if (!cues.length) return notify(t('檔案裡沒有可用的字幕。', 'No usable subtitles in that file.'), 'error');
  addCues(cues);
  notify(t(`已匯入 ${cues.length} 句字幕`, `Imported ${cues.length} subtitles`));
}

/** Older Taiwanese subtitle files are often Big5 rather than UTF-8. */
async function readText(f: Blob): Promise<string> {
  const bytes = await f.arrayBuffer();
  const head = new Uint8Array(bytes.slice(0, 2));
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('big5').decode(bytes);
  }
}

export function addCues(cues: Cue[]) {
  const track = newTrack('text');
  track.clips = cues.map((c, i) => {
    const next = cues[i + 1]?.start ?? Infinity;
    return textClip(c.text, c.start, SUBTITLE, 0.38, Math.max(0.1, Math.min(c.end, next) - c.start));
  });
  edit((p) => ({ ...p, tracks: [track, ...p.tracks.filter((x) => x.kind !== 'text' || x.clips.length)] }));
}

export async function exportSubtitles() {
  const cues = textClips().map((c) => ({ start: c.start, end: c.start + c.duration, text: c.style.text }));
  const target = await chooseSaveTarget(title.peek() || 'subtitles', 'srt', 'application/x-subrip');
  if (!target) return;
  await target.write(new Blob([toSrt(cues)], { type: 'application/x-subrip' }));
  notify(t(`已匯出 ${target.name}`, `Exported ${target.name}`));
}

export const textClips = (): TextClip[] =>
  (history.value?.tracks ?? []).flatMap((x) => x.clips.filter((c): c is TextClip => c.type === 'text')).sort((a, b) => a.start - b.start);

export function styleAllText(from: TextClip) {
  const { text: _text, ...look } = from.style;
  edit((p) => ({
    ...p, tracks: p.tracks.map((x) => ({
      ...x, clips: x.clips.map((c) => (c.type === 'text' ? { ...c, x: from.x, y: from.y, scale: from.scale, rotation: from.rotation, opacity: from.opacity, style: { ...c.style, ...look } } : c)),
    })),
  }));
}

/* ---- snapshots ---- */

export async function snapshot(to: 'file' | 'photo') {
  const p = history.peek();
  if (!p) return;
  const name = `${title.peek() || 'pixlet'} ${time.peek().toFixed(2)}s`;
  try {
    if (to === 'file') {
      const target = await chooseSaveTarget(name, 'png', 'image/png');
      if (target) await target.write(await canvasToBlob(await renderStill(p, time.peek()), 'image/png'));
      return;
    }
    const blob = await canvasToBlob(await renderStill(p, time.peek()), 'image/png');
    const [error] = await addPictures([{ blob, name: `${name}.png` }], true);
    if (error) throw error;
    screen.value = 'photo';
  } catch (e) {
    notify(explain(e), 'error');
  }
}

/** The topmost visible clip whose box holds a point is what a click on the picture selects. */
export const visibleClips = () => {
  const p = history.value;
  return p ? visibleAt(p, time.value).map((v) => v.clip).filter(isVisual) : [];
};
