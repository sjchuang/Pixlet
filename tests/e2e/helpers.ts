import { type Locator, type Page, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

/** Fails a test on any uncaught error, and routes saves to normal downloads. Most tests run in Chinese, as if the user had switched. */
export async function open(page: Page, language: 'zh' | null = 'zh') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((l) => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    if (l) localStorage.setItem('pixlet.language', l);
  }, language);
  await page.goto('/');
  return errors;
}

export async function choose(page: Page, trigger: Locator, files: string[]) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), trigger.click()]);
  await chooser.setFiles(files.map(fixture));
}

/** Average colour of a small patch, at a position given as fractions of the canvas. */
export function pixel(canvas: Locator, fx: number, fy: number): Promise<number[]> {
  return canvas.evaluate((el, [x, y]) => {
    const c = el as HTMLCanvasElement;
    const copy = document.createElement('canvas');
    copy.width = copy.height = 5;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, Math.round(c.width * x) - 2, Math.round(c.height * y) - 2, 5, 5, 0, 0, 5, 5);
    const d = ctx.getImageData(0, 0, 5, 5).data;
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < d.length; i++) sum[i % 4] += d[i] / 25;
    return sum.map(Math.round);
  }, [fx, fy] as const);
}

export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

/** A point on an element, as fractions of its box. */
export async function at(l: Locator, fx: number, fy: number) {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}

export async function setSlider(l: Locator, value: number) {
  await l.evaluate((el, v) => {
    (el as HTMLInputElement).value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

export const near = (a: number[], b: number[], tolerance = 12) => expect(Math.max(...b.map((v, i) => Math.abs(a[i] - v))), `${a} vs ${b}`).toBeLessThanOrEqual(tolerance);
