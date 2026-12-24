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

const KEY = 'pixlet.autoUpdate';
const EVERY = 6 * 60 * 60 * 1000;
const read = () => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};
export const autoUpdate = signal(read());
export function setAutoUpdate(on: boolean) {
  autoUpdate.value = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* storage unavailable */
  }
  if (on) void checkForUpdate();
}

export async function checkForUpdate() {
  if (!canUpdate || ['checking', 'downloading', 'ready', 'installing'].includes(updateState.peek().status)) return;
  updateState.value = { status: 'checking' };
  let version: string | undefined;
  try {
    const found = await invoke<{ version: string; kind: 'installed' | 'portable' | 'pip' } | null>('update_check');
    if (!found) updateState.value = { status: 'latest' };
    else if (found.kind === 'pip') updateState.value = { status: 'pip', version: found.version };
    else {
      const next = (version = found.version);
      updateState.value = { status: 'downloading', version: next, ratio: 0 };
      const onProgress = new Channel<number>((ratio) => {
        if (updateState.peek().status === 'downloading') updateState.value = { status: 'downloading', version: next, ratio };
      });
      await invoke('update_download', { onProgress });
      updateState.value = { status: 'ready', version: next };
    }
  } catch (e) {
    console.warn('update', e);
    updateState.value = { status: 'failed', error: String(e), version };
  }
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
