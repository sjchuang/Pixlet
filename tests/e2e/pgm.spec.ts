import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { at, drag, open, pixel } from './helpers';

const W = 300;
const H = 200;
/** Every grey level, in a pattern where any shift or smoothing would show. */
const pixels = Buffer.from(Array.from({ length: W * H }, (_, i) => (i * 37 + Math.floor(i / W) * 11) % 256));
const map = Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), pixels]);

async function save(page: import('@playwright/test').Page) {
  await page.getByTestId('open-export').click();
  await expect(page.getByTestId('export-format')).toHaveValue('image/x-portable-graymap');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('do-export').click()]);
  expect(file.suggestedFilename()).toBe('map.pgm');
  return readFile(await file.path());
}

test('opens a PGM, saves it back unchanged, and changes only what was edited', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('start-photo').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('empty-open').click()]);
  await chooser.setFiles({ name: 'map.pgm', mimeType: '', buffer: map });
  await expect(page.getByTestId('open-resize')).toHaveText(`${W} × ${H}`);
  const canvas = page.getByTestId('photo-canvas');
  await expect.poll(async () => (await pixel(canvas, 0.5, 0.5))[3]).toBe(255);
  expect((await save(page)).equals(map)).toBe(true);

  await page.getByTestId('tool-rect').click();
  await drag(page, await at(canvas, 0.6, 0.6), await at(canvas, 0.9, 0.9));
  await expect(page.getByTestId('layer-row')).toHaveCount(2);
  const edited = (await save(page)).subarray(-W * H);
  expect(edited.equals(pixels)).toBe(false);
  expect(edited.subarray(0, W * (H / 2)).equals(pixels.subarray(0, W * (H / 2)))).toBe(true);

  await page.getByTestId('layer-delete').click();
  await page.getByTestId('rotate-right').click();
  const turned = (await save(page)).subarray(-W * H);
  const expected = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) expected[x * H + (H - 1 - y)] = pixels[y * W + x];
  expect(turned.equals(expected)).toBe(true);
  expect(errors).toEqual([]);
});

test('opens a PGM dropped on the start screen', async ({ page }) => {
  await open(page);
  await page.evaluate((data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(data)], 'map.pgm'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }));
  }, [...map]);
  await expect(page.getByTestId('open-resize')).toHaveText(`${W} × ${H}`);
});
