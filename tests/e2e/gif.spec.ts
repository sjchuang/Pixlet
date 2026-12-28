import { type Page, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { GifFrames, GifWriter, parseGif } from '../../src/lib/gif';
import { at, drag, open, setSlider } from './helpers';

const W = 161;
const H = 121;
const DELAYS = [7, 12, 4, 30, 9, 9, 15, 5];
/** A block crossing a clear backdrop: odd sizes, uneven timing, holes and a loop count, all of which must survive. */
const source = DELAYS.map((_, i) => {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs(x - 20 - i * 15) < 12 || y > 100) px.set([i * 30, x, y * 2, 255].map((v, c) => (c === 1 ? v & 0xf0 : c === 2 ? v & 0xf0 : v)), (y * W + x) * 4);
  return px;
});
async function makeGif(count = source.length) {
  const out = new GifWriter(W, H, 3);
  source.slice(0, count).forEach((px, i) => out.add(px.slice(), DELAYS[i]));
  return Buffer.from(await out.finish().arrayBuffer());
}
function read(bytes: Buffer) {
  const gif = parseGif(new Uint8Array(bytes));
  const frames = new GifFrames(gif);
  return { gif, delays: gif.starts.map((s, i) => Math.round(((gif.starts[i + 1] ?? gif.duration) - s) * 100)), frame: (i: number) => Buffer.from(frames.frame(i).slice()) };
}
function expectSame(bytes: Buffer) {
  const r = read(bytes);
  expect(r.gif).toMatchObject({ width: W, height: H, loop: 3 });
  expect(r.delays).toEqual(DELAYS);
  source.forEach((px, i) => expect(r.frame(i).equals(Buffer.from(px)), `frame ${i}`).toBe(true));
}
async function importGif(page: Page, button: string, buffer: Buffer) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId(button).click()]);
  await chooser.setFiles({ name: 'dance.gif', mimeType: 'image/gif', buffer });
}
async function save(page: Page) {
  await page.getByTestId('open-export').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('do-export').click()]);
  expect(file.suggestedFilename()).toMatch(/\.gif$/);
  return readFile(await file.path());
}

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = await open(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('photo editor plays a GIF, saves it unchanged, and puts edits on every frame', async ({ page }) => {
  await page.getByTestId('start-photo').click();
  await importGif(page, 'empty-open', await makeGif());
  const count = page.getByTestId('gif-count');
  await expect(count).toContainText('/ 8');
  const first = await count.textContent();
  await expect.poll(() => count.textContent()).not.toBe(first);
  expectSame(await save(page));

  await setSlider(page.getByTestId('gif-frame'), 3);
  await expect(count).toHaveText('4 / 8');
  const canvas = page.getByTestId('photo-canvas');
  await page.getByTestId('tool-mosaic').click();
  await drag(page, await at(canvas, 0.1, 0.1), await at(canvas, 0.3, 0.3));
  await page.getByTestId('tool-rect').click();
  await drag(page, await at(canvas, 0.5, 0.4), await at(canvas, 0.9, 0.7));
  await expect(page.getByTestId('layer-row')).toHaveCount(3);
  const r = read(await save(page));
  expect(r.delays).toEqual(DELAYS);
  const outline = (Math.round(H * 0.4) * W + Math.round(W * 0.7)) * 4;
  for (let i = 0; i < DELAYS.length; i++) {
    const [red, green, blue, alpha] = r.frame(i).subarray(outline, outline + 4);
    expect([red > 180, green < 120, blue < 120, alpha], `frame ${i}`).toEqual([true, true, true, 255]);
    // Away from both edits, nothing moved.
    expect(r.frame(i).subarray(-W * 4 * 20).equals(Buffer.from(source[i]).subarray(-W * 4 * 20))).toBe(true);
  }
  await expect(count).toHaveText('4 / 8');

  await page.keyboard.press('Escape');
  await page.getByTestId('rotate-right').click();
  expect(read(await save(page)).gif).toMatchObject({ width: H, height: W });

  // A still format says that it keeps one frame.
  await page.getByTestId('open-export').click();
  await page.getByTestId('export-format').selectOption('image/png');
  await expect(page.getByRole('dialog')).toContainText('只會存下目前顯示的這一格');
  // On to the video editor, still moving.
  await page.getByRole('button', { name: '用於影片' }).click();
  await expect(page.getByTestId('clip-video')).toHaveCount(1);
  await expect(page.getByTestId('frame-size')).toHaveText(`${H} × ${W}`);
});

test('reopens a GIF draft with its frames', async ({ page }) => {
  await page.getByTestId('start-photo').click();
  await importGif(page, 'empty-open', await makeGif());
  await expect(page.getByTestId('gif-count')).toBeVisible();
  await page.getByTestId('go-home').click();
  await expect(page.getByTestId('resume-photo')).toBeVisible();
  await page.reload();
  await page.getByTestId('resume-photo').click();
  await expect(page.getByTestId('gif-count')).toContainText('/ 8');
  expectSame(await save(page));
});

test('opens and saves a still GIF', async ({ page }) => {
  await page.getByTestId('start-photo').click();
  await importGif(page, 'empty-open', await makeGif(1));
  await expect(page.getByTestId('open-resize')).toHaveText(`${W} × ${H}`);
  await expect(page.getByTestId('playbar')).toHaveCount(0);
  const r = read(await save(page));
  expect(r.gif.frames.length).toBe(1);
  expect(r.frame(0).equals(Buffer.from(source[0]))).toBe(true);
});

test('video editor cuts and speeds up a GIF, keeping its size and timing', async ({ page }) => {
  await page.getByTestId('start-video').click();
  await importGif(page, 'import-media', await makeGif());
  await expect(page.getByTestId('clip-video')).toHaveCount(1);
  await expect(page.getByTestId('frame-size')).toHaveText(`${W} × ${H}`);
  expectSame(await save(page));

  // Cut at 1/3 s, inside the fourth frame, and drop what comes before.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Home');
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  await page.getByTestId('split').click();
  await expect(page.getByTestId('clip-video')).toHaveCount(2);
  await page.getByTestId('clip-video').first().click();
  await page.getByTestId('ripple-delete').click();
  const cut = read(await save(page));
  expect(cut.delays).toEqual([20, 9, 9, 15, 5]);
  expect(cut.frame(0).equals(Buffer.from(source[3]))).toBe(true);

  await page.getByTestId('clip-video').click();
  await page.getByTestId('speed-0.5').click();
  const slow = read(await save(page));
  expect(slow.gif.duration).toBeCloseTo(1.16, 1);
  expect(slow.delays.length).toBe(5);
  expect(slow.frame(4).equals(Buffer.from(source[7]))).toBe(true);
});
