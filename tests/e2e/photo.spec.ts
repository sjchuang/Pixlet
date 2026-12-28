import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { at, choose, drag, near, open, pixel, setSlider } from './helpers';

test.beforeEach(async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('start-photo').click();
  await choose(page, page.getByTestId('empty-open'), ['photo.png']);
  await expect(page.getByTestId('layer-row')).toHaveCount(1);
  // The list can appear a frame before the picture does.
  await expect.poll(async () => (await pixel(page.getByTestId('photo-canvas'), 0.5, 0.5))[3]).toBe(255);
  (page as unknown as { errors: string[] }).errors = errors;
});
test.afterEach(({ page }) => expect((page as unknown as { errors: string[] }).errors).toEqual([]));

const size = (page: import('@playwright/test').Page) => page.getByTestId('open-resize');

test('rotates, flips, crops and resizes', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  await expect.poll(async () => (await pixel(canvas, 0.03, 0.03))[0]).toBeGreaterThan(200);
  const orange = await pixel(canvas, 0.03, 0.03);
  const blue = await pixel(canvas, 0.97, 0.97);

  await page.getByTestId('flip-x').click();
  await expect.poll(async () => (await pixel(canvas, 0.97, 0.03))[0]).toBeGreaterThan(200);
  near(await pixel(canvas, 0.97, 0.03), orange);
  await page.getByTestId('flip-x').click();

  await page.getByTestId('rotate-right').click();
  await expect(size(page)).toHaveText('800 × 1200');
  await expect.poll(async () => (await pixel(canvas, 0.97, 0.03))[0]).toBeGreaterThan(200);
  near(await pixel(canvas, 0.03, 0.97), blue);
  await page.getByTestId('rotate-left').click();
  await expect(size(page)).toHaveText('1200 × 800');

  await page.getByTestId('tool-crop').click();
  await page.getByRole('button', { name: '1:1' }).click();
  await page.getByTestId('apply-crop').click();
  await expect(size(page)).toHaveText('800 × 800');

  await page.getByTestId('tool-crop').click();
  const corner = page.locator('[data-testid=crop-box] [data-handle=se]');
  const from = await at(corner, 0.5, 0.5);
  const box = (await page.getByTestId('crop-box').boundingBox())!;
  await drag(page, from, { x: from.x - box.width / 2, y: from.y - box.height / 4 });
  await page.getByTestId('apply-crop').click();
  const [w, h] = (await size(page).textContent())!.split(' × ').map(Number);
  expect(Math.abs(w - 400)).toBeLessThan(6);
  expect(Math.abs(h - 600)).toBeLessThan(6);

  await size(page).click();
  await page.getByTestId('resize-w').fill('200');
  await page.getByTestId('resize-w').blur();
  await page.getByTestId('apply-resize').click();
  await expect(size(page)).toHaveText(/^200 × 30\d$|^200 × 29\d$/);
  for (let i = 0; i < 7; i++) await page.getByTestId('undo').click();
  await expect(size(page)).toHaveText('1200 × 800');
  await expect(page.getByTestId('undo')).toBeDisabled();
});

test('a flip layer mirrors only what lies beneath it', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  const rows = page.getByTestId('layer-row');
  await expect.poll(async () => (await pixel(canvas, 0.03, 0.03))[0]).toBeGreaterThan(200);
  const orange = await pixel(canvas, 0.03, 0.03);
  const isRed = async (x: number) => { const [r, g, b] = await pixel(canvas, x, 0.5); return Math.abs(r - 239) < 8 && Math.abs(g - 68) < 8 && Math.abs(b - 68) < 8; };

  // A thick red line down the left side, then a flip above it.
  await page.getByTestId('tool-line').click();
  await page.getByRole('slider', { name: '粗細' }).fill('50');
  await drag(page, await at(canvas, 0.2, 0.3), await at(canvas, 0.2, 0.7));
  await expect.poll(() => isRed(0.2)).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByTestId('flip-x').click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('水平翻轉');
  await expect.poll(() => isRed(0.8)).toBe(true);
  expect(await isRed(0.2)).toBe(false);
  near(await pixel(canvas, 0.97, 0.03), orange);

  // Moved beneath the line, it flips only the photo.
  await rows.first().click();
  await page.getByTestId('layer-down').click();
  await expect.poll(() => isRed(0.2)).toBe(true);
  expect(await isRed(0.8)).toBe(false);
  near(await pixel(canvas, 0.97, 0.03), orange);
  await page.getByTestId('layer-up').click();
  await expect.poll(() => isRed(0.8)).toBe(true);

  // Flipped layers are still grabbed and dragged where they appear.
  await drag(page, await at(canvas, 0.8, 0.5), await at(canvas, 0.6, 0.5));
  await expect.poll(() => isRed(0.6)).toBe(true);

  await rows.first().getByRole('button', { name: '隱藏' }).click();
  await expect.poll(() => isRed(0.4)).toBe(true);
  near(await pixel(canvas, 0.03, 0.03), orange);
  await rows.first().getByRole('button', { name: '顯示' }).click();

  // Applying it leaves the same picture without the extra layer.
  await rows.first().click();
  await page.getByTestId('layer-merge').click();
  await expect(rows).toHaveCount(2);
  await expect.poll(() => isRed(0.6)).toBe(true);
  near(await pixel(canvas, 0.97, 0.03), orange);
});

test('straightening leaves no empty corners', async ({ page }) => {
  await page.getByTestId('tool-crop').click();
  await setSlider(page.getByTestId('straighten'), 12);
  await page.getByTestId('apply-crop').click();
  await page.waitForTimeout(300);
  const canvas = page.getByTestId('photo-canvas');
  for (const [x, y] of [[0.01, 0.01], [0.99, 0.01], [0.01, 0.99], [0.99, 0.99]]) expect((await pixel(canvas, x, y))[3]).toBe(255);
});

test('adjusts brightness, contrast and colour, with undo', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  const before = await pixel(canvas, 0.8, 0.8);
  await setSlider(page.getByTestId('adjust-brightness'), 60);
  await expect.poll(async () => (await pixel(canvas, 0.8, 0.8))[0]).toBeGreaterThan(before[0] + 25);
  await page.getByTestId('undo').click();
  await expect.poll(async () => Math.abs((await pixel(canvas, 0.8, 0.8))[0] - before[0])).toBeLessThan(3);
  await page.getByTestId('preset-mono').click();
  await expect.poll(async () => {
    const [r, g, b] = await pixel(canvas, 0.8, 0.8);
    return Math.max(r, g, b) - Math.min(r, g, b);
  }).toBeLessThan(4);
});

test('draws arrows, shapes and text as editable layers', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  await page.getByTestId('tool-arrow').click();
  await drag(page, await at(canvas, 0.2, 0.8), await at(canvas, 0.5, 0.8));
  await expect(page.getByTestId('layer-row')).toHaveCount(2);
  near(await pixel(canvas, 0.3, 0.8), [239, 68, 68], 20);

  await page.keyboard.press('r');
  await drag(page, await at(canvas, 0.1, 0.1), await at(canvas, 0.3, 0.3));
  await expect(page.getByTestId('layer-row')).toHaveCount(3);

  await page.getByTestId('tool-text').click();
  const p = await at(canvas, 0.7, 0.5);
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId('text-content')).toBeFocused();
  await page.keyboard.type('測試 Text');
  await expect(page.getByTestId('layer-row').first()).toContainText('測試 Text');

  // Drag the arrow down: the old place shows the photo again.
  await page.keyboard.press('Escape');
  await page.getByTestId('text-content').blur();
  const grab = await at(canvas, 0.35, 0.8);
  await drag(page, grab, { x: grab.x, y: grab.y - 60 });
  await expect.poll(async () => (await pixel(canvas, 0.3, 0.8))[0]).toBeLessThan(120);
});

test('draws polygons corner by corner, with Shift for straight and diagonal edges', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  const rows = page.getByTestId('layer-row');
  const corners = page.locator('[data-testid=polygon-draft] circle');
  const click = async (fx: number, fy: number) => { const p = await at(canvas, fx, fy); await page.mouse.click(p.x, p.y); };
  const isRed = async (x: number, y: number) => { const [r, g, b] = await pixel(canvas, x, y); return Math.abs(r - 239) < 20 && Math.abs(g - 68) < 20 && Math.abs(b - 68) < 20; };

  // Sloppy clicks with Shift held still make an exact rectangle.
  await page.keyboard.press('g');
  await click(0.2, 0.2);
  await page.keyboard.down('Shift');
  await click(0.6, 0.23);
  await click(0.61, 0.7);
  await click(0.203, 0.68);
  await page.keyboard.up('Shift');
  await expect(corners).toHaveCount(4);
  await expect(rows).toHaveCount(1);
  await click(0.2, 0.2);
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('多邊形');
  await expect(corners).toHaveCount(0);
  for (const [x, y] of [[0.4, 0.2], [0.6, 0.45], [0.4, 0.7], [0.2, 0.45]]) await expect.poll(() => isRed(x, y), `${x}, ${y}`).toBe(true);
  expect(await isRed(0.4, 0.45)).toBe(false);
  await page.getByTestId('undo').click();
  await expect(rows).toHaveCount(1);

  // Backspace takes back a corner, two corners are not enough, Escape drops the lot.
  await page.keyboard.press('g');
  await click(0.3, 0.3);
  await click(0.7, 0.3);
  await click(0.7, 0.7);
  await page.keyboard.press('Backspace');
  await expect(corners).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(corners).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(corners).toHaveCount(0);
  await expect(rows).toHaveCount(1);

  // Dragging draws the first edge, and a double-click ends the shape where it lands.
  await drag(page, await at(canvas, 0.3, 0.3), await at(canvas, 0.7, 0.3));
  await expect(corners).toHaveCount(2);
  const last = await at(canvas, 0.7, 0.7);
  await page.mouse.dblclick(last.x, last.y);
  await expect(rows).toHaveCount(2);
  await expect.poll(() => isRed(0.5, 0.5)).toBe(true);
});

test('drags single corners of a finished polygon', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  const dots = page.getByTestId('polygon-corner');
  const place = async (i: number) => {
    const [d, c] = [(await dots.nth(i).boundingBox())!, (await canvas.boundingBox())!];
    return [(d.x + d.width / 2 - c.x) / c.width, (d.y + d.height / 2 - c.y) / c.height];
  };
  const isAt = (i: number, x: number, y: number) => expect.poll(async () => { const p = await place(i); return Math.hypot(p[0] - x, p[1] - y); }, `corner ${i}`).toBeLessThan(0.004);
  await page.keyboard.press('g');
  for (const [x, y] of [[0.2, 0.3], [0.5, 0.3], [0.5, 0.7], [0.2, 0.7]]) { const p = await at(canvas, x, y); await page.mouse.click(p.x, p.y); }
  await page.keyboard.press('Enter');
  await expect(dots).toHaveCount(4);

  await drag(page, await at(dots.nth(2), 0.5, 0.5), await at(canvas, 0.7, 0.6));
  await isAt(2, 0.7, 0.6);
  await isAt(0, 0.2, 0.3);
  await isAt(1, 0.5, 0.3);
  await isAt(3, 0.2, 0.7);

  // With Shift it comes back square, though the pointer is a little off.
  await page.keyboard.down('Shift');
  await drag(page, await at(dots.nth(2), 0.5, 0.5), await at(canvas, 0.503, 0.705));
  await page.keyboard.up('Shift');
  await isAt(2, 0.5, 0.7);

  // Each drag is one step to undo, and corners are where they appear under a flip.
  await page.getByTestId('undo').click();
  await isAt(2, 0.7, 0.6);
  await page.keyboard.press('Escape');
  await page.getByTestId('flip-x').click();
  await page.getByTestId('layer-row').nth(1).click();
  await isAt(2, 0.3, 0.6);
  await drag(page, await at(dots.nth(2), 0.5, 0.5), await at(canvas, 0.4, 0.8));
  await isAt(2, 0.4, 0.8);
  await isAt(0, 0.8, 0.3);
});

test('mosaic and blur hide what is beneath and can be removed again', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  await page.getByTestId('tool-line').click();
  await drag(page, await at(canvas, 0.6, 0.5), await at(canvas, 0.8, 0.5));
  const plain = (await pixel(canvas, 0.7, 0.5))[0];
  expect(plain).toBeGreaterThan(200);
  for (const tool of ['tool-mosaic', 'tool-blur']) {
    await page.getByTestId(tool).click();
    await drag(page, await at(canvas, 0.55, 0.4), await at(canvas, 0.85, 0.6));
    await expect.poll(async () => (await pixel(canvas, 0.7, 0.5))[0], tool).toBeLessThan(plain - 15);
    await page.getByTestId('layer-delete').click();
    await expect.poll(async () => (await pixel(canvas, 0.7, 0.5))[0]).toBeGreaterThan(plain - 3);
  }
});

test('manages layers: order, visibility, duplicate, merge, delete', async ({ page }) => {
  await choose(page, page.getByTestId('add-image'), ['portrait.jpg']);
  const rows = page.getByTestId('layer-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('portrait');
  await page.getByTestId('layer-down').click();
  await expect(rows.first()).toContainText('photo');
  await page.getByTestId('layer-up').click();
  const canvas = page.getByTestId('photo-canvas');
  const covered = await pixel(canvas, 0.5, 0.5);
  await rows.first().getByRole('button', { name: '隱藏' }).click();
  await expect.poll(async () => String(await pixel(canvas, 0.5, 0.5))).not.toBe(String(covered));
  await rows.first().getByRole('button', { name: '顯示' }).click();
  await page.getByTestId('layer-duplicate').click();
  await expect(rows).toHaveCount(3);
  await page.getByTestId('layer-merge').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('layer-delete').click();
  await expect(rows).toHaveCount(1);
});

test('stitches several pictures', async ({ page }) => {
  await page.getByTestId('open-stitch').click();
  await choose(page, page.getByTestId('stitch-add'), ['photo.png', 'portrait.jpg', 'photo.png']);
  await expect(page.getByTestId('create-stitch')).toBeEnabled();
  await page.getByRole('button', { name: '直向' }).click();
  await page.getByTestId('create-stitch').click();
  await expect(size(page)).toHaveText('1232 × 3464');
  await expect(page.getByTestId('layer-row')).toHaveCount(3);
});

for (const [format, magic] of [['image/jpeg', 'ffd8ff'], ['image/png', '89504e47'], ['image/webp', '52494646']] as const) {
  test(`exports ${format} at full size`, async ({ page }) => {
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-format').selectOption(format);
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('do-export').click()]);
    const bytes = await readFile(await file.path());
    expect(bytes.toString('hex', 0, magic.length / 2)).toBe(magic);
    const dims = await page.evaluate(async ([b64, type]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:${type};base64,${b64}`)).blob());
      return [bmp.width, bmp.height];
    }, [bytes.toString('base64'), format] as const);
    expect(dims).toEqual([1200, 800]);
  });
}

test('saves a project file, reopens it, and restores drafts after a reload', async ({ page }) => {
  await page.getByTestId('tool-rect').click();
  const canvas = page.getByTestId('photo-canvas');
  await drag(page, await at(canvas, 0.2, 0.2), await at(canvas, 0.6, 0.6));
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-project').click()]);
  expect(file.suggestedFilename()).toBe('photo.pixlet');
  const saved = await file.path();
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByTestId('resume-photo').click();
  await expect(page.getByTestId('layer-row')).toHaveCount(2);
  await page.getByTestId('go-home').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('open-project').click()]);
  await chooser.setFiles({ name: 'x.pixlet', mimeType: '', buffer: await readFile(saved) });
  await expect(page.getByTestId('layer-row')).toHaveCount(2);
  near(await pixel(canvas, 0.8, 0.8), [42, 111, 143], 12);
});

test('crops one picture on its own and snaps to edges', async ({ page }) => {
  const canvas = page.getByTestId('photo-canvas');
  const rows = page.getByTestId('layer-row');
  const crop = page.getByTestId('crop-box');
  const doubleClick = async (fx: number, fy: number) => { const p = await at(canvas, fx, fy); await page.mouse.dblclick(p.x, p.y); };
  const handle = (name: string) => at(page.locator(`[data-handle=${name}]`), 0.5, 0.5);

  // A lone picture that fills the canvas is cropped together with it.
  await doubleClick(0.5, 0.5);
  await expect(page.getByTestId('straighten')).toBeVisible();
  await page.keyboard.press('Escape');

  // A second picture on top: 1200 × 800 canvas, so x = 0.5 is 600.
  await choose(page, page.getByTestId('add-image'), ['photo.png']);
  await expect(rows).toHaveCount(2);
  const edge = await at(canvas, 0.5, 0.5);

  // Resizing stops at the centre line although the pointer is a little off.
  await drag(page, await handle('se'), { x: edge.x + 4, y: edge.y + 3 });
  const body = page.locator('.gizmo .body');
  await expect.poll(async () => { const b = (await body.boundingBox())!; return Math.abs(b.x + b.width - edge.x); }).toBeLessThan(1.6);
  // With Alt it goes where the pointer goes.
  await page.keyboard.down('Alt');
  await drag(page, await handle('se'), { x: edge.x + 4, y: edge.y + 3 });
  await page.keyboard.up('Alt');
  expect((await handle('se')).x - edge.x).toBeGreaterThan(2);
  await page.getByTestId('undo').click();

  // Cropping it leaves the canvas and the picture beneath alone.
  await rows.last().getByRole('button', { name: '隱藏' }).click();
  await doubleClick(0.25, 0.25);
  await expect(crop).toBeVisible();
  await expect(page.getByTestId('straighten')).toHaveCount(0);
  const from = await handle('e');
  const quarter = await at(canvas, 0.25, 0.25);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(quarter.x, from.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Enter');
  await expect(crop).toHaveCount(0);
  await expect.poll(async () => (await pixel(canvas, 0.2, 0.25))[3]).toBe(255);
  await expect.poll(async () => (await pixel(canvas, 0.3, 0.25))[3]).toBe(0);

  // The rest is still there: crop again, back to all of it, and finish by clicking outside.
  await doubleClick(0.1, 0.25);
  await expect.poll(async () => (await pixel(canvas, 0.3, 0.25))[3]).toBe(255);
  // Snaps to the canvas centre line, which is also where the whole picture ends.
  await drag(page, await handle('e'), { x: edge.x - 4, y: from.y });
  await expect(page.locator('.gizmo .guide')).toHaveCount(0);
  const outside = await at(canvas, 0.8, 0.8);
  await page.mouse.click(outside.x, outside.y);
  await expect(crop).toHaveCount(0);
  await expect.poll(async () => (await pixel(canvas, 0.49, 0.25))[3]).toBe(255);
  await expect.poll(async () => (await pixel(canvas, 0.51, 0.25))[3]).toBe(0);

  // Escape changes nothing.
  await page.getByTestId('crop-layer').click();
  await drag(page, await handle('s'), await at(canvas, 0.25, 0.2));
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await pixel(canvas, 0.25, 0.45))[3]).toBe(255);
  await page.keyboard.press('Escape');
  await expect(size(page)).toHaveText('1200 × 800');
});
