import type { FFmpeg } from '@ffmpeg/ffmpeg';
import coreURL from '@ffmpeg/core?url';
import wasmURL from '@ffmpeg/core/wasm?url';

/**
 * FFmpeg covers what the platform's own codecs cannot: importing formats the browser cannot
 * decode, writing H.264/AAC where no encoder is built in, and GIF. It is large, so it loads on
 * first use only.
 */
let instance: Promise<FFmpeg> | null = null;
let tail = '';

async function load(): Promise<FFmpeg> {
  const { FFmpeg } = await import('@ffmpeg/ffmpeg');
  const ff = new FFmpeg();
  ff.on('log', ({ message }) => {
    tail = (tail + '\n' + message).slice(-2000);
  });
  await ff.load({
    coreURL: new URL(coreURL, document.baseURI).href,
    wasmURL: new URL(wasmURL, document.baseURI).href,
  });
  return ff;
}

const getFFmpeg = () =>
  (instance ??= load().catch((e) => {
    instance = null;
    throw e;
  }));

let queue: Promise<unknown> = Promise.resolve();

export interface FFmpegJob {
  input: Blob;
  /** Arguments between the input and the output file. */
  args: string[];
  outExt: string;
  outType: string;
  /** Seconds of output, for progress. */
  duration?: number;
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
}

/** Runs one conversion at a time; the WebAssembly build is single-threaded. */
export function runFFmpeg(job: FFmpegJob): Promise<Blob> {
  const next = queue.then(() => execute(job));
  queue = next.catch(() => {});
  return next;
}

async function execute({ input, args, outExt, outType, duration, onProgress, signal }: FFmpegJob): Promise<Blob> {
  signal?.throwIfAborted();
  const ff = await getFFmpeg();
  const out = `out.${outExt}`;
  const progress = ({ time }: { time: number }) => {
    if (duration) onProgress?.(Math.min(1, Math.max(0, time / 1e6 / duration)));
  };
  const abort = () => {
    // A running WebAssembly job cannot be interrupted, so drop the whole worker.
    ff.terminate();
    instance = null;
  };
  signal?.addEventListener('abort', abort);
  ff.on('progress', progress);
  tail = '';
  try {
    await ff.createDir('/in').catch(() => {});
    // Mounting reads the file on demand instead of copying it into memory first.
    await ff.mount('WORKERFS' as never, { blobs: [{ name: 'input', data: input }] }, '/in');
    const code = await ff.exec(['-i', '/in/input', ...args, '-y', out]);
    if (code !== 0) throw new Error(`FFmpeg failed (${code}): ${tail.trim().split('\n').slice(-3).join(' | ')}`);
    const data = (await ff.readFile(out)) as Uint8Array<ArrayBuffer>;
    return new Blob([data], { type: outType });
  } catch (e) {
    signal?.throwIfAborted();
    throw e;
  } finally {
    signal?.removeEventListener('abort', abort);
    ff.off('progress', progress);
    if (!signal?.aborted) {
      await ff.unmount('/in').catch(() => {});
      await ff.deleteFile(out).catch(() => {});
    }
  }
}
