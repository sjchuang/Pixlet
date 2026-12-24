import { type Page, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { choose, open, pixel, setSlider } from './helpers';

/** The three colour backends must agree, or a picture would change with the computer it is opened on. */
test('WebGPU, WebGL2 and CPU produce the same colours', async ({ browser }) => {
  const settings = { exposure: 12, brightness: 10, contrast: 25, highlights: -30, shadows: 35, saturation: 20, vibrance: 30, temperature: 25, tint: -20, hue: 40, sepia: 20, fade: 15, vignette: 60 };
  const results: Record<string, number[][]> = {};
  for (const gpu of ['cpu', 'webgl', 'webgpu']) {
    const page = await browser.newPage();
    await page.goto(`/?gpu=${gpu}`);
    await page.waitForTimeout(500);
    const name = (await page.locator('.home > footer').textContent())!.split(' · ').at(-2)!;
    if (results[name]) continue;
    await page.getByTestId('start-photo').click();
    await choose(page, page.getByTestId('empty-open'), ['portrait.jpg']);
    for (const [k, v] of Object.entries(settings)) await setSlider(page.getByTestId(`adjust-${k}`), v);
    await page.waitForTimeout(500);
    const canvas = page.getByTestId('photo-canvas');
    results[name] = [];
    for (let i = 1; i < 8; i++) for (const y of [0.15, 0.4, 0.93]) results[name].push(await pixel(canvas, i / 8 + 0.02, y));
    await page.close();
  }
  console.log('backends compared:', Object.keys(results).join(', '));
  expect(Object.keys(results).length).toBeGreaterThan(1);
  for (const [name, values] of Object.entries(results)) {
    values.forEach((v, i) => v.forEach((c, k) => expect(Math.abs(c - results.CPU[i][k]), `${name} sample ${i}`).toBeLessThanOrEqual(3)));
  }
});

/** Stands in for the save dialog with a file in the browser's private storage. */
async function openWithPicker(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async (o: { suggestedName: string }) =>
      (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true });
  });
  await page.goto('/');
}

test('streams an export straight into the chosen file', async ({ page }) => {
  await openWithPicker(page);
  await page.getByTestId('start-video').click();
  await choose(page, page.getByTestId('import-media'), ['a.webm']);
  await page.getByTestId('open-export').click();
  await page.getByTestId('export-format').selectOption('webm');
  await page.getByTestId('export-size').selectOption('360');
  await page.getByTestId('do-export').click();
  await expect(page.locator('.notice')).toContainText('Exported New Project.webm', { timeout: 60_000 });
  const info = await page.evaluate(async () => {
    const f = await (await (await navigator.storage.getDirectory()).getFileHandle('New Project.webm')).getFile();
    const v = document.createElement('video');
    v.src = URL.createObjectURL(f);
    await new Promise((r) => (v.onloadedmetadata = r));
    return { size: f.size, duration: v.duration, width: v.videoWidth };
  });
  expect(info.size).toBeGreaterThan(50_000);
  expect(info.duration).toBeCloseTo(4, 0);
  expect(info.width).toBe(640);
});

test('cancelling an export leaves the editor usable', async ({ page }) => {
  await open(page);
  await page.getByTestId('start-video').click();
  await choose(page, page.getByTestId('import-media'), ['a.webm']);
  await page.getByTestId('open-export').click();
  await page.getByTestId('export-size').selectOption('2160');
  await page.getByTestId('do-export').click();
  await page.getByTestId('busy').getByRole('button').click();
  await expect(page.locator('.notice')).toContainText('已取消匯出');
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await expect(page.getByTestId('open-export')).toBeEnabled();
});

test('exported sound keeps timing, pitch and fades', async ({ page }) => {
  await open(page);
  await page.getByTestId('start-video').click();
  await choose(page, page.getByTestId('import-media'), ['a.webm', 'blue.webm']);
  // 440 Hz for 4 s at double speed, then 880 Hz for 3 s fading in.
  await page.getByTestId('clip-video').first().click({ position: { x: 60, y: 30 } });
  await page.getByTestId('speed-2').click();
  await page.getByTestId('clip-video').last().click({ position: { x: 60, y: 30 } });
  await page.getByRole('button', { name: '音訊', exact: true }).click();
  await setSlider(page.getByTestId('fade-in'), 1);
  await page.getByTestId('open-export').click();
  await page.getByTestId('export-format').selectOption('webm');
  await page.getByTestId('export-size').selectOption('360');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('do-export').click()]);
  const heard = await page.evaluate(async (b64) => {
    const data = await (await fetch(`data:video/webm;base64,${b64}`)).arrayBuffer();
    const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(data);
    const d = buf.getChannelData(0);
    const at = (from: number, to: number) => {
      const s = d.subarray(from * 48000, to * 48000);
      let up = 0;
      let peak = 0;
      for (let i = 1; i < s.length; i++) {
        if (s[i - 1] < 0 && s[i] >= 0) up++;
        peak = Math.max(peak, Math.abs(s[i]));
      }
      return { hz: up / (to - from), peak };
    };
    return { length: buf.duration, first: at(0.5, 1.5), quiet: at(2.05, 2.25), loud: at(3.5, 4.5) };
  }, (await readFile(await file.path())).toString('base64'));
  expect(heard.length).toBeCloseTo(5, 0);
  expect(Math.abs(heard.first.hz - 440)).toBeLessThan(6);
  expect(Math.abs(heard.loud.hz - 880)).toBeLessThan(6);
  expect(heard.quiet.peak).toBeLessThan(heard.loud.peak * 0.4);
});

test('starts in English, switches to Chinese and remembers it', async ({ page }) => {
  // The browser itself is set to Chinese here; the default stays English all the same.
  await open(page, null);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  for (const kind of ['photo', 'video'] as const) {
    await page.getByTestId(`start-${kind}`).click();
    expect(await page.locator('#app').innerText()).not.toMatch(/[\u4e00-\u9fff]/);
    await page.getByTestId('go-home').click();
  }
  await page.getByTestId('toggle-lang').click();
  await expect(page.getByTestId('start-photo')).toContainText('編輯照片');
  await page.reload();
  await expect(page.getByTestId('start-photo')).toContainText('編輯照片');
});

test('takes Chinese from an input method in the English interface', async ({ page }) => {
  await open(page, null);
  await page.getByTestId('start-photo').click();
  await choose(page, page.getByTestId('empty-open'), ['photo.png']);
  const ime = await page.context().newCDPSession(page);
  const compose = async (text: string) => {
    await ime.send('Input.imeSetComposition', { text: 'ㄓㄨㄥ', selectionStart: 3, selectionEnd: 3 });
    await ime.send('Input.insertText', { text });
  };
  await page.getByTestId('tool-text').click();
  await page.mouse.click(500, 300);
  await expect(page.locator('.side textarea')).toBeFocused();
  await page.keyboard.press('Control+a');
  await compose('中文標題');
  await expect(page.locator('.side textarea')).toHaveValue('中文標題');
  const row = page.getByTestId('layer-row').first();
  await expect(row).toContainText('中文標題');

  // Enter that picks a word in the input method must not end the renaming.
  await row.dblclick();
  const name = row.locator('input');
  await name.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
  await expect(name).toBeFocused();
  await name.press('Control+a');
  await compose('標題');
  await name.press('Enter');
  await expect(row).toContainText('標題');
  await expect(name).toHaveCount(0);
});
