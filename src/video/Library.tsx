import { signal } from '@preact/signals';
import { AudioLines, Captions, Clapperboard, FileDown, FileUp, Plus, Trash2, Type } from 'lucide-preact';
import { assetViews, getAsset } from '../engine/assets';
import { t } from '../lib/i18n';
import { formatTime } from '../lib/util';
import { Button, busy, notify } from '../ui/kit';
import { SUBTITLE, addText, chooseMedia, exportSubtitles, importSubtitles, placeAsset, textClips } from './actions';
import type { TextClip } from './model';
import { patchClip, removeClip } from './ops';
import { player } from './player';
import { edit, history, importing, selectedId } from './store';
import { ASSET_MIME } from './Timeline';

type Tab = 'media' | 'text' | 'subtitles';
const tab = signal<Tab>('media');

const TABS = [
  { id: 'media' as const, icon: Clapperboard, zh: '媒體', en: 'Media' },
  { id: 'text' as const, icon: Type, zh: '文字', en: 'Text' },
  { id: 'subtitles' as const, icon: Captions, zh: '字幕', en: 'Subtitles' },
];

export function Library() {
  return (
    <>
      <nav class="rail" aria-label={t('素材', 'Library')}>
        {TABS.map((x) => (
          <button type="button" key={x.id} class={tab.value === x.id ? 'on' : ''} aria-pressed={tab.value === x.id} onClick={() => (tab.value = x.id)} data-testid={`tab-${x.id}`}>
            <x.icon size={19} strokeWidth={1.7} /><span>{t(x.zh, x.en)}</span>
          </button>
        ))}
      </nav>
      <div class="library">{tab.value === 'media' ? <Media /> : tab.value === 'text' ? <Texts /> : <Subtitles />}</div>
    </>
  );
}

function Media() {
  const p = history.value;
  const waiting = importing.value;
  const items = (p?.media ?? []).flatMap((id) => getAsset(id) ?? []);
  const remove = (id: string) => {
    if (p!.tracks.some((x) => x.clips.some((c) => 'assetId' in c && c.assetId === id))) {
      notify(t('時間軸還在使用這個素材，請先刪除片段。', 'The timeline still uses this file. Delete its clips first.'));
      return;
    }
    edit((q) => ({ ...q, media: q.media.filter((m) => m !== id) }));
  };
  return (
    <>
      <Button variant="primary" icon={Plus} disabled={!!busy.value} onClick={() => void chooseMedia()} testId="import-media">{waiting ? t('匯入中…', 'Importing…') : t('匯入媒體', 'Import media')}</Button>
      {!items.length && !waiting && <p class="hint">{t('支援影片、音樂和圖片。也可以直接拖放檔案進來。', 'Videos, music and pictures. You can also drop files here.')}</p>}
      <ul class="media-grid">
        {items.map((a) => (
          <li key={a.id} draggable onDragStart={(e) => { e.dataTransfer!.setData(ASSET_MIME, a.id); e.dataTransfer!.effectAllowed = 'copy'; }} data-testid="media-item">
            <button type="button" class="media-thumb" title={t('加入時間軸', 'Add to timeline')} onClick={() => placeAsset(a)}>
              {assetViews.value[a.id]?.thumb ? <img src={assetViews.value[a.id].thumb} alt="" draggable={false} /> : <AudioLines size={24} strokeWidth={1.4} />}
              {a.duration > 0 && <small>{formatTime(a.duration, false)}</small>}
              <i><Plus size={16} /></i>
              {assetViews.value[a.id]?.progress !== undefined && <Progress ratio={assetViews.value[a.id].progress!} label={t('準備預覽', 'Preparing')} />}
            </button>
            <div><span title={a.name}>{a.name}</span><Button small variant="ghost" icon={Trash2} title={t('移除素材', 'Remove')} onClick={() => remove(a.id)} /></div>
          </li>
        ))}
        {waiting?.names.map((name, i) => (
          <li key={`import-${i}`} data-testid="media-importing">
            <div class="media-thumb"><Progress ratio={i ? 0 : waiting.ratio} label={i ? t('等待中', 'Waiting') : t('匯入中', 'Importing')} /></div>
            <div><span title={name}>{name}</span></div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Progress({ ratio, label }: { ratio: number | null; label: string }) {
  return (
    <span class="media-progress">
      <em>{label}{ratio ? ` ${Math.round(ratio * 100)}%` : ''}</em>
      <span class={`bar ${ratio === null ? 'loop' : ''}`}><b style={{ width: ratio === null ? undefined : `${ratio * 100}%` }} /></span>
    </span>
  );
}

const LOOKS: { id: string; zh: string; en: string; y: number; style: Partial<TextClip['style']> }[] = [
  { id: 'title', zh: '大標題', en: 'Title', y: 0, style: { size: 130, bold: true } },
  { id: 'subtitle', zh: '副標題', en: 'Subtitle', y: 0.12, style: { size: 64 } },
  { id: 'caption', zh: '下方字幕', en: 'Caption', y: 0.38, style: SUBTITLE },
  { id: 'label', zh: '標籤', en: 'Label', y: 0.32, style: { size: 54, bold: true, bgColor: '#6d6af8' } },
  { id: 'note', zh: '註解', en: 'Note', y: -0.36, style: { size: 46, color: '#16181b', bgColor: '#ffffff' } },
  { id: 'glow', zh: '陰影標題', en: 'Shadow title', y: 0, style: { size: 110, bold: true, color: '#ffe08a', shadow: true } },
];

function Texts() {
  return (
    <>
      <p class="hint">{t('點一下，加到播放頭的位置。', 'Click to add at the playhead.')}</p>
      <div class="text-looks">
        {LOOKS.map((l) => (
          <button type="button" key={l.id} onClick={() => addText(l.style, l.y)} data-testid={`text-${l.id}`}>
            <span style={{
              fontFamily: 'inherit', fontWeight: l.style.bold ? 700 : 400, fontSize: `${Math.min(26, 10 + (l.style.size ?? 50) / 8)}px`, color: l.style.color ?? '#fff', background: l.style.bgColor ?? undefined,
              WebkitTextStroke: l.style.strokeWidth ? '3px #000' : undefined, paintOrder: 'stroke fill', textShadow: l.style.shadow ? '0 2px 5px #000' : undefined,
            }}>{t(l.zh, l.en)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function Subtitles() {
  const clips = textClips();
  return (
    <>
      <div class="row even">
        <Button icon={FileUp} onClick={() => void importSubtitles()} title={t('匯入 SRT 或 VTT', 'Import SRT or VTT')} testId="import-srt">{t('匯入', 'Import')}</Button>
        <Button icon={FileDown} disabled={!clips.length} onClick={() => void exportSubtitles()} title={t('匯出 SRT', 'Export SRT')} testId="export-srt">{t('匯出', 'Export')}</Button>
      </div>
      <Button variant="primary" icon={Plus} onClick={() => addText(SUBTITLE, 0.38)} testId="add-subtitle">{t('在播放頭加入字幕', 'Add at playhead')}</Button>
      <ul class="cues">
        {clips.map((c) => (
          <li key={c.id} class={selectedId.value === c.id ? 'on' : ''}>
            <button type="button" class="cue-time" onClick={() => { player.seek(c.start + 0.001); selectedId.value = c.id; }}>{formatTime(c.start)} – {formatTime(c.start + c.duration)}</button>
            <textarea rows={1} value={c.style.text} aria-label={t('字幕文字', 'Subtitle text')} onFocus={() => (selectedId.value = c.id)}
              onInput={(e) => { const text = (e.target as HTMLTextAreaElement).value; edit((p) => patchClip(p, c.id, { name: text, style: { ...c.style, text } }), `cue-${c.id}`); }} />
            <Button small variant="ghost" icon={Trash2} title={t('刪除', 'Delete')} onClick={() => edit((p) => removeClip(p, c.id))} />
          </li>
        ))}
      </ul>
    </>
  );
}
