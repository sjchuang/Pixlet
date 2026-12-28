import { type Page, expect, test } from '@playwright/test';
import { choose, open } from './helpers';

/** Stands in for the desktop shell, answering the page's update commands. */
async function shell(page: Page, answer: { version: string; kind: string; beta?: string } | null, failFirst = false) {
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
        invoke: async (name: string, args: { beta?: boolean; onProgress?: { id: number } }) => {
          calls.push(name);
          if (name === 'update_check') return found && args.beta && found.beta ? { ...found, version: found.beta } : found;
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
  await shell(page, { version: '9.9.0', kind: 'installed' });
  await open(page, null);
  await expect(page.getByTestId('update-status')).toHaveText('Downloading 9.9.0… 40%', { timeout: 10_000 });
  await expect(page.getByTestId('restart-update')).toHaveCount(0);

  await page.getByTestId('start-photo').click();
  await choose(page, page.getByTestId('empty-open'), ['photo.png']);
  await expect(page.getByTestId('layer-row')).toHaveCount(1);
  await expect(page.getByTestId('update-progress')).toHaveText('Downloading v9.9.0 · 40%');
  await page.evaluate(() => (window as unknown as { finishDownload: () => void }).finishDownload());
  await expect(page.getByTestId('restart-update')).toHaveText('Restart to update to v9.9.0');
  expect(await calls(page)).not.toContain('update_install');

  await page.getByTestId('flip-x').click();
  await page.getByTestId('restart-update').click();
  await expect.poll(() => calls(page)).toContain('update_install');
  await page.reload();
  await page.getByTestId('resume-photo').click();
  await expect(page.getByTestId('layer-row')).toHaveCount(2);
});

test('leaves pip copies to pip, and automatic checks can be turned off', async ({ page }) => {
  await shell(page, { version: '9.9.0', kind: 'pip' });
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
  await shell(page, { version: '9.9.0', kind: 'portable' }, true);
  await open(page, null);
  await page.getByTestId('retry-update').click({ timeout: 10_000 });
  await expect(page.getByTestId('update-progress')).toBeVisible();
  await page.evaluate(() => (window as unknown as { finishDownload: () => void }).finishDownload());
  await expect(page.getByTestId('restart-update')).toBeVisible();
});

test('offers betas only while Beta Updates is on', async ({ page }) => {
  const finish = () => page.evaluate(() => (window as unknown as { finishDownload: () => void }).finishDownload());
  await shell(page, { version: '9.9.0', beta: '9.9.10', kind: 'installed' });
  await open(page, null);
  await expect(page.getByTestId('update-status')).toHaveText('Downloading 9.9.0… 40%', { timeout: 10_000 });
  await page.getByTestId('open-settings').click();
  const dialog = page.getByRole('dialog');
  const beta = dialog.getByLabel('Beta Updates');
  await expect(beta).not.toBeChecked();

  // Changing it in the middle of a download drops that one and looks again.
  await beta.check();
  await expect(page.getByTestId('update-progress')).toHaveCount(0);
  await finish();
  await expect(page.getByTestId('update-progress')).toHaveText('Downloading v9.9.10 Beta · 40%');
  await finish();
  await expect(dialog.getByTestId('restart-update')).toHaveText('Restart to update to v9.9.10 Beta');

  // The choice is kept, and turning it off takes back a beta that was ready.
  await page.reload();
  await expect(page.getByTestId('update-progress')).toHaveText('Downloading v9.9.10 Beta · 40%', { timeout: 10_000 });
  await finish();
  await expect(page.getByTestId('restart-update')).toBeVisible();
  await page.getByTestId('open-settings').click();
  await beta.uncheck();
  await expect(page.getByTestId('restart-update')).toHaveCount(0);
  await expect(page.getByTestId('update-progress')).toHaveText('Downloading v9.9.0 · 40%');
});

test('tells pip copies how to get a beta', async ({ page }) => {
  await shell(page, { version: '9.9.0', beta: '9.9.1', kind: 'pip' });
  await open(page, null);
  await page.getByTestId('open-settings').click();
  await page.getByRole('dialog').getByLabel('Beta Updates').check();
  await expect(page.getByRole('dialog')).toContainText('pip install -U --pre pixlet');
});
