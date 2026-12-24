// Collects the licences of everything shipped in the web bundle. Run after changing dependencies.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const parts = [
  `Pixlet ${pkg.version} includes the software below.`,
  '',
  'FFmpeg runs as a WebAssembly program (@ffmpeg/core) built with x264 and other libraries, under',
  'GPL-2.0-or-later. Its complete source and build scripts are at',
  'https://github.com/ffmpegwasm/ffmpeg.wasm and https://ffmpeg.org.',
  'Mediabunny is under MPL-2.0. Its source is at https://github.com/Vanilagy/mediabunny.',
  'The desktop app is built with Tauri (Apache-2.0 or MIT), https://github.com/tauri-apps/tauri.',
];
const seen = new Set();
const add = (name) => {
  if (seen.has(name)) return;
  seen.add(name);
  const dir = join('node_modules', name);
  const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f));
  parts.push('', '='.repeat(78), `${p.name} ${p.version} (${p.license})`, '='.repeat(78), '', file ? readFileSync(join(dir, file), 'utf8').trim() : `Licensed under ${p.license}. See ${p.homepage ?? p.repository?.url ?? ''}`);
  for (const d of Object.keys(p.dependencies ?? {})) if (!d.startsWith('@types/') && existsSync(join('node_modules', d))) add(d);
};
Object.keys(pkg.dependencies).forEach(add);
writeFileSync('public/THIRD_PARTY_NOTICES.txt', parts.join('\n') + '\n');
console.log([...seen].join('\n'));
