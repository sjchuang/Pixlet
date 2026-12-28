import { effect } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { screen } from '../app-state';
import { flushes, saveDraft } from '../lib/autosave';
import { isPicture } from '../lib/files';
import { t } from '../lib/i18n';
import type { ProjectFile } from '../lib/project-file';
import { PhotoEditor } from '../photo/PhotoEditor';
import * as photo from '../photo/store';
import { VideoEditor } from '../video/VideoEditor';
import { importFiles } from '../video/actions';
import * as video from '../video/store';
import { Home, openProjectFile } from './Home';
import { Overlays, explain, isBusy, notify } from './kit';

let warned = false;
/** Saves shortly after edits settle, and at once when the window is hidden or closed. */
function autosave(store: { history: { value: unknown }; title: { value: string }; draftId: { current: string }; toProject: () => ProjectFile | null }) {
  let timer = 0;
  let pending = false;
  let saving: Promise<boolean> = Promise.resolve(true);
  const flush = () => {
    clearTimeout(timer);
    if (pending) saving = save();
    return saving;
  };
  const save = async () => {
    pending = false;
    const p = store.toProject();
    if (!p || (p.kind === 'video' && !p.assets.length && !(p.doc as { tracks: { clips: unknown[] }[] }).tracks.some((x) => x.clips.length))) return true;
    try {
      await saveDraft(store.draftId.current, p);
      return true;
    } catch (e) {
      console.warn('autosave', e);
      if (warned) return false;
      warned = true;
      notify(t('無法自動保存，磁碟空間可能不足。請記得手動儲存專案檔。', 'Autosave failed, perhaps for lack of disk space. Please save a project file yourself.'), 'error');
      return false;
    }
  };
  flushes.push(flush);
  effect(() => {
    void store.history.value;
    void store.title.value;
    pending = true;
    clearTimeout(timer);
    timer = window.setTimeout(flush, 1000);
  });
  effect(() => {
    if (screen.value === 'home') void flush();
  });
  document.addEventListener('visibilitychange', () => document.hidden && void flush());
  window.addEventListener('pagehide', () => void flush());
}
export function startAutosave() {
  autosave(photo);
  autosave(video);
}

async function openDropped(files: File[]) {
  if (isBusy()) return;
  const project = files.find((f) => f.name.endsWith('.pixlet'));
  if (project) return openProjectFile(project);
  const named = files.map((f) => ({ blob: f as Blob, name: f.name }));
  const allPictures = files.every(isPicture);
  if (screen.peek() === 'video' || (screen.peek() === 'home' && !allPictures)) {
    if (screen.peek() === 'home') video.startNew();
    screen.value = 'video';
    await importFiles(named);
    return;
  }
  const pictures = named.filter((_, i) => isPicture(files[i]));
  if (!pictures.length) return notify(t('照片編輯器只能開啟圖片。', 'The photo editor only opens pictures.'), 'error');
  const errors = await photo.addPictures(pictures, screen.peek() === 'home');
  if (errors.length) notify(explain(errors[0]), 'error');
  if (errors.length < pictures.length) screen.value = 'photo';
}

export function App() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const isFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (isFiles(e)) { depth++; setOver(true); } };
    const leave = (e: DragEvent) => { if (isFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const move = (e: DragEvent) => { if (isFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (!isFiles(e)) return;
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) void openDropped([...e.dataTransfer!.files]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', move);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return (
    <>
      {screen.value === 'home' ? <Home /> : screen.value === 'photo' ? <PhotoEditor /> : <VideoEditor />}
      {over && <div class="drop-hint">{t('放開滑鼠即可加入', 'Drop to add')}</div>}
      <Overlays />
    </>
  );
}
