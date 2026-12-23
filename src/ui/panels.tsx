import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, RotateCcw } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { getBitmap } from '../engine/assets';
import { ADJUST_KEYS, type Adjust, type AdjustKey, NEUTRAL, PRESETS, type Preset, isNeutral } from '../engine/color';
import { applyColor, backendEpoch } from '../engine/gpu';
import { FONTS, type TextStyle } from '../engine/text';
import { lang, t } from '../lib/i18n';
import { ctx2d, makeCanvas } from '../lib/util';
import { Button, Check, ColorField, Section, Segmented, Select, Slider, Toggle } from './kit';

const labels: Record<AdjustKey, [string, string]> = {
  exposure: ['曝光', 'Exposure'], brightness: ['亮度', 'Brightness'], contrast: ['對比', 'Contrast'],
  highlights: ['亮部', 'Highlights'], shadows: ['暗部', 'Shadows'], saturation: ['飽和度', 'Saturation'],
  vibrance: ['自然飽和度', 'Vibrance'], temperature: ['色溫', 'Temperature'], tint: ['色調', 'Tint'],
  hue: ['色相', 'Hue'], sepia: ['懷舊', 'Sepia'], fade: ['褪色', 'Fade'], vignette: ['暗角', 'Vignette'],
};
const groups: { zh: string; en: string; keys: AdjustKey[] }[] = [
  { zh: '光線', en: 'Light', keys: ['brightness', 'contrast', 'exposure', 'highlights', 'shadows'] },
  { zh: '色彩', en: 'Colour', keys: ['saturation', 'vibrance', 'temperature', 'tint', 'hue'] },
  { zh: '效果', en: 'Effects', keys: ['sepia', 'fade', 'vignette'] },
];

export function AdjustPanel({ value, onChange, sample }: {
  value: Adjust;
  /** `key` groups a continuous drag into one undo step. */
  onChange: (a: Adjust, key: string) => void;
  /** A small picture for the filter previews. */
  sample: HTMLCanvasElement | null;
}) {
  const active = PRESETS.find((p) => ADJUST_KEYS.every((k) => (p.adjust[k] ?? 0) === value[k]));
  return (
    <>
      <Section title={t('濾鏡', 'Filters')} action={<Button small variant="ghost" icon={RotateCcw} title={t('重設調整', 'Reset adjustments')} disabled={isNeutral(value)} onClick={() => onChange(NEUTRAL, 'reset')} />}>
        <div class="presets">
          {PRESETS.map((p) => (
            <button type="button" key={p.id} class={active === p ? 'on' : ''} data-testid={`preset-${p.id}`} aria-pressed={active === p}
              onClick={() => onChange({ ...NEUTRAL, ...p.adjust }, `preset-${p.id}`)}>
              <PresetThumb preset={p} sample={sample} />
              <span>{lang.value === 'zh' ? p.zh : p.en}</span>
            </button>
          ))}
        </div>
      </Section>
      {groups.map((g) => (
        <Section key={g.en} title={t(g.zh, g.en)}>
          {g.keys.map((k) => (
            <Slider key={k} label={t(...labels[k])} value={value[k]} testId={`adjust-${k}`}
              min={k === 'hue' ? -180 : ['sepia', 'fade', 'vignette'].includes(k) ? 0 : -100} max={k === 'hue' ? 180 : 100}
              onInput={(v) => onChange({ ...value, [k]: v }, `adjust-${k}`)} />
          ))}
        </Section>
      ))}
    </>
  );
}

function PresetThumb({ preset, sample }: { preset: Preset; sample: HTMLCanvasElement | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const epoch = backendEpoch.value;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = ctx2d(c);
    if (!sample) {
      ctx.clearRect(0, 0, c.width, c.height);
      return;
    }
    const { image, w, h } = applyColor(sample, { ...NEUTRAL, ...preset.adjust });
    ctx.drawImage(image, 0, 0, w, h, 0, 0, c.width, c.height);
  }, [sample, preset, epoch]);
  return <canvas ref={ref} width={112} height={76} />;
}

const samples = new Map<string, HTMLCanvasElement>();
/** A small centre crop of any image, cached by key. */
export function sampleOf(key: string, src: CanvasImageSource & { width: number; height: number } | null | undefined): HTMLCanvasElement | null {
  const hit = samples.get(key);
  if (hit) return hit;
  if (!src?.width) return null;
  const c = makeCanvas(112, 76);
  const k = Math.max(c.width / src.width, c.height / src.height);
  ctx2d(c).drawImage(src, (c.width - src.width * k) / 2, (c.height - src.height * k) / 2, src.width * k, src.height * k);
  samples.set(key, c);
  if (samples.size > 40) samples.delete(samples.keys().next().value!);
  return c;
}
export const sampleOfAsset = (id: string) => sampleOf(id, getBitmap(id));

export function TextPanel({ style, onChange, maxSize, autoFocus, onFocused }: {
  style: TextStyle; onChange: (p: Partial<TextStyle>, key?: string) => void; maxSize: number; autoFocus?: boolean; onFocused?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    ref.current?.focus();
    ref.current?.select();
    onFocused?.();
  }, [autoFocus]);
  return (
    <>
      <Section title={t('文字', 'Text')}>
        <textarea ref={ref} rows={3} value={style.text} aria-label={t('文字內容', 'Text content')} data-testid="text-content"
          onInput={(e) => onChange({ text: (e.target as HTMLTextAreaElement).value }, 'text')} />
        <Select label={t('字型', 'Font')} value={style.font} options={FONTS.map((f) => ({ value: f.value, label: lang.value === 'zh' ? f.zh : f.en }))} onChange={(font) => onChange({ font })} />
        <Slider label={t('大小', 'Size')} value={style.size} min={8} max={maxSize} reset={Math.round(maxSize / 8)} onInput={(size) => onChange({ size }, 'size')} />
        <Slider label={t('行距', 'Line spacing')} value={style.lineHeight} min={0.8} max={2.5} step={0.05} reset={1.3} onInput={(lineHeight) => onChange({ lineHeight }, 'lh')} />
        <div class="row">
          <Toggle icon={Bold} label={t('粗體', 'Bold')} active={style.bold} onClick={() => onChange({ bold: !style.bold })} />
          <Toggle icon={Italic} label={t('斜體', 'Italic')} active={style.italic} onClick={() => onChange({ italic: !style.italic })} />
          <Segmented label={t('對齊', 'Alignment')} value={style.align} onChange={(align) => onChange({ align })} options={[
            { value: 'left', label: t('靠左', 'Left'), icon: AlignLeft }, { value: 'center', label: t('置中', 'Centre'), icon: AlignCenter }, { value: 'right', label: t('靠右', 'Right'), icon: AlignRight },
          ]} />
        </div>
      </Section>
      <Section title={t('樣式', 'Style')}>
        <ColorField label={t('文字顏色', 'Text colour')} value={style.color} onChange={(c) => onChange({ color: c! }, 'color')} testId="text-color" />
        <ColorField label={t('背景', 'Background')} value={style.bgColor} nullable onChange={(bgColor) => onChange({ bgColor }, 'bg')} />
        <ColorField label={t('外框顏色', 'Outline colour')} value={style.strokeColor} onChange={(c) => onChange({ strokeColor: c! }, 'sc')} />
        <Slider label={t('外框粗細', 'Outline width')} value={style.strokeWidth} min={0} max={Math.max(4, Math.round(style.size / 3))} onInput={(strokeWidth) => onChange({ strokeWidth }, 'sw')} />
        <Check label={t('陰影', 'Shadow')} value={style.shadow} onChange={(shadow) => onChange({ shadow })} />
      </Section>
    </>
  );
}
