import { makeCanvas } from '../lib/util';

export interface TextStyle {
  text: string;
  font: string;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  strokeColor: string;
  strokeWidth: number;
  /** Null draws no backdrop. */
  bgColor: string | null;
  shadow: boolean;
}

export const FONTS: { value: string; zh: string; en: string }[] = [
  { value: '"Noto Sans TC","Microsoft JhengHei","PingFang TC",system-ui,sans-serif', zh: '黑體', en: 'Sans' },
  { value: '"Noto Serif TC","PMingLiU","Songti TC",Georgia,serif', zh: '明體', en: 'Serif' },
  { value: '"DFKai-SB","BiauKai","Kaiti TC",cursive', zh: '楷體', en: 'Kai' },
  { value: 'Arial,Helvetica,"Microsoft JhengHei",sans-serif', zh: 'Arial', en: 'Arial' },
  { value: 'Georgia,"Times New Roman","PMingLiU",serif', zh: 'Georgia', en: 'Georgia' },
  { value: 'Impact,"Arial Black","Microsoft JhengHei",sans-serif', zh: 'Impact', en: 'Impact' },
  { value: 'Consolas,Menlo,"Courier New","Microsoft JhengHei",monospace', zh: '等寬', en: 'Mono' },
];

export const DEFAULT_TEXT: TextStyle = {
  text: '', font: FONTS[0].value, size: 48, color: '#ffffff', bold: false, italic: false, align: 'center',
  lineHeight: 1.3, strokeColor: '#000000', strokeWidth: 0, bgColor: null, shadow: false,
};

let measurer: CanvasRenderingContext2D | null = null;
const fontOf = (s: TextStyle) => `${s.italic ? 'italic ' : ''}${s.bold ? '700' : '400'} ${s.size}px ${s.font}`;

/** Splits into units that may wrap: Latin words keep together, CJK characters break anywhere. */
export function breakUnits(line: string): string[] {
  return line.match(/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u30ff][,.!?;:，。！？；：、」』）]*|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+\s*|\s+/g) ?? [];
}

export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (!maxWidth || measure(line) <= maxWidth) {
      out.push(line);
      continue;
    }
    let cur = '';
    for (const unit of breakUnits(line)) {
      if (cur && measure((cur + unit).trimEnd()) > maxWidth) {
        out.push(cur.trimEnd());
        cur = '';
      }
      cur += unit;
      // A single word wider than the box has to break inside.
      while (measure(cur.trimEnd()) > maxWidth && [...cur].length > 1) {
        const chars = [...cur];
        let n = chars.length - 1;
        while (n > 1 && measure(chars.slice(0, n).join('')) > maxWidth) n--;
        out.push(chars.slice(0, n).join(''));
        cur = chars.slice(n).join('');
      }
    }
    out.push(cur.trimEnd());
  }
  return out;
}

export interface TextLayout {
  lines: string[];
  w: number;
  h: number;
  lineH: number;
  pad: number;
}

export function layoutText(s: TextStyle, maxWidth = 0): TextLayout {
  measurer ??= makeCanvas(1, 1).getContext('2d')!;
  measurer.font = fontOf(s);
  const m = (x: string) => measurer!.measureText(x).width;
  const pad = s.size * 0.25 + s.strokeWidth / 2;
  const lines = wrapLines(s.text || ' ', maxWidth ? Math.max(s.size, maxWidth - pad * 2) : 0, m);
  const lineH = s.size * s.lineHeight;
  const w = Math.max(s.size * 0.5, ...lines.map(m));
  return { lines, w: w + pad * 2, h: lines.length * lineH + pad, lineH, pad };
}

/** Draws text centred on the origin. */
export function drawText(ctx: CanvasRenderingContext2D, s: TextStyle, layout: TextLayout) {
  const { lines, w, h, lineH, pad } = layout;
  ctx.save();
  if (s.bgColor) {
    ctx.fillStyle = s.bgColor;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, s.size * 0.15);
    ctx.fill();
  }
  ctx.font = fontOf(s);
  ctx.textAlign = s.align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const x = s.align === 'left' ? -w / 2 + pad : s.align === 'right' ? w / 2 - pad : 0;
  const y0 = -h / 2 + pad / 2 + lineH / 2;
  const shadowOn = () => {
    if (!s.shadow) return;
    // Canvas shadows ignore the transform, so scale them by hand.
    const m = ctx.getTransform();
    const k = Math.hypot(m.a, m.b);
    ctx.shadowColor = 'rgba(0,0,0,.6)';
    ctx.shadowBlur = s.size * 0.12 * k;
    ctx.shadowOffsetY = s.size * 0.05 * k;
  };
  shadowOn();
  if (s.strokeWidth > 0) {
    ctx.strokeStyle = s.strokeColor;
    ctx.lineWidth = s.strokeWidth;
    lines.forEach((l, i) => ctx.strokeText(l, x, y0 + i * lineH));
    ctx.shadowColor = 'transparent';
  }
  ctx.fillStyle = s.color;
  lines.forEach((l, i) => ctx.fillText(l, x, y0 + i * lineH));
  ctx.restore();
}
