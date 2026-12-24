export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function formatTime(seconds: number, withFraction = true): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  const sec = withFraction
    ? (Math.floor(rest * 100) / 100).toFixed(2).padStart(5, '0')
    : String(Math.floor(rest)).padStart(2, '0');
  return (h ? `${h}:` : '') + `${String(m).padStart(2, '0')}:${sec}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export const stripExt = (name: string) => name.replace(/\.[^.]+$/, '') || name;

/** The name itself, or the first of "name (1)", "name (2)"… that is not taken. */
export function freeName(name: string, taken: string[]): string {
  let free = name;
  for (let i = 1; taken.includes(free); i++) free = `${name} (${i})`;
  return free;
}

/** Local date and time, fit for a file name: 2026-12-24_10-16-12. */
export function timestamp(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
}

/** Lengths for an inline style, in pixels. Preact leaves bare numbers alone. */
export function px<K extends string>(lengths: Record<K, number>): Record<K, string> {
  return Object.fromEntries(Object.entries<number>(lengths).map(([k, v]) => [k, `${v}px`])) as Record<K, string>;
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
  const ctx = c.getContext('2d', opts);
  if (!ctx) throw new Error('Canvas 2D is unavailable');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

export function canvasToBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))), type, quality),
  );
}

export const isTyping = (e: Event) => {
  const el = e.target as HTMLElement | null;
  if (!el?.closest) return false;
  return !!el.closest('textarea, select, [contenteditable], input:not([type=range]):not([type=checkbox]):not([type=color])');
};

/** Tracks one pointer gesture to its end, wherever the pointer goes. */
export function dragGesture(
  e: PointerEvent,
  onMove: (dx: number, dy: number, ev: PointerEvent) => void,
  onEnd?: (moved: boolean, ev: PointerEvent) => void,
) {
  e.preventDefault();
  const { clientX, clientY, pointerId } = e;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const dx = ev.clientX - clientX;
    const dy = ev.clientY - clientY;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    onMove(dx, dy, ev);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    onEnd?.(moved, ev);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
