import { type Page, expect, test } from '@playwright/test';
import { choose, open } from './helpers';

/** Stands in for the desktop shell, answering the page's update commands. */
async function shell(page: Page, answer: { version: string; kind: string } | null, failFirst = false) {
  await page.addInitScript(({ found, failFirst }) => {
    const calls: string[] = [];
    const callbacks = new Map<number, (m: unknown) => void>();
    let finish = () => {};
    Object.assign(window, {
      isTauri: true,
      calls,
      finishDownload: () => finish(),
      __TAURI_INTERNALS__: {
        transformCallback: (f: (m: unknown) => void) => (callbacks.set(callbacks.size + 1, f), callbacks.size),
        unregisterCallback: () => {},
        invoke: async (name: string, args: { onProgress?: { id: number } }) => {
          calls.push(name);
          if (name === 'update_check') return found;
          if (name === 'update_download') {
            if (failFirst && calls.filter((c) => c === name).length === 1) throw 'connection lost';
            callbacks.get(args.onProgress!.id)!({ index: 0, message: 0.4 });
            await new Promise<void>((r) => (finish = r));
          }
          return null;
        },
      },
    });
  }, { found: answer, failFirst });
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { calls: string[] }).calls);

test('downloads an update in the background, then restarts on request with work saved', async ({ page }) => {
  await shell(page, { version: '9.9.9', kind: 'installed' });
  await open(page, null);
  await expect(page.getByTestId('update-status')).toHaveText('Downloading 9.9.9… 40%', { timeout: 10_000 });
  await expect(page.getByTestId('restart-update')).toHaveCount(0);

  await page.getByTestId('start-photo').click();
  await choose(page, page.getByTestId('empty-open'), ['photo.png']);
  await expect(page.getByTestId('layer-row')).toHaveCount(1);
  await expect(page.getByTestId('update-progress')).toHaveText('Downloading v9.9.9 · 40%');
  await page.evaluate(() => (window as unknown as { finishDownload: () => void }).finishDownload());
  await expect(page.getByTestId('restart-update')).toHaveText('Restart to update to v9.9.9');
  expect(await calls(page)).not.toContain('update_install');

  await page.getByTestId('flip-x').click();
  await page.getByTestId('restart-update').click();
  await expect.poll(() => calls(page)).toContain('update_install');
  await page.reload();
  await page.getByTestId('resume-photo').click();
  await expect(page.getByTestId('layer-row')).toHaveCount(2);
});

test('leaves pip copies to pip, and automatic checks can be turned off', async ({ page }) => {
  await shell(page, { version: '9.9.9', kind: 'pip' });
  await open(page, null);
  await page.getByTestId('update-status').click();
  await expect(page.getByRole('dialog')).toContainText('pip install -U pixlet');
  await page.getByRole('dialog').getByText('Check for and download').click();
  await page.reload();
  await page.waitForTimeout(3500);
  expect(await calls(page)).toEqual([]);
});

test('says so when there is nothing new', async ({ page }) => {
  await shell(page, null);
  await open(page, null);
  await expect(page.getByTestId('update-status')).toHaveText('You have the latest version', { timeout: 10_000 });
});

test('offers another try when the download fails', async ({ page }) => {
  await shell(page, { version: '9.9.9', kind: 'portable' }, true);
  await open(page, null);
  await page.getByTestId('retry-update').click({ timeout: 10_000 });
  await expect(page.getByTestId('update-progress')).toBeVisible();
  await page.evaluate(() => (window as unknown as { finishDownload: () => void }).finishDownload());
  await expect(page.getByTestId('restart-update')).toBeVisible();
});
