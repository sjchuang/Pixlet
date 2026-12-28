import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { signal } from '@preact/signals';

/**
 * Keeps the desktop program up to date: looks for a newer release, downloads it in the background
 * and leaves the restart to the user. The work itself is in src-tauri/src/update.rs.
 */
export type UpdateState =
  | { status: 'idle' | 'checking' | 'latest' }
  | { status: 'downloading'; version: string; ratio: number }
  | { status: 'ready' | 'installing'; version: string }
  /** Installed with pip, which has to do the upgrade itself. */
  | { status: 'pip'; version: string }
  /** The version is known when it was found but could not be downloaded. */
  | { status: 'failed'; error: string; version?: string };

export const canUpdate = isTauri();
export const updateState = signal<UpdateState>({ status: 'idle' });

/** Stable versions are x.y.0; every other patch number is a beta. */
export const isBeta = (version: string) => !version.endsWith('.0');

const EVERY = 6 * 60 * 60 * 1000;
function setting(key: string, fallback: boolean) {
  let value = fallback;
  try {
    value = (localStorage.getItem(key) ?? (fallback ? 'on' : 'off')) === 'on';
  } catch {
    /* storage unavailable */
  }
  const on = signal(value);
  const set = (next: boolean) => {
    on.value = next;
    try {
      localStorage.setItem(key, next ? 'on' : 'off');
    } catch {
      /* storage unavailable */
    }
  };
  return [on, set] as const;
}

const [autoUpdate, storeAuto] = setting('pixlet.autoUpdate', true);
const [betaUpdates, storeBeta] = setting('pixlet.betaUpdates', false);
export { autoUpdate, betaUpdates };

export function setAutoUpdate(on: boolean) {
  storeAuto(on);
  if (on) void checkForUpdate();
}

/** What was found under the other choice no longer counts, even if it is downloaded already. */
export function setBetaUpdates(on: boolean) {
  storeBeta(on);
  if (updateState.peek().status === 'installing') return;
  if (busy) {
    // The running check starts over once it is done, unless the choice is changed back.
    updateState.value = { status: 'checking' };
    return;
  }
  updateState.value = { status: 'idle' };
  if (autoUpdate.peek()) void checkForUpdate();
}

let busy = false;
export async function checkForUpdate() {
  if (!canUpdate || busy || ['ready', 'installing'].includes(updateState.peek().status)) return;
  busy = true;
  const beta = betaUpdates.peek();
  const show = (s: UpdateState) => {
    if (betaUpdates.peek() === beta) updateState.value = s;
  };
  show({ status: 'checking' });
  let version: string | undefined;
  let downloading = false;
  try {
    const found = await invoke<{ version: string; kind: 'installed' | 'portable' | 'pip' } | null>('update_check', { beta });
    if (!found) show({ status: 'latest' });
    else if (found.kind === 'pip') show({ status: 'pip', version: found.version });
    else if (betaUpdates.peek() === beta) {
      const next = (version = found.version);
      downloading = true;
      show({ status: 'downloading', version: next, ratio: 0 });
      const onProgress = new Channel<number>((ratio) => {
        if (downloading) show({ status: 'downloading', version: next, ratio });
      });
      await invoke('update_download', { onProgress });
      downloading = false;
      show({ status: 'ready', version: next });
    }
  } catch (e) {
    downloading = false;
    console.warn('update', e);
    show({ status: 'failed', error: String(e), version });
  }
  busy = false;
  if (betaUpdates.peek() !== beta) void checkForUpdate();
}

/** Closes Pixlet, puts the new version in place and opens it again. */
export async function installUpdate() {
  const s = updateState.peek();
  if (s.status !== 'ready') return;
  updateState.value = { status: 'installing', version: s.version };
  try {
    await invoke('update_install');
  } catch (e) {
    updateState.value = s;
    throw e;
  }
}

export function startUpdates() {
  if (!canUpdate) return;
  const auto = () => void (autoUpdate.peek() && checkForUpdate());
  setTimeout(auto, 3000);
  setInterval(auto, EVERY);
}
