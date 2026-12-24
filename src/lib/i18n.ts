import { signal } from '@preact/signals';

export type Lang = 'zh' | 'en';

const KEY = 'pixlet.language';

/** English, unless the user has switched. */
function initialLang(): Lang {
  try {
    return localStorage.getItem(KEY) === 'zh' ? 'zh' : 'en';
  } catch {
    return 'en'; // Storage unavailable.
  }
}

export const lang = signal<Lang>(initialLang());

/** Tells the browser which language the page is in, for fonts and screen readers. */
export const applyLang = () => void (document.documentElement.lang = lang.peek() === 'zh' ? 'zh-Hant' : 'en');

export function setLang(next: Lang) {
  lang.value = next;
  applyLang();
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* storage unavailable */
  }
}

/** Both languages live side by side at the call site, so a string can never miss a translation. */
export const t = (zh: string, en: string): string => (lang.value === 'zh' ? zh : en);
