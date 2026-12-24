// Checks that a running copy of Pixlet updates itself and opens again.
// Usage: node scripts/update-windows.mjs <path to pixlet.exe> <file to offer as the new release> <screenshot>
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, resolve } from 'node:path';

const [exe, offer, shot] = process.argv.slice(2).map((p) => resolve(p));
const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, test, seconds = 90) {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await test();
    if (v) return v;
    await wait(500);
  }
  throw new Error(`Timed out: ${what}`);
}

// An extra byte makes the copy on disk differ from a fresh one, so a replacement can be told apart.
const fresh = sha256(exe);
appendFileSync(exe, '\0');

const file = readFileSync(offer);
const server = createServer((req, res) => {
  if (req.url === '/file') return res.end(file);
  const url = `http://127.0.0.1:${server.address().port}/file`;
  res.end(JSON.stringify({ tag_name: 'v99.0.0', assets: [{ name: basename(offer), browser_download_url: url, digest: `sha256:${sha256(offer)}`, size: file.length }] }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const app = spawn(exe, { env: { ...process.env, PIXLET_RELEASE_URL: `http://127.0.0.1:${server.address().port}/latest` }, stdio: 'inherit' });
let gone = false;
app.on('exit', () => (gone = true));
const connect = async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => null);
  const page = browser?.contexts()[0]?.pages()[0];
  return page ? { browser, page } : null;
};
try {
  const { browser, page } = await until('the window opens', connect);
  const button = page.getByTestId('restart-update');
  await button.waitFor({ timeout: 60_000 }).catch(async (e) => {
    console.log('update status:', await page.getByTestId('update-status').innerText());
    throw e;
  });
  await page.screenshot({ path: shot });
  console.log('ok   downloads the update and offers a restart');
  await button.click().catch(() => {}); // The window may close before the click is answered.
  await until('the old program closes', () => gone);
  await browser.close().catch(() => {});
  await until('the program is replaced', () => existsSync(exe) && sha256(exe) === fresh);
  console.log('ok   replaces the program');
  const again = await until('Pixlet opens again', connect);
  await again.page.getByTestId('start-video').waitFor();
  console.log('ok   opens again');
  await until('the old copy is removed', () => !existsSync(exe.replace(/exe$/, 'old')));
  await again.browser.close().catch(() => {});
} finally {
  try {
    execFileSync('taskkill', ['/F', '/T', '/IM', basename(exe)], { stdio: 'ignore' });
  } catch {
    // Already gone.
  }
  for (let i = 0; i < 20 && (await fetch('http://127.0.0.1:9222/json/version').catch(() => null)); i++) await wait(500);
}
process.exit();
