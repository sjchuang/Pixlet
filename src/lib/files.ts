import { t } from './i18n';

/** For file dialogs. Systems rarely know .pgm as a picture, so it is named. */
export const IMAGE_ACCEPT = 'image/*,.pgm';
export const isPgmName = (name: string) => /\.pgm$/i.test(name);
export const isPicture = (f: File) => f.type.startsWith('image/') || isPgmName(f.name);

/* The File System Access API is Chromium-only, so its types are declared here. */
interface PickerWindow {
  showSaveFilePicker?: (o: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandle>;
}

/** Where a result goes: a file the user chose, or the browser's download folder. */
export interface SaveTarget {
  name: string;
  /** Present when the user picked a file; large exports can stream straight into it. */
  handle: FileSystemFileHandle | null;
  write(blob: Blob): Promise<void>;
}

export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    document.body.append(input);
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => done([...(input.files ?? [])]));
    input.addEventListener('cancel', () => done([]));
    input.click();
  });
}

/** Saves without asking. The browser puts it in the download folder and numbers a name that is taken. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const sanitize = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'pixlet';

/**
 * Asks where to save. Call it directly from a click: browsers only open the dialog then.
 * Returns null when the user cancels.
 */
export async function chooseSaveTarget(suggested: string, ext: string, mime: string): Promise<SaveTarget | null> {
  const name = `${sanitize(suggested)}.${ext}`;
  const picker = (window as PickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker.call(window, {
        suggestedName: name,
        types: [{ description: t('Pixlet 匯出檔', 'Pixlet export'), accept: { [mime]: [`.${ext}`] } }],
      });
      return {
        name: handle.name,
        handle,
        async write(blob) {
          const w = await handle.createWritable();
          await w.write(blob);
          await w.close();
        },
      };
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return null;
      console.warn('Save dialog unavailable, downloading instead', e);
    }
  }
  return { name, handle: null, write: async (blob) => download(blob, name) };
}
