/** Colour adjustments shared by the photo and video editors. Every field runs from -100 to 100 unless noted. */
export interface Adjust {
  exposure: number;
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  saturation: number;
  vibrance: number;
  temperature: number;
  tint: number;
  /** Degrees, -180 to 180. */
  hue: number;
  /** 0 to 100. */
  sepia: number;
  /** 0 to 100. */
  fade: number;
  /** 0 to 100. */
  vignette: number;
}
export type AdjustKey = keyof Adjust;

export const ADJUST_KEYS: AdjustKey[] = [
  'exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'saturation', 'vibrance',
  'temperature', 'tint', 'hue', 'sepia', 'fade', 'vignette',
];

export const NEUTRAL: Adjust = Object.freeze(
  Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])) as unknown as Adjust,
);

export const isNeutral = (a: Adjust | undefined) => !a || ADJUST_KEYS.every((k) => !a[k]);

/** Shader-ready values: 13 normalised parameters in ADJUST_KEYS order. */
export const normalised = (a: Adjust): number[] => ADJUST_KEYS.map((k) => (k === 'hue' ? (a[k] * Math.PI) / 180 : a[k] / 100));

export interface Preset {
  id: string;
  zh: string;
  en: string;
  adjust: Partial<Adjust>;
}
export const PRESETS: Preset[] = [
  { id: 'none', zh: '原圖', en: 'Original', adjust: {} },
  { id: 'vivid', zh: '鮮豔', en: 'Vivid', adjust: { contrast: 12, saturation: 18, vibrance: 30 } },
  { id: 'warm', zh: '暖陽', en: 'Warm', adjust: { temperature: 35, brightness: 5, vibrance: 15 } },
  { id: 'cool', zh: '清冷', en: 'Cool', adjust: { temperature: -35, contrast: 8, highlights: 8 } },
  { id: 'film', zh: '底片', en: 'Film', adjust: { fade: 45, contrast: 14, saturation: -15, temperature: 12, vignette: 20 } },
  { id: 'cinema', zh: '電影', en: 'Cinema', adjust: { contrast: 22, shadows: -15, temperature: -12, tint: 6, saturation: -10, vignette: 30 } },
  { id: 'soft', zh: '柔和', en: 'Soft', adjust: { contrast: -20, brightness: 10, shadows: 20, saturation: -8 } },
  { id: 'mono', zh: '黑白', en: 'Mono', adjust: { saturation: -100, contrast: 15 } },
  { id: 'noir', zh: '黑色電影', en: 'Noir', adjust: { saturation: -100, contrast: 45, vignette: 50, shadows: -20 } },
  { id: 'sepia', zh: '懷舊', en: 'Sepia', adjust: { sepia: 80, fade: 20, vignette: 15 } },
];

const smooth = (a: number, b: number, x: number) => {
  const v = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return v * v * (3 - 2 * v);
};

/**
 * Reference implementation, used when no GPU is available. The WGSL and GLSL shaders in
 * `gpu.ts` mirror it line by line; change all three together.
 */
export function adjustPixels(
  data: Uint8ClampedArray, width: number, height: number, a: Adjust,
  region: { x: number; y: number; fullW: number; fullH: number } = { x: 0, y: 0, fullW: width, fullH: height },
) {
  const [ex, br, co, hi, sh, sa, vi, te, ti, hu, se, fa, vg] = normalised(a);
  const gain = 2 ** ex;
  const k = co >= 0 ? 1 + co : 1 + co * 0.8;
  const ch = Math.cos(hu);
  const shu = Math.sin(hu);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (!data[i + 3]) continue;
      let r = (data[i] / 255) * gain * (1 + 0.2 * te);
      let g = (data[i + 1] / 255) * gain * (1 - 0.15 * ti);
      let b = (data[i + 2] / 255) * gain * (1 - 0.2 * te);
      r = (r + br * 0.3 - 0.5) * k + 0.5;
      g = (g + br * 0.3 - 0.5) * k + 0.5;
      b = (b + br * 0.3 - 0.5) * k + 0.5;
      let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const tone = sh * 0.3 * (1 - smooth(0, 0.6, l)) + hi * 0.3 * smooth(0.4, 1, l);
      r += tone;
      g += tone;
      b += tone;
      l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const spread = Math.min(1, Math.max(0, Math.max(r, g, b) - Math.min(r, g, b)));
      const s = Math.max(0, 1 + sa + vi * (1 - spread) * 0.8 * Math.min(1, 1 + sa));
      r = l + (r - l) * s;
      g = l + (g - l) * s;
      b = l + (b - l) * s;
      if (hu) {
        const yy = 0.299 * r + 0.587 * g + 0.114 * b;
        const ii = 0.596 * r - 0.274 * g - 0.322 * b;
        const qq = 0.211 * r - 0.523 * g + 0.312 * b;
        const i2 = ii * ch - qq * shu;
        const q2 = ii * shu + qq * ch;
        r = yy + 0.956 * i2 + 0.621 * q2;
        g = yy - 0.272 * i2 - 0.647 * q2;
        b = yy - 1.106 * i2 + 1.703 * q2;
      }
      const sr = 0.393 * r + 0.769 * g + 0.189 * b;
      const sg = 0.349 * r + 0.686 * g + 0.168 * b;
      const sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r += (sr - r) * se;
      g += (sg - g) * se;
      b += (sb - b) * se;
      r = r * (1 - 0.25 * fa) + 0.13 * fa;
      g = g * (1 - 0.25 * fa) + 0.13 * fa;
      b = b * (1 - 0.25 * fa) + 0.13 * fa;
      const dx = (region.x + x + 0.5) / region.fullW - 0.5;
      const dy = (region.y + y + 0.5) / region.fullH - 0.5;
      const v = 1 - vg * smooth(0.3, 0.75, Math.hypot(dx, dy));
      data[i] = r * v * 255;
      data[i + 1] = g * v * 255;
      data[i + 2] = b * v * 255;
    }
  }
}
