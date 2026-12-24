import { signal } from '@preact/signals';
import { X, type LucideIcon } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import { clamp, uid } from '../lib/util';

export function Button({ children, icon: Icon, variant = 'plain', title, onClick, disabled, small, testId }: {
  children?: ComponentChildren; icon?: LucideIcon; variant?: 'plain' | 'primary' | 'ghost' | 'danger';
  title?: string; onClick?: (e: MouseEvent) => void; disabled?: boolean; small?: boolean; testId?: string;
}) {
  return (
    <button type="button" class={`btn ${variant} ${small ? 'small' : ''} ${children ? '' : 'icon-only'}`} title={title}
      aria-label={children ? undefined : title} onClick={onClick} disabled={disabled} data-testid={testId}>
      {Icon && <Icon size={small ? 15 : 17} strokeWidth={1.8} />}
      {children}
    </button>
  );
}

export function Toggle({ icon: Icon, label, active, onClick, testId }: { icon: LucideIcon; label: string; active: boolean; onClick: () => void; testId?: string }) {
  return (
    <button type="button" class={`btn ghost icon-only ${active ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={active} onClick={onClick} data-testid={testId}>
      <Icon size={17} strokeWidth={1.8} />
    </button>
  );
}

export function Slider({ label, value, min, max, step = 1, onInput, reset = 0, unit = '', testId }: {
  label: string; value: number; min: number; max: number; step?: number; onInput: (v: number) => void; reset?: number; unit?: string; testId?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const zero = clamp(reset, min, max);
  const pct = (v: number) => ((clamp(v, min, max) - min) / (max - min)) * 100;
  const [a, b] = [pct(zero), pct(value)].sort((x, y) => x - y);
  const commit = () => {
    const n = Number(draft);
    if (draft !== null && draft.trim() && Number.isFinite(n)) onInput(clamp(n, min, max));
    setDraft(null);
  };
  return (
    <div class="slider">
      <span class="slider-label" title={t('按兩下重設', 'Double-click to reset')} onDblClick={() => onInput(reset)}>{label}</span>
      <input class="slider-value" aria-label={`${label} ${t('數值', 'value')}`} value={draft ?? value.toFixed(digits) + unit}
        onFocus={(e) => { setDraft(value.toFixed(digits)); requestAnimationFrame(() => (e.target as HTMLInputElement).select()); }}
        onInput={(e) => setDraft((e.target as HTMLInputElement).value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }} />
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} data-testid={testId}
        style={{ '--a': `${a}%`, '--b': `${b}%` }} onDblClick={() => onInput(reset)}
        onInput={(e) => onInput(Number((e.target as HTMLInputElement).value))} />
    </div>
  );
}

export function NumberField({ label, value, min = 1, max = 16384, step = 1, onChange, testId }: {
  label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; testId?: string;
}) {
  return (
    <label class="field">
      <span>{label}</span>
      <input type="number" min={min} max={max} step={step} value={Math.round(value)} data-testid={testId}
        onChange={(e) => {
          const el = e.target as HTMLInputElement;
          const typed = el.value ? Number(el.value) : NaN;
          const v = Number.isFinite(typed) ? clamp(Math.round(typed / step) * step, min, max) : Math.round(value);
          // Written back here, because nothing re-renders when the corrected number equals the old one.
          el.value = String(v);
          if (v !== value) onChange(v);
        }} />
    </label>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange, testId }: {
  label?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; testId?: string;
}) {
  return (
    <label class="field">
      {label && <span>{label}</span>}
      <select value={String(value)} aria-label={label} data-testid={testId}
        onChange={(e) => { const o = options.find((x) => String(x.value) === (e.target as HTMLSelectElement).value); if (o) onChange(o.value); }}>
        {options.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string; icon?: LucideIcon }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div class="segmented" role="group" aria-label={label}>
      {options.map(({ value: v, label: l, icon: Icon }) => (
        <button type="button" key={v} class={v === value ? 'on' : ''} aria-pressed={v === value} title={l} onClick={() => onChange(v)}>
          {Icon ? <Icon size={16} strokeWidth={1.8} aria-label={l} /> : l}
        </button>
      ))}
    </div>
  );
}

/** Colour well; `nullable` adds an on/off switch for optional fills. */
export function ColorField({ label, value, onChange, nullable, fallback = '#000000', testId }: {
  label: string; value: string | null; onChange: (v: string | null) => void; nullable?: boolean; fallback?: string; testId?: string;
}) {
  const last = useRef(value ?? fallback);
  if (value) last.current = value;
  return (
    <div class="field color">
      <span>{label}</span>
      <div class="color-row">
        {nullable && <input type="checkbox" class="switch" aria-label={`${label} ${t('開關', 'on/off')}`} checked={value !== null} onChange={(e) => onChange((e.target as HTMLInputElement).checked ? last.current : null)} />}
        <input type="color" aria-label={label} value={(value ?? last.current).slice(0, 7)} disabled={value === null} data-testid={testId}
          onInput={(e) => onChange((e.target as HTMLInputElement).value)} />
      </div>
    </div>
  );
}

export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="field check">
      <span>{label}</span>
      <input type="checkbox" class="switch" checked={value} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
    </label>
  );
}

export function Section({ title, children, action }: { title?: string; children: ComponentChildren; action?: ComponentChildren }) {
  return (
    <section class="section">
      {title && <header><h3>{title}</h3>{action}</header>}
      {children}
    </section>
  );
}

export function Modal({ title, children, footer, onClose, wide }: {
  title: string; children: ComponentChildren; footer?: ComponentChildren; onClose: () => void; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} class={`modal ${wide ? 'wide' : ''}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => e.target === ref.current && onClose()}>
      <div class="modal-body">
        <header><h2>{title}</h2><Button icon={X} variant="ghost" title={t('關閉', 'Close')} onClick={onClose} /></header>
        <div class="modal-content">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  );
}

/* ---- notices ---- */

interface Notice {
  id: string;
  text: string;
  kind: 'info' | 'error';
}
const notices = signal<Notice[]>([]);
export function notify(text: string, kind: Notice['kind'] = 'info') {
  const id = uid();
  notices.value = [...notices.peek().slice(-3), { id, text, kind }];
  setTimeout(() => (notices.value = notices.peek().filter((n) => n.id !== id)), kind === 'error' ? 9000 : 4000);
}

interface Busy {
  label: string;
  /** Null shows an indeterminate bar. */
  ratio: number | null;
  cancel?: () => void;
}
export const busy = signal<Busy | null>(null);

/** True, with a word to the user, while an import, conversion or export is still running. */
export function isBusy(): boolean {
  if (busy.peek()) notify(t('目前的工作還沒完成，請稍候。', 'Please wait for the current task to finish.'));
  return !!busy.peek();
}

export function Overlays() {
  const b = busy.value;
  return (
    <>
      {b && (
        <div class="busy" role="status" data-testid="busy">
          <span>{b.label}{b.ratio !== null && ` ${Math.round(b.ratio * 100)}%`}</span>
          <div class={`bar ${b.ratio === null ? 'loop' : ''}`}><i style={{ width: b.ratio === null ? undefined : `${b.ratio * 100}%` }} /></div>
          {b.cancel && <Button small variant="ghost" onClick={b.cancel}>{t('取消', 'Cancel')}</Button>}
        </div>
      )}
      <div class="notices" aria-live="polite">
        {notices.value.map((n) => (
          <div key={n.id} class={`notice ${n.kind}`} role={n.kind === 'error' ? 'alert' : 'status'}>{n.text}</div>
        ))}
      </div>
    </>
  );
}

/** Turns internal error codes into something a person can act on. */
export function explain(e: unknown): string {
  const code = e instanceof Error ? e.message : String(e);
  switch (code) {
    case 'unsupported-image': return t('無法讀取這張圖片，格式不支援或檔案已損毀。', 'This picture could not be read. The format is unsupported or the file is damaged.');
    case 'image-too-large': return t('圖片太大，單邊上限是 16384 像素。', 'The picture is too large. The limit is 16384 pixels per side.');
    case 'unsupported-media': return t('無法讀取這個媒體檔，格式不支援或檔案已損毀。', 'This media file could not be read. The format is unsupported or the file is damaged.');
    case 'not-a-project': return t('這不是 Pixlet 專案檔。', 'This is not a Pixlet project file.');
    case 'damaged-project': return t('專案檔不完整或已損毀。', 'The project file is incomplete or damaged.');
    case 'newer-project': return t('這個專案由較新版本的 Pixlet 建立，請先更新。', 'This project was made with a newer version of Pixlet. Please update first.');
    default: return code;
  }
}
