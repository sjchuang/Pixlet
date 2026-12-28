import { computed, signal } from '@preact/signals';
import { getGif, showMoment } from '../engine/assets';
import { GifWriter, gifSchedule } from '../lib/gif';
import { ctx2d, makeCanvas } from '../lib/util';
import type { PhotoDoc } from './model';
import { renderPhoto } from './render';
import { clock, history, playing } from './store';

/** Animated pictures in a document, longest first. The longest sets the length; shorter ones repeat. */
const animated = (d: PhotoDoc | null) =>
  [...new Set((d?.layers ?? []).flatMap((l) => (l.type === 'image' && l.visible ? [l.assetId] : [])))]
    .flatMap((id) => {
      const gif = getGif(id);
      return gif ? [{ id, gif }] : [];
    })
    .sort((a, b) => b.gif.duration - a.gif.duration);

export const animation = computed(() => {
  const all = animated(history.value);
  return all.length ? { ids: all.map((a) => a.id), duration: all[0].gif.duration, starts: all[0].gif.starts } : null;
});
/** Bumped when an animated picture shows another frame, so the stage draws again. */
export const frameTick = signal(0);

export function showAt(time: number) {
  clock.value = time;
  // Every one must move, so do not stop at the first that did.
  if ((animation.peek()?.ids ?? []).filter((id) => showMoment(id, time)).length) frameTick.value++;
}

/** Draws every frame with all layers on top. A document without animation becomes a still GIF. */
export async function exportAnimation(d: PhotoDoc, scale: number, onProgress: (ratio: number) => void): Promise<Blob> {
  const all = animated(d);
  const end = all[0]?.gif.duration ?? 0.1;
  const changes = all.flatMap(({ gif }) => {
    const at: number[] = [];
    for (let from = 0; from < end; from += gif.duration) at.push(...gif.starts.map((s) => from + s));
    return at;
  }).filter((t) => t > 0);
  const frames = gifSchedule(changes, end);
  const canvas = makeCanvas(1, 1);
  const ctx = ctx2d(canvas, { willReadFrequently: true });
  const width = Math.max(1, Math.round(d.width * scale));
  const height = Math.max(1, Math.round(d.height * scale));
  const writer = new GifWriter(width, height, all.length ? all[0].gif.loop : null);
  // Playing meanwhile would pull the same pictures to other moments.
  const wasPlaying = playing.peek();
  playing.value = false;
  try {
    for (const [i, f] of frames.entries()) {
      for (const { id } of all) showMoment(id, f.at);
      renderPhoto(canvas, d, scale);
      writer.add(ctx.getImageData(0, 0, width, height).data, f.delay);
      onProgress(i / frames.length);
      await new Promise((r) => setTimeout(r));
    }
  } finally {
    showAt(clock.peek());
    playing.value = wasPlaying;
  }
  return writer.finish();
}
