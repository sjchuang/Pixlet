import { signal } from '@preact/signals';

export type Lang = 'zh' | 'en';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('pixlet.lang');
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    /* storage unavailable */
  }
  return typeof navigator !== 'undefined' && !navigator.language.startsWith('zh') ? 'en' : 'zh';
}

export const lang = signal<Lang>(initialLang());

export function setLang(next: Lang) {
  lang.value = next;
  document.documentElement.lang = next === 'zh' ? 'zh-Hant' : 'en';
  try {
    localStorage.setItem('pixlet.lang', next);
  } catch {
    /* storage unavailable */
  }
}

/** Both languages live side by side at the call site, so a string can never miss a translation. */
export const t = (zh: string, en: string): string => (lang.value === 'zh' ? zh : en);
