// Drives the packaged Windows app through WebView2's debugging port: import, edit, export, save.
// Usage: node scripts/smoke-windows.mjs <path to pixlet.exe> <output folder> [--open-only]
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';

const [exe, out] = process.argv.slice(2, 4).map((p) => resolve(p));
const openOnly = process.argv.includes('--open-only');
mkdirSync(out, { recursive: true });
const fixture = (n) => resolve('tests/fixtures', n);
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) process.exitCode = 1;
};

const app = spawn(exe, { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222 --autoplay-policy=no-user-gesture-required' }, stdio: 'inherit' });
app.on('exit', (code) => console.log(`Pixlet exited with ${code}`));
app.on('error', (e) => console.log(String(e)));
let browser;
let reason;
for (let i = 0; i < 60 && !browser; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch((e) => void (reason = e));
}
if (!browser) throw new Error(`Could not reach the app window: ${reason}`);

const run = async () => {
  // The debugging port can answer a moment before the window has its page.
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30_000 }));
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.getByTestId('start-video').waitFor();
  console.log('page:', page.url(), '|', await page.locator('.home > footer').innerText());
  await page.screenshot({ path: join(out, 'home.png') });
  if (openOnly) {
    check(errors.length === 0, `opens ${exe} ${errors.join('; ')}`);
    return;
  }

  const choose = async (id, files) => {
    const [c] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId(id).click()]);
    await c.setFiles(files.map(fixture));
  };

  await page.getByTestId('start-video').click();
  await choose('import-media', ['h264.mp4', 'blue.webm', 'music.mp3']);
  await page.getByTestId('clip-audio').waitFor();
  check((await page.getByTestId('clip-video').count()) === 2, 'imports H.264, VP9 and MP3');
  await page.getByTestId('tl-fit').click();
  await page.getByTestId('cut').click();
  // The clock follows the sound device, which a fresh machine can take a second or more to open.
  const pressed = Date.now();
  await page.getByTestId('play').click();
  let clock;
  do {
    await page.waitForTimeout(100);
    clock = await page.getByTestId('clock').innerText();
  } while (parseFloat(clock.split(':')[1]) < 1 && Date.now() - pressed < 10_000);
  check(parseFloat(clock.split(':')[1]) >= 1, `plays (${clock} after ${Date.now() - pressed} ms)`);
  await page.getByTestId('play').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, 'video.png') });

  // Playwright takes over downloads when it connects; hand them back, so the file lands where a user's would.
  await (await browser.newBrowserCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'default' });
  const downloads = join(homedir(), 'Downloads');
  const shots = () => (existsSync(downloads) ? readdirSync(downloads) : []).filter((n) => /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d.*\.png$/.test(n));
  const old = shots();
  await page.getByTestId('screenshot').click();
  let shot;
  for (let i = 0; i < 20 && !shot; i++) {
    await page.waitForTimeout(500);
    shot = shots().find((n) => !old.includes(n));
  }
  check(shot && readFileSync(join(downloads, shot)).toString('latin1', 1, 4) === 'PNG', `saves a screenshot to Downloads (${shot})`);

  // The native save dialog, answered from the keyboard.
  const saved = join(out, 'smoke.pixlet');
  rmSync(saved, { force: true });
  check(await page.evaluate(() => isSecureContext && 'showSaveFilePicker' in window), 'save dialog is available');
  await page.getByTestId('save-project').click();
  await page.waitForTimeout(4000);
  try {
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.SendKeys]::SendWait('${saved}'); Start-Sleep 1; [Windows.Forms.SendKeys]::SendWait('{ENTER}')`]);
  } catch (e) {
    console.log(String(e));
  }
  for (let i = 0; i < 20 && !existsSync(saved); i++) await page.waitForTimeout(500);
  await page.waitForTimeout(1000);
  check(existsSync(saved) && readFileSync(saved).toString('latin1', 0, 8) === 'PIXLET01', 'saves a project through the Windows dialog');

  // Export into private storage, so the result can be read back.
  await page.evaluate(() => {
    window.showSaveFilePicker = async (o) => (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true });
  });
  for (const [format, video, audio] of [['mp4', 'avc', 'aac'], ['webm', 'vp9', 'opus']]) {
    let converted = false;
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-format').selectOption(format);
    await page.getByTestId('export-size').selectOption('720');
    const t0 = Date.now();
    await page.getByTestId('do-export').click();
    const done = page.locator('.notice', { hasText: `.${format}` });
    while (!(await done.count())) {
      converted ||= (await page.getByTestId('busy').allInnerTexts()).some((s) => s.includes('FFmpeg'));
      if (Date.now() - t0 > 240_000) throw new Error(`${format} export timed out`);
      await page.waitForTimeout(100);
    }
    console.log(await done.innerText(), `${Date.now() - t0} ms, FFmpeg used: ${converted}`);
    const b64 = await page.evaluate(async (ext) => {
      const dir = await navigator.storage.getDirectory();
      for await (const [name, h] of dir.entries()) {
        if (!name.endsWith(ext)) continue;
        const bytes = new Uint8Array(await (await h.getFile()).arrayBuffer());
        let s = '';
        for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(s);
      }
    }, format);
    const input = new Input({ source: new BufferSource(new Uint8Array(Buffer.from(b64 ?? '', 'base64'))), formats: ALL_FORMATS });
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    const got = `${await v?.getCodec()}/${await a?.getCodec()} ${(await input.computeDuration()).toFixed(2)} s`;
    check((await v?.getCodec()) === video && (await a?.getCodec()) === audio, `exports ${format}: ${got}`);
  }

  await page.getByTestId('import-media').isVisible();
  const before = await page.getByTestId('clip-video').count();
  await choose('import-media', ['legacy.avi']);
  await page.waitForFunction((n) => document.querySelectorAll('[data-testid=clip-video]').length > n, before, { timeout: 90_000 });
  check(true, 'converts AVI with FFmpeg');

  await page.getByTestId('go-home').click();
  await page.getByTestId('start-photo').click();
  await choose('empty-open', ['photo.png']);
  await page.getByTestId('preset-vivid').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, 'photo.png') });
  check(errors.length === 0, `no page errors ${errors.join('; ')}`);
};

try {
  await run();
} finally {
  await browser.close().catch(() => {});
  app.kill();
  // The pip command starts the program and leaves, so that one is closed by name.
  try {
    execFileSync('taskkill', ['/F', '/T', '/IM', 'pixlet.exe'], { stdio: 'ignore' });
  } catch {
    // Already gone.
  }
  // The next run needs the port.
  for (let i = 0; i < 20 && (await fetch('http://127.0.0.1:9222/json/version').catch(() => null)); i++) await new Promise((r) => setTimeout(r, 500));
}
process.exit();
