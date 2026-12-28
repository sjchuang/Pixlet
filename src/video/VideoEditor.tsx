import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { chooseSaveTarget } from '../lib/files';
import { t } from '../lib/i18n';
import { formatBytes, isTyping } from '../lib/util';
import { Button, Modal, Select, busy, explain, notify } from '../ui/kit';
import { TopBar, saveProjectFile } from '../ui/TopBar';
import { copySelected, deleteSelected, duplicateSelected, pasteCopied, splitAtPlayhead } from './actions';
import { type ExportOptions, exportSizes, exportVideo, isGifProject, outputSize, videoBitrate } from './exporter';
import { Inspector } from './Inspector';
import { Library } from './Library';
import { FRAME, Preview } from './Preview';
import { Timeline } from './Timeline';
import { player, time } from './player';
import { duration, ensureProject, history, selectedId, title } from './store';

export function VideoEditor() {
  const exporting = useSignal(false);
  ensureProject();

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); void saveProjectFile('video'); return; }
      if (mod && k === 'e') { e.preventDefault(); if (duration.peek()) exporting.value = true; return; }
      if (isTyping(e)) return;
      const act: Record<string, () => void> = mod
        ? { z: () => (e.shiftKey ? history.redo() : history.undo()), y: () => history.redo(), d: duplicateSelected, c: copySelected, v: pasteCopied }
        : {
          ' ': () => player.toggle(), s: splitAtPlayhead, delete: () => deleteSelected(e.shiftKey), backspace: () => deleteSelected(e.shiftKey),
          home: () => player.seek(0), end: () => player.seek(duration.peek()), escape: () => (selectedId.value = null),
          arrowleft: () => player.seek(time.peek() - (e.shiftKey ? 1 : FRAME)), arrowright: () => player.seek(time.peek() + (e.shiftKey ? 1 : FRAME)),
        };
      // A focused slider keeps its own arrow keys.
      if (k.startsWith('arrow') && (e.target as HTMLElement).matches?.('input[type=range]')) return;
      const run = act[k];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  return (
    <div class="editor video">
      <TopBar kind="video" title={title} history={history} hasContent={duration.value > 0} onExport={() => { player.pause(); exporting.value = true; }} />
      <Library />
      <main class="workspace"><Preview /></main>
      <aside class="side"><Inspector /></aside>
      <Timeline />
      {exporting.value && <ExportDialog onClose={() => (exporting.value = false)} />}
    </div>
  );
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const p = history.value!;
  const own = Math.min(p.width, p.height);
  // A project made of GIFs goes back to GIF, with its own size and timing, unless told otherwise.
  const fromGif = isGifProject(p);
  const gifDefaults = fromGif ? { fps: 0, shortSide: own } : { fps: 12, shortSide: 360 };
  const o = useSignal<ExportOptions>({ format: 'mp4', shortSide: own, fps: 30, quality: 'balanced', ...(fromGif ? { format: 'gif', ...gifDefaults } : {}) });
  const set = (x: Partial<ExportOptions>) => (o.value = { ...o.peek(), ...x });
  const gif = o.value.format === 'gif';
  const { width, height } = outputSize(p, o.value.shortSide, o.value.format);
  const bytes = ((videoBitrate(width, height, o.value.fps, o.value.quality) + 192_000) / 8) * duration.value;

  const start = async () => {
    const opts = o.peek();
    const mime = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif' }[opts.format];
    const target = await chooseSaveTarget(title.peek() || 'pixlet', opts.format, mime);
    if (!target) return;
    onClose();
    const abort = new AbortController();
    const began = Date.now();
    const report = (stage: 'render' | 'convert', ratio: number) => {
      const label = stage === 'render' ? t('正在匯出影片', 'Exporting video') : t('正在用 FFmpeg 轉檔', 'Converting with FFmpeg');
      busy.value = { label, ratio, cancel: () => abort.abort() };
    };
    report('render', 0);
    try {
      const size = await exportVideo(p, opts, target, report, abort.signal);
      const s = Math.max(1, Math.round((Date.now() - began) / 1000));
      notify(t(`已匯出 ${target.name}（${formatBytes(size)}，花了 ${s} 秒）`, `Exported ${target.name} (${formatBytes(size)}, took ${s} s)`));
    } catch (e) {
      if (abort.signal.aborted) notify(t('已取消匯出', 'Export cancelled'));
      else {
        console.error(e);
        notify(t('匯出失敗：', 'Export failed: ') + explain(e), 'error');
      }
    } finally {
      busy.value = null;
    }
  };
  return (
    <Modal title={t('匯出影片', 'Export video')} onClose={onClose} footer={
      <><Button onClick={onClose}>{t('取消', 'Cancel')}</Button><Button variant="primary" onClick={() => void start()} disabled={!!busy.value} testId="do-export">{t('匯出', 'Export')}</Button></>
    }>
      <Select label={t('格式', 'Format')} value={o.value.format} testId="export-format" onChange={(format) => set({ format, ...(format === 'gif' ? gifDefaults : gif ? { fps: 30, shortSide: own } : {}) })} options={[
        { value: 'mp4', label: t('MP4（H.264，通用）', 'MP4 (H.264, plays everywhere)') }, { value: 'webm', label: t('WebM（VP9）', 'WebM (VP9)') }, { value: 'gif', label: t('GIF 動圖', 'Animated GIF') },
      ]} />
      <Select label={t('解析度', 'Resolution')} value={o.value.shortSide} testId="export-size" onChange={(shortSide) => set({ shortSide })}
        options={exportSizes(p, gif ? [240, 360, 480] : [360, 480, 720, 1080, 1440, 2160]).map((v) => ({ value: v, label: v === own ? t(`${p.width} × ${p.height}（影片尺寸）`, `${p.width} × ${p.height} (video size)`) : `${v}p` }))} />
      <Select label={t('影格率', 'Frame rate')} value={o.value.fps} testId="export-fps" onChange={(fps) => set({ fps })} options={(gif ? [...(fromGif ? [0] : []), 8, 12, 15, 20, 25] : [24, 25, 30, 50, 60]).map((v) => ({ value: v, label: v ? `${v} fps` : t('與原 GIF 相同', 'Same as the GIF') }))} />
      {!gif && <Select label={t('品質', 'Quality')} value={o.value.quality} onChange={(quality) => set({ quality })} options={[
        { value: 'small', label: t('檔案較小', 'Smaller file') }, { value: 'balanced', label: t('平衡', 'Balanced') }, { value: 'high', label: t('高品質', 'High quality') },
      ]} />}
      <p class="hint">{width} × {height}{!gif && `，${t('約', 'about')} ${formatBytes(bytes)}`}</p>
    </Modal>
  );
}
