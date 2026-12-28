import { type Page, expect, test } from '@playwright/test';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { readFile } from 'node:fs/promises';
import { parseGif } from '../../src/lib/gif';
import { at, choose, drag, near, open, pixel, setSlider } from './helpers';

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = await open(page);
  await page.getByTestId('start-video').click();
});
test.afterEach(() => expect(errors).toEqual([]));

const canvas = (page: Page) => page.getByTestId('video-canvas');
const clips = (page: Page, kind = 'video') => page.getByTestId(`clip-${kind}`);
const clock = async (page: Page) => (await page.getByTestId('clock').textContent())!.split(' / ').map((s) => s.split(':').reduce((n, x) => n * 60 + Number(x), 0));
const total = async (page: Page) => (await clock(page))[1];
const isBlue = async (page: Page) => {
  const [r, , b] = await pixel(canvas(page), 0.42, 0.7);
  return b > 180 && r < 60;
};

async function seek(page: Page, seconds: number) {
  // Drop focus, so the keys reach the player rather than a field.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Home');
  for (let i = 0; i < Math.floor(seconds); i++) await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < Math.round((seconds % 1) * 30); i++) await page.keyboard.press('ArrowRight');
}
async function addTwo(page: Page) {
  await choose(page, page.getByTestId('import-media'), ['a.webm', 'blue.webm']);
  await expect(clips(page)).toHaveCount(2);
  await page.getByTestId('tl-fit').click();
}
async function exportAs(page: Page, format: string, size: string, fps = '30') {
  await page.getByTestId('open-export').click();
  await page.getByTestId('export-format').selectOption(format);
  await page.getByTestId('export-size').selectOption(size);
  await page.getByTestId('export-fps').selectOption(fps);
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 80_000 }), page.getByTestId('do-export').click()]);
  const bytes = await readFile(await file.path());
  return bytes;
}
async function probe(bytes: Buffer) {
  const input = new Input({ source: new BufferSource(new Uint8Array(bytes)), formats: ALL_FORMATS });
  const v = await input.getPrimaryVideoTrack();
  const a = await input.getPrimaryAudioTrack();
  return {
    duration: await input.computeDuration(), video: await v!.getCodec(), audio: a && (await a.getCodec()),
    size: [await v!.getDisplayWidth(), await v!.getDisplayHeight()], frames: (await v!.computePacketStats()).packetCount,
  };
}

test('splits, trims, ripple-deletes and undoes', async ({ page }) => {
  await addTwo(page);
  expect(await total(page)).toBeCloseTo(7, 1);
  await seek(page, 2);
  await page.getByTestId('split').click();
  await expect(clips(page)).toHaveCount(3);
  await page.getByTestId('ripple-delete').click();
  expect(await total(page)).toBeCloseTo(5, 1);
  await seek(page, 2.5);
  await expect.poll(() => isBlue(page)).toBe(true);

  const grip = clips(page).last().getByTestId('trim-end');
  const from = await at(grip, 0.5, 0.5);
  const b = (await clips(page).last().boundingBox())!;
  await drag(page, from, { x: from.x - b.width / 2, y: from.y });
  expect(await total(page)).toBeCloseTo(3.5, 0);
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  expect(await total(page)).toBeCloseTo(7, 1);
});

test('deletes a gap from the button that appears over it', async ({ page }) => {
  await addTwo(page);
  await seek(page, 2);
  await page.getByTestId('split').click();
  await page.getByTestId('delete-clip').click();
  expect(await total(page)).toBeCloseTo(7, 1);
  const button = page.getByTestId('close-gap');
  await expect(page.getByTestId('gap')).toHaveCount(1);
  await expect(button).toHaveCSS('opacity', '0');
  const gap = await at(page.getByTestId('gap'), 0.2, 0.5);
  await page.mouse.move(gap.x, gap.y);
  await expect(button).toHaveCSS('opacity', '1');
  // Pressing beside the button still moves the playhead.
  await page.mouse.click(gap.x, gap.y);
  expect((await clock(page))[0]).toBeCloseTo(2.4, 1);
  await button.click();
  await expect(page.getByTestId('gap')).toHaveCount(0);
  expect(await total(page)).toBeCloseTo(5, 1);
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('gap')).toHaveCount(1);
});

test('saves a screenshot named by date and time', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['blue.webm']);
  await expect(clips(page)).toHaveCount(1);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('screenshot').click()]);
  expect(file.suggestedFilename()).toMatch(/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.png$/);
  const png = await readFile(await file.path());
  expect([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(['PNG', 1920, 1080]);
  await expect(page.locator('.notice')).toContainText(file.suggestedFilename());
});

test('names new projects without repeating one in the list', async ({ page }) => {
  const name = page.locator('.doc-title');
  for (const expected of ['New Project', 'New Project (1)', 'New Project (2)']) {
    await choose(page, page.getByTestId('import-media'), ['blue.webm']);
    await expect(clips(page)).toHaveCount(1);
    await expect(name).toHaveValue(expected);
    await page.getByTestId('go-home').click();
    await page.getByTestId('start-video').click();
  }
});

test('copies and pastes clips like Ctrl+D', async ({ page }) => {
  await addTwo(page);
  const layout = () => clips(page).evaluateAll((els) => els.map((e) => [e.offsetLeft, e.offsetWidth]).sort((a, b) => a[0] - b[0]));
  const first = async () => clips(page).first().click({ position: { x: 30, y: 30 } });
  await first();
  await page.keyboard.press('Control+d');
  await expect(clips(page)).toHaveCount(3);
  const duplicated = await layout();
  await page.getByTestId('undo').click();
  await expect(clips(page)).toHaveCount(2);

  await first();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(clips(page)).toHaveCount(3);
  expect(await layout()).toEqual(duplicated);

  // The copy outlives the original, and goes to the playhead when nothing is selected.
  await first();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+v');
  await expect(clips(page)).toHaveCount(3);

  // In a text field the keys still copy and paste text.
  await page.locator('.doc-title').fill('abc');
  await page.locator('.doc-title').press('Control+a');
  await page.locator('.doc-title').press('Control+v');
  await expect(clips(page)).toHaveCount(3);
});

test('drags clips along and between tracks', async ({ page }) => {
  await addTwo(page);
  await page.getByTestId('add-video-track').click();
  await expect(page.getByTestId('track-video')).toHaveCount(2);
  const from = await at(clips(page).last(), 0.5, 0.4);
  const lane = await at(page.getByTestId('track-video').first(), 0.3, 0.5);
  await drag(page, from, lane);
  await expect(page.getByTestId('track-video').first().getByTestId('clip-video')).toHaveCount(1);
  // The upper track covers the lower one.
  const box = (await page.getByTestId('track-video').first().getByTestId('clip-video').boundingBox())!;
  const ruler = (await page.getByTestId('ruler').boundingBox())!;
  await page.getByTestId('ruler').click({ position: { x: box.x + box.width / 2 - ruler.x, y: 10 } });
  await expect.poll(() => isBlue(page)).toBe(true);
});

test('changes speed and keeps later clips attached', async ({ page }) => {
  await addTwo(page);
  await clips(page).first().click({ position: { x: 60, y: 30 } });
  await page.getByTestId('speed-2').click();
  expect(await total(page)).toBeCloseTo(5, 1);
  await seek(page, 2.2);
  await expect.poll(() => isBlue(page)).toBe(true);

  // The fastest rate shows the right frames and exports at the right length.
  await page.getByTestId('speed-16').click();
  expect(await total(page)).toBeCloseTo(3.25, 1);
  await seek(page, 0.5);
  await expect.poll(() => isBlue(page)).toBe(true);
  expect((await probe(await exportAs(page, 'webm', '360'))).duration).toBeCloseTo(3.25, 1);
});

test('blends across a transition', async ({ page }) => {
  await addTwo(page);
  await page.getByTestId('cut').click();
  await seek(page, 4);
  await expect.poll(async () => {
    const [r, g, b] = await pixel(canvas(page), 0.42, 0.7);
    // Yellow bar and blue clip, half each.
    return r > 100 && r < 200 && g > 120 && b > 60 && b < 160;
  }).toBe(true);
});

test('opens the transition settings from the timeline', async ({ page }) => {
  await addTwo(page);
  const tab = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByTestId('cut').click();
  await expect(tab('轉場')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('transIn')).toBeVisible();
  await tab('基本').click();
  await page.getByTestId('cut').click();
  await expect(tab('轉場')).toHaveAttribute('aria-pressed', 'true');

  // New text is ready for typing, whichever tab was open.
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-title').click();
  await expect(page.locator('.side textarea')).toBeFocused();
});

test('sets a custom frame size for preview and export', async ({ page }) => {
  await expect(page.getByTestId('frame-size')).toHaveText('1920 × 1080');
  // Importing never changes the frame.
  const field = async (id: string, v: string) => { await page.getByTestId(id).fill(v); await page.getByTestId(id).press('Enter'); };
  await field('frame-w', '800');
  await field('frame-h', '601');
  await expect(page.getByTestId('frame-h')).toHaveValue('602');
  await addTwo(page);
  await expect(page.getByTestId('frame-size')).toHaveText('800 × 602');
  const box = (await canvas(page).boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(800 / 602, 1);
  await page.getByTestId('open-export').click();
  await expect(page.getByTestId('export-size')).toHaveValue('602');
  await page.getByTestId('export-format').selectOption('webm');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('do-export').click()]);
  expect((await probe(await readFile(await file.path()))).size).toEqual([800, 602]);

  // The size next to the clock leads to these settings, whatever is selected.
  await clips(page).first().click({ position: { x: 30, y: 30 } });
  await expect(page.getByTestId('frame-w')).toHaveCount(0);
  await page.getByTestId('frame-size').click();
  await page.getByTestId('frame-source').click();
  await expect(page.getByTestId('frame-w')).not.toHaveValue('800');
});

test('grades, transforms and crops a clip', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['blue.webm']);
  await expect.poll(() => isBlue(page)).toBe(true);
  await setSlider(page.getByTestId('scale'), 50);
  await expect.poll(async () => (await pixel(canvas(page), 0.1, 0.1)).slice(0, 3)).toEqual([0, 0, 0]);
  await setSlider(page.getByTestId('crop-l'), 50);
  await page.getByRole('button', { name: '調色' }).click();
  await page.getByTestId('preset-mono').click();
  await expect.poll(async () => {
    const [r, , b] = await pixel(canvas(page), 0.5, 0.5);
    return Math.abs(r - b) < 6 && r > 30;
  }).toBe(true);
});

test('imports, edits and exports subtitles', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['blue.webm']);
  await page.getByTestId('tab-subtitles').click();
  await choose(page, page.getByTestId('import-srt'), ['subs.srt']);
  await expect(clips(page, 'text')).toHaveCount(2);
  await page.locator('.cues textarea').first().fill('改過的字幕');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-srt').click()]);
  const text = await readFile(await file.path(), 'utf8');
  expect(text).toContain('00:00:00,500 --> 00:00:01,500\n改過的字幕');
  expect(text).toContain('第二句字幕');
});

test('plays in real time with sound', async ({ page }) => {
  await addTwo(page);
  await page.keyboard.press('Home');
  await page.getByTestId('play').click();
  await page.waitForTimeout(2000);
  const [now] = await clock(page);
  expect(now).toBeGreaterThan(1);
  expect(now).toBeLessThan(3);
  await page.keyboard.press('Space');
  const [paused] = await clock(page);
  await page.waitForTimeout(300);
  expect((await clock(page))[0]).toBe(paused);
});

test('detaches audio, sets volume and fades', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['a.webm', 'music.mp3']);
  await expect(clips(page, 'audio')).toHaveCount(1);
  await clips(page).click();
  await page.getByTestId('detach-audio').click();
  await expect(clips(page, 'audio')).toHaveCount(2);
  await expect(page.getByTestId('track-audio')).toHaveCount(2);
  await clips(page, 'audio').first().click();
  await setSlider(page.getByTestId('volume'), 40);
  await setSlider(page.getByTestId('fade-in'), 1);
  await setSlider(page.getByTestId('fade-out'), 1);
  await expect(page.getByTestId('volume')).toHaveValue('40');
});

test('exports WebM that matches the timeline', async ({ page }) => {
  await addTwo(page);
  const bytes = await exportAs(page, 'webm', '360');
  const info = await probe(bytes);
  expect(info).toMatchObject({ video: 'vp9', audio: 'opus', size: [640, 360] });
  expect(info.duration).toBeCloseTo(7, 0);
  expect(Math.abs(info.frames - 210)).toBeLessThanOrEqual(2);
  // Read the result back in: the second half must be the blue clip.
  await page.getByTestId('go-home').click();
  await page.getByTestId('start-video').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-media').click()]);
  await chooser.setFiles({ name: 'out.webm', mimeType: 'video/webm', buffer: bytes });
  await expect(clips(page)).toHaveCount(1);
  await seek(page, 3);
  expect(await isBlue(page)).toBe(false);
  await seek(page, 5);
  await expect.poll(() => isBlue(page)).toBe(true);
  near(await pixel(canvas(page), 0.42, 0.7), [30, 85, 205], 16);
});

test('exports H.264 MP4, through FFmpeg where no encoder is built in', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['blue.webm']);
  await expect(clips(page)).toHaveCount(1);
  const info = await probe(await exportAs(page, 'mp4', '360', '24'));
  expect(info).toMatchObject({ video: 'avc', audio: 'aac', size: [640, 360] });
  expect(info.duration).toBeCloseTo(3, 0);
  expect(Math.abs(info.frames - 72)).toBeLessThanOrEqual(2);
});

test('exports an animated GIF', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['blue.webm']);
  await expect(clips(page)).toHaveCount(1);
  const bytes = await exportAs(page, 'gif', '240', '8');
  expect(bytes.toString('latin1', 0, 6)).toBe('GIF89a');
  // GIF sides need not be even, so the proportions stay true.
  expect([bytes.readUInt16LE(6), bytes.readUInt16LE(8)]).toEqual([427, 240]);
  expect(parseGif(new Uint8Array(bytes)).duration).toBeCloseTo(3, 1);
});

test('converts formats the browser cannot read', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['legacy.avi']);
  await expect(clips(page)).toHaveCount(1, { timeout: 60_000 });
  expect(await total(page)).toBeCloseTo(2, 0);
  await page.getByTestId('tl-fit').click();
  await seek(page, 1);
  await expect.poll(async () => (await pixel(canvas(page), 0.5, 0.3)).slice(0, 3).some((v) => v > 100)).toBe(true);
});

test('moves pictures between the two editors', async ({ page }) => {
  await choose(page, page.getByTestId('import-media'), ['blue.webm']);
  await expect.poll(() => isBlue(page)).toBe(true);
  await page.getByTestId('frame-to-photo').click();
  await expect(page.getByTestId('open-resize')).toHaveText('1920 × 1080');
  await page.getByTestId('open-export').click();
  await page.getByRole('button', { name: '用於影片' }).click();
  await expect(clips(page, 'image')).toHaveCount(1);
});

test('shows import progress and takes one batch at a time', async ({ page }) => {
  const button = page.getByTestId('import-media');
  await expect(button).toBeEnabled();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles(['legacy.avi', 'a.webm'].map((n) => `tests/fixtures/${n}`));
  await expect(page.getByTestId('media-importing')).toHaveCount(2);
  await expect(page.getByTestId('busy')).toContainText('(1/2) legacy.avi');
  await expect(button).toBeDisabled();
  // Dropping more files meanwhile is turned away too.
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'again.mp4', { type: 'video/mp4' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.notice')).toContainText('請稍候');
  await expect(page.getByTestId('media-item')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.getByTestId('media-importing')).toHaveCount(0);
  await expect(page.locator('.media-progress')).toHaveCount(0);
  await expect(button).toBeEnabled();
  await expect(clips(page)).toHaveCount(2);
});

test('reports a file it cannot use', async ({ page }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-media').click()]);
  await chooser.setFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a video') });
  await expect(page.getByRole('alert')).toContainText('broken.mp4', { timeout: 60_000 });
});
