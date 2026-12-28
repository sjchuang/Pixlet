import { AudioLines, FlipHorizontal2, FlipVertical2, Maximize, RotateCcw } from 'lucide-preact';
import { useEffect, useState } from 'preact/hooks';
import { assetViews, getAsset } from '../engine/assets';
import { t } from '../lib/i18n';
import { clamp } from '../lib/util';
import { Button, ColorField, NumberField, Section, Segmented, Select, Slider } from '../ui/kit';
import { AdjustPanel, TextPanel, sampleOf, sampleOfAsset } from '../ui/panels';
import { canDetach, changeSpeed, detachSelected, styleAllText } from './actions';
import { ASPECTS, type Clip, DEFAULT_VISUAL, type Picture, type SoundClip, type Transition, type VideoClip, type VisualClip, hasSound, isPicture, isVisual } from './model';
import { MAX_FRAME, MAX_SPEED, MIN_FRAME, MIN_SPEED, frameSize } from './ops';
import { edit, editingText, history, inspectorTab, patchSelected, selected } from './store';

type Tab = typeof inspectorTab.value;

export function Inspector() {
  const s = selected.value;
  if (!s) return <FramePanel />;
  const c = s.clip;
  if (c.type === 'audio') return <div class="props"><AudioPanel clip={c} /><SpeedPanel clip={c} /></div>;
  const tabs: { value: Tab; label: string }[] = [
    { value: 'basic', label: c.type === 'text' ? t('文字', 'Text') : t('基本', 'Basic') },
    ...(isPicture(c) ? [{ value: 'color' as const, label: t('調色', 'Colour') }] : []),
    ...(hasSound(c) && getAsset(c.assetId)?.hasAudio ? [{ value: 'audio' as const, label: t('音訊', 'Audio') }] : []),
    ...(isVisual(c) ? [{ value: 'trans' as const, label: t('轉場', 'Transition') }] : []),
  ];
  const at = tabs.some((x) => x.value === inspectorTab.value) ? inspectorTab.value : tabs[0].value;
  return (
    <div class="props">
      <div class="inspector-tabs"><Segmented label={t('屬性', 'Properties')} value={at} options={tabs} onChange={(v) => (inspectorTab.value = v)} /></div>
      {at === 'basic' && (
        <>
          {c.type === 'text' && (
            <>
              <TextPanel style={c.style} maxSize={400} autoFocus={editingText.value === c.id} onFocused={() => (editingText.value = null)} onChange={(p, key) => patchSelected({ style: { ...c.style, ...p }, ...(p.text !== undefined ? { name: p.text } : {}) }, key)} />
              <Section><Button onClick={() => styleAllText(c)} testId="style-all">{t('將樣式套用到所有文字', 'Apply this style to all text')}</Button></Section>
            </>
          )}
          {hasSound(c) && <SpeedPanel clip={c} />}
          {isVisual(c) && <TransformPanel clip={c} />}
          {isPicture(c) && <CropPanel clip={c} />}
          <TimingPanel clip={c} />
        </>
      )}
      {at === 'color' && isPicture(c) && <ColorTab clip={c} />}
      {at === 'audio' && hasSound(c) && <AudioPanel clip={c} />}
      {at === 'trans' && isVisual(c) && <TransitionPanel clip={c} />}
    </div>
  );
}

function AudioPanel({ clip: c }: { clip: SoundClip }) {
  return (
    <Section title={t('音訊', 'Audio')}>
      <Slider label={t('音量', 'Volume')} value={Math.round(c.volume * 100)} min={0} max={200} reset={100} unit="%" onInput={(v) => patchSelected({ volume: v / 100 }, 'volume')} testId="volume" />
      <Slider label={t('淡入', 'Fade in')} value={c.fadeIn} min={0} max={Math.min(10, c.duration)} step={0.1} unit="s" onInput={(fadeIn) => patchSelected({ fadeIn }, 'fadeIn')} testId="fade-in" />
      <Slider label={t('淡出', 'Fade out')} value={c.fadeOut} min={0} max={Math.min(10, c.duration)} step={0.1} unit="s" onInput={(fadeOut) => patchSelected({ fadeOut }, 'fadeOut')} testId="fade-out" />
      {c.type === 'video' && <Button icon={AudioLines} disabled={!canDetach()} onClick={detachSelected}>{t('分離到音訊軌', 'Detach to an audio track')}</Button>}
    </Section>
  );
}

function FramePanel() {
  const p = history.value;
  if (!p) return null;
  const size = (width: number, height: number) => edit((q) => ({ ...q, ...frameSize(width, height) }));
  const source = p.tracks.filter((x) => x.kind === 'video').reverse().flatMap((x) => x.clips).filter(isPicture).map((c) => getAsset(c.assetId)).find((a) => a?.width);
  const label = ASPECTS.find((a) => Math.abs(a.w / a.h - p.width / p.height) < 0.01)?.label ?? '';
  return (
    <div class="props">
      <Section title={t('畫面', 'Frame')}>
        <div class="chips" data-testid="aspects">
          {ASPECTS.map((a) => <button type="button" key={a.label} class={a.label === label ? 'on' : ''} onClick={() => size(a.w, a.h)}>{a.label}</button>)}
        </div>
        <NumberField label={t('寬度', 'Width')} value={p.width} min={MIN_FRAME} max={MAX_FRAME} step={2} testId="frame-w" onChange={(w) => size(w, p.height)} />
        <NumberField label={t('高度', 'Height')} value={p.height} min={MIN_FRAME} max={MAX_FRAME} step={2} testId="frame-h" onChange={(h) => size(p.width, h)} />
        {source && <Button onClick={() => size(source.width, source.height)} testId="frame-source">{t(`使用素材尺寸 ${source.width} × ${source.height}`, `Use the clip's size, ${source.width} × ${source.height}`)}</Button>}
        <ColorField label={t('底色', 'Backdrop')} value={p.background === 'transparent' ? null : p.background} nullable onChange={(c) => edit((q) => ({ ...q, background: c ?? 'transparent' }), 'bg')} />
        {p.background === 'transparent' && <p class="hint">{t('透明只會保留在 GIF 和截圖，MP4 與 WebM 會變成黑色。', 'Only GIFs and screenshots stay transparent. MP4 and WebM turn black.')}</p>}
      </Section>
      <Section><p class="hint">{t('選取時間軸上的片段，就能在這裡調整。', 'Select a clip on the timeline to edit it here.')}</p></Section>
    </div>
  );
}

const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4, 8, 16];
function SpeedPanel({ clip }: { clip: Extract<Clip, { speed: number }> }) {
  return (
    <Section title={t('播放速度', 'Speed')}>
      <div class="chips">{SPEEDS.map((s) => <button type="button" key={s} class={Math.abs(clip.speed - s) < 0.005 ? 'on' : ''} onClick={() => changeSpeed(clip.id, s)} data-testid={`speed-${s}`}>{s}×</button>)}</div>
      <Slider label={t('倍率', 'Rate')} value={clip.speed} min={MIN_SPEED} max={MAX_SPEED} step={0.05} reset={1} unit="×" onInput={(v) => changeSpeed(clip.id, v)} />
      {getAsset(clip.assetId)?.hasAudio && <p class="hint">{t('聲音會跟著變速，音高保持不變。', 'Sound follows the speed and keeps its pitch.')}</p>}
    </Section>
  );
}

function TransformPanel({ clip: c }: { clip: VisualClip }) {
  const { x, y, scale, rotation, opacity } = DEFAULT_VISUAL;
  return (
    <Section title={t('位置與大小', 'Position and size')} action={<Button small variant="ghost" icon={RotateCcw} title={t('重設', 'Reset')} onClick={() => patchSelected({ x, scale, rotation, opacity, ...(c.type === 'text' ? {} : { y }) })} />}>
      {isPicture(c) && (
        <div class="row even">
          <Button icon={Maximize} title={c.fit === 'cover' ? t('完整顯示', 'Fit inside the frame') : t('填滿畫面', 'Fill the frame')} onClick={() => patchSelected({ fit: c.fit === 'cover' ? 'contain' : 'cover' })} testId="fit-toggle">{c.fit === 'cover' ? t('完整顯示', 'Fit') : t('填滿', 'Fill')}</Button>
          <Button icon={FlipVertical2} title={t('水平翻轉', 'Flip horizontally')} onClick={() => patchSelected({ flipX: !c.flipX })} />
          <Button icon={FlipHorizontal2} title={t('垂直翻轉', 'Flip vertically')} onClick={() => patchSelected({ flipY: !c.flipY })} />
        </div>
      )}
      <Slider label={t('縮放', 'Scale')} value={Math.round(c.scale * 100)} min={5} max={400} reset={100} unit="%" onInput={(v) => patchSelected({ scale: v / 100 }, 'scale')} testId="scale" />
      <Slider label={t('水平位置', 'Horizontal')} value={Math.round(c.x * 100)} min={-100} max={100} onInput={(v) => patchSelected({ x: v / 100 }, 'x')} />
      <Slider label={t('垂直位置', 'Vertical')} value={Math.round(c.y * 100)} min={-100} max={100} onInput={(v) => patchSelected({ y: v / 100 }, 'y')} />
      <Slider label={t('旋轉', 'Rotation')} value={c.rotation} min={-180} max={180} unit="°" onInput={(v) => patchSelected({ rotation: v }, 'rot')} />
      <Slider label={t('不透明度', 'Opacity')} value={Math.round(c.opacity * 100)} min={0} max={100} reset={100} unit="%" onInput={(v) => patchSelected({ opacity: v / 100 }, 'opacity')} />
    </Section>
  );
}

function CropPanel({ clip: c }: { clip: Extract<Clip, Picture> }) {
  const sides: { k: keyof Picture['crop']; other: keyof Picture['crop']; label: string }[] = [
    { k: 'l', other: 'r', label: t('左', 'Left') }, { k: 'r', other: 'l', label: t('右', 'Right') }, { k: 't', other: 'b', label: t('上', 'Top') }, { k: 'b', other: 't', label: t('下', 'Bottom') },
  ];
  return (
    <Section title={t('裁切畫面', 'Crop the picture')}>
      {sides.map(({ k, other, label }) => (
        <Slider key={k} label={label} value={Math.round(c.crop[k] * 100)} min={0} max={90} unit="%" testId={`crop-${k}`}
          onInput={(v) => patchSelected({ crop: { ...c.crop, [k]: clamp(v / 100, 0, 0.95 - c.crop[other]) } }, `crop-${k}`)} />
      ))}
    </Section>
  );
}

function TimingPanel({ clip: c }: { clip: Clip }) {
  if (c.type !== 'image' && c.type !== 'text') return null;
  return (
    <Section title={t('時間', 'Timing')}>
      <p class="hint">{t(`長度 ${c.duration.toFixed(2)} 秒。拖曳時間軸上片段的兩端可以調整。`, `${c.duration.toFixed(2)} s long. Drag the clip's ends on the timeline to change it.`)}</p>
    </Section>
  );
}

function ColorTab({ clip: c }: { clip: Extract<Clip, Picture> }) {
  const strip = assetViews.value[c.assetId]?.strip;
  const at = strip && c.type === 'video' ? clamp(Math.floor((c as VideoClip).inPoint / strip.interval), 0, strip.frames.length - 1) : 0;
  const sample = c.type === 'image' ? sampleOfAsset(c.assetId) : sampleOf(`${c.assetId}#${at}`, strip?.frames[at]);
  return <AdjustPanel value={c.adjust} sample={sample} onChange={(adjust, key) => patchSelected({ adjust }, key)} />;
}

const TRANS_LABEL: Record<Transition['type'], [string, string]> = {
  fade: ['淡化', 'Fade'], dip: ['經過黑畫面', 'Dip to black'], 'slide-left': ['向左滑', 'Slide left'], 'slide-right': ['向右滑', 'Slide right'],
  'slide-up': ['向上滑', 'Slide up'], wipe: ['擦除', 'Wipe'], iris: ['圓形展開', 'Iris'], zoom: ['縮放', 'Zoom'],
};

function TransitionPanel({ clip }: { clip: VisualClip }) {
  const row = (key: 'transIn' | 'transOut', title: string) => <TransitionRow key={key} title={title} value={clip[key]} max={Math.min(5, clip.duration)} testId={key} onChange={(v, k) => patchSelected({ [key]: v }, k && `${key}-${k}`)} />;
  return (
    <>
      {row('transIn', t('進場', 'Entrance'))}
      {row('transOut', t('出場', 'Exit'))}
      <Section><p class="hint">{t('片段緊接著前一段時，進場會變成兩段之間的轉場。', 'When a clip follows another directly, its entrance becomes the transition between them.')}</p></Section>
    </>
  );
}

function TransitionRow({ title, value, max, onChange, testId }: { title: string; value: Transition | null; max: number; onChange: (v: Transition | null, key?: string) => void; testId: string }) {
  const [last, setLast] = useState(1);
  useEffect(() => {
    if (value) setLast(value.duration);
  }, [value]);
  return (
    <Section title={title}>
      <Select label={t('效果', 'Effect')} value={value?.type ?? 'none'} testId={testId} onChange={(v) => onChange(v === 'none' ? null : { type: v, duration: Math.min(last, max) })}
        options={[{ value: 'none' as const, label: t('無', 'None') }, ...(Object.keys(TRANS_LABEL) as Transition['type'][]).map((k) => ({ value: k, label: t(...TRANS_LABEL[k]) }))]} />
      {value && <Slider label={t('長度', 'Length')} value={value.duration} min={0.1} max={max} step={0.1} reset={1} unit="s" onInput={(duration) => onChange({ ...value, duration }, 'len')} />}
    </Section>
  );
}
