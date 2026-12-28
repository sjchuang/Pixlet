import { signal, useComputed, useSignalEffect } from '@preact/signals';
import {
  AudioLines, AudioWaveform, Blend, Copy, Eye, EyeOff, FoldHorizontal, Magnet, Maximize2, Plus, Scissors, Trash2, Type, Video, Volume2, VolumeX,
} from 'lucide-preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { PEAKS_PER_SECOND, assetViews, getAsset } from '../engine/assets';
import { t } from '../lib/i18n';
import { clamp, ctx2d, dragGesture, formatTime, px } from '../lib/util';
import { Button, Toggle } from '../ui/kit';
import { canDetach, closeTrackGaps, deleteSelected, detachSelected, duplicateSelected, splitAtPlayhead } from './actions';
import { isGifProject } from './exporter';
import { type Clip, EPS, type SoundClip, type Track, type TrackKind, clipEnd, hasSound, isVisual } from './model';
import { addTrack, closeGapBefore, moveClip, patchClip, patchTrack, removeTrack, trimClip } from './ops';
import { player, playing, time } from './player';
import { gainAt } from './mixer';
import { addAsset, duration, edit, history, inspectorTab, selected, selectedId } from './store';

const HEAD = 132;
const SNAP_PX = 8;
const HEIGHT: Record<TrackKind, number> = { video: 64, audio: 48, text: 34 };
/** Pixels per second. */
const scale = signal(60);
const scroll = signal({ x: 0, w: 1000 });
const snapping = signal(true);
const snapLine = signal<number | null>(null);
export const ASSET_MIME = 'application/x-pixlet-asset';

export function Timeline() {
  const box = useRef<HTMLDivElement>(null);
  const p = history.value;
  const width = useComputed(() => Math.max(scroll.value.w - HEAD, (duration.value + 8) * scale.value));

  useLayoutEffect(() => {
    const el = box.current!;
    const read = () => (scroll.value = { x: el.scrollLeft, w: el.clientWidth });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    el.addEventListener('scroll', read);
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(scale.peek() * Math.exp(-e.deltaY * 0.003), e.clientX - el.getBoundingClientRect().left - HEAD);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, []);

  // Keep the playhead in sight while playing.
  useSignalEffect(() => {
    const at = time.value * scale.value;
    const el = box.current;
    if (!playing.value || !el) return;
    const view = el.clientWidth - HEAD;
    if (at > el.scrollLeft + view - 40 || at < el.scrollLeft) el.scrollLeft = Math.max(0, at - 60);
  });

  const zoomTo = (next: number, anchor?: number) => {
    const el = box.current!;
    const s = clamp(next, 1, 600);
    const left = anchor ?? clamp(time.peek() * scale.peek() - el.scrollLeft, 0, el.clientWidth - HEAD);
    const at = (el.scrollLeft + left) / scale.peek();
    scale.value = s;
    requestAnimationFrame(() => (el.scrollLeft = at * s - left));
  };
  const fit = () => {
    const el = box.current!;
    if (duration.peek()) scale.value = clamp((el.clientWidth - HEAD - 24) / duration.peek(), 1, 600);
    el.scrollLeft = 0;
  };
  // A GIF often lasts a second or two, too small to grab at the usual zoom.
  const started = duration.value > 0;
  useEffect(() => {
    if (started && isGifProject(history.peek()!)) fit();
  }, [started]);
  const timeAt = (clientX: number) => {
    const el = box.current!;
    return Math.max(0, (clientX - el.getBoundingClientRect().left - HEAD + el.scrollLeft) / scale.peek());
  };
  const scrub = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (playing.peek()) player.pause();
    player.seek(timeAt(e.clientX));
    dragGesture(e, (_x, _y, ev) => player.seek(timeAt(ev.clientX)));
  };

  const s = selected.value;
  return (
    <section class="timeline" aria-label={t('時間軸', 'Timeline')}>
      <div class="tl-tools">
        <Button small variant="ghost" icon={Scissors} title={t('在播放頭分割 (S)', 'Split at playhead (S)')} disabled={!duration.value} onClick={splitAtPlayhead} testId="split">{t('分割', 'Split')}</Button>
        <Button small variant="ghost" icon={Trash2} title={t('刪除 (Delete)', 'Delete (Delete)')} disabled={!s} onClick={() => deleteSelected()} testId="delete-clip" />
        <Button small variant="ghost" icon={FoldHorizontal} title={t('刪除並補上空隙 (Shift+Delete)', 'Delete and close the gap (Shift+Delete)')} disabled={!s} onClick={() => deleteSelected(true)} testId="ripple-delete" />
        <Button small variant="ghost" icon={Copy} title={t('複製片段 (Ctrl+D，或 Ctrl+C 再 Ctrl+V)', 'Duplicate clip (Ctrl+D, or Ctrl+C then Ctrl+V)')} disabled={!s} onClick={duplicateSelected} />
        <Button small variant="ghost" icon={AudioLines} title={t('分離音訊', 'Detach audio')} disabled={!canDetach()} onClick={detachSelected} testId="detach-audio" />
        <span class="spacer" />
        <Button small variant="ghost" icon={Video} title={t('新增影片軌', 'Add video track')} onClick={() => edit((x) => addTrack(x, 'video'))} testId="add-video-track"><Plus size={12} /></Button>
        <Button small variant="ghost" icon={Type} title={t('新增文字軌', 'Add text track')} onClick={() => edit((x) => addTrack(x, 'text'))}><Plus size={12} /></Button>
        <Button small variant="ghost" icon={AudioWaveform} title={t('新增音訊軌', 'Add audio track')} onClick={() => edit((x) => addTrack(x, 'audio'))}><Plus size={12} /></Button>
        <Toggle icon={Magnet} label={t('自動貼齊', 'Snapping')} active={snapping.value} onClick={() => (snapping.value = !snapping.value)} />
        <input type="range" class="tl-zoom" aria-label={t('時間軸縮放', 'Timeline zoom')} min={0} max={Math.log(600)} step={0.01} value={Math.log(scale.value)}
          onInput={(e) => zoomTo(Math.exp(Number((e.target as HTMLInputElement).value)))} />
        <Button small variant="ghost" icon={Maximize2} title={t('顯示全部', 'Show everything')} onClick={fit} testId="tl-fit" />
      </div>
      <div class="tl-scroll" ref={box}>
        <div class="tl-inner" style={px({ width: HEAD + width.value })}>
          <div class="tl-ruler"><div class="tl-corner" /><Ruler onPointerDown={scrub} /></div>
          {p?.tracks.map((track) => <TrackRow key={track.id} track={track} timeAt={timeAt} scrub={scrub} />)}
          <div class="tl-rest" onPointerDown={scrub} />
          <Playhead onPointerDown={scrub} />
          {snapLine.value !== null && <div class="tl-snap" style={px({ left: HEAD + snapLine.value * scale.value })} />}
        </div>
      </div>
    </section>
  );
}

function Playhead({ onPointerDown }: { onPointerDown: (e: PointerEvent) => void }) {
  const x = time.value * scale.value;
  // Behind the track headers once scrolled past them.
  if (x < scroll.value.x - 1) return null;
  return <div class="tl-playhead" style={{ transform: `translateX(${HEAD + x}px)` }}><i onPointerDown={onPointerDown} data-testid="playhead" /></div>;
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
function Ruler({ onPointerDown }: { onPointerDown: (e: PointerEvent) => void }) {
  const pps = scale.value;
  const step = STEPS.find((s) => s * pps >= 70) ?? 3600;
  const from = Math.max(0, Math.floor(scroll.value.x / pps / step) - 1);
  const count = Math.ceil(scroll.value.w / pps / step) + 3;
  return (
    <div class="tl-ticks" onPointerDown={onPointerDown} data-testid="ruler">
      {Array.from({ length: count }, (_, i) => (from + i) * step).map((at) => (
        <span key={at} style={px({ left: at * pps, width: step * pps })}>{step < 1 ? formatTime(at).slice(0, -1) : formatTime(at, false)}</span>
      ))}
    </div>
  );
}

const KIND_LABEL: Record<TrackKind, [string, string]> = { video: ['影片', 'Video'], audio: ['音訊', 'Audio'], text: ['文字', 'Text'] };

function TrackRow({ track, timeAt, scrub }: { track: Track; timeAt: (x: number) => number; scrub: (e: PointerEvent) => void }) {
  const p = history.value!;
  const n = p.tracks.filter((x) => x.kind === track.kind).indexOf(track);
  const total = p.tracks.filter((x) => x.kind === track.kind).length;
  const patch = (x: Partial<Track>) => edit((q) => patchTrack(q, track.id, x));
  const drop = (e: DragEvent) => {
    const asset = getAsset(e.dataTransfer?.getData(ASSET_MIME) ?? '');
    if (!asset) return;
    e.preventDefault();
    e.stopPropagation();
    addAsset(asset, timeAt(e.clientX), track.id);
  };
  const cuts = track.kind === 'video' ? track.clips.slice(1).filter((c, i) => Math.abs(clipEnd(track.clips[i]) - c.start) < EPS) : [];
  return (
    <div class={`tl-track ${track.kind} ${track.hidden || track.muted ? 'off' : ''}`} style={px({ height: HEIGHT[track.kind] })} data-track={track.id} data-kind={track.kind} data-testid={`track-${track.kind}`}>
      <header>
        <span>{t(...KIND_LABEL[track.kind])}{total > 1 && ` ${total - n}`}</span>
        <div class="row tight">
          {track.kind !== 'audio' && <Button small variant="ghost" icon={track.hidden ? EyeOff : Eye} title={track.hidden ? t('顯示軌道', 'Show track') : t('隱藏軌道', 'Hide track')} onClick={() => patch({ hidden: !track.hidden })} />}
          {track.kind !== 'text' && <Button small variant="ghost" icon={track.muted ? VolumeX : Volume2} title={track.muted ? t('取消靜音', 'Unmute track') : t('軌道靜音', 'Mute track')} onClick={() => patch({ muted: !track.muted })} />}
          {!track.clips.length ? <Button small variant="ghost" icon={Trash2} title={t('刪除空軌道', 'Delete empty track')} onClick={() => edit((q) => removeTrack(q, track.id))} />
            : track.kind !== 'text' && <Button small variant="ghost" icon={FoldHorizontal} title={t('補上所有空隙', 'Close all gaps')} onClick={() => closeTrackGaps(track.id)} />}
        </div>
      </header>
      <div class="tl-lane" onPointerDown={(e) => { selectedId.value = null; scrub(e); }}
        onDragOver={(e) => { if (e.dataTransfer?.types.includes(ASSET_MIME)) e.preventDefault(); }} onDrop={drop}>
        {track.clips.map((c, i) => {
          const end = i ? clipEnd(track.clips[i - 1]) : 0;
          return c.start - end > EPS && <Gap key={`gap-${c.id}`} from={end} to={c.start} onClose={() => edit((q) => closeGapBefore(q, c.id))} />;
        })}
        {track.clips.map((c) => <ClipView key={c.id} clip={c} track={track} />)}
        {cuts.map((c) => {
          const on = isVisual(c) && !!c.transIn;
          return (
            <button type="button" key={`cut-${c.id}`} class={`tl-cut ${on ? 'on' : ''}`} style={px({ left: c.start * scale.value })} title={on ? t('編輯轉場', 'Edit transition') : t('加入轉場', 'Add transition')}
              data-testid="cut" onPointerDown={(e) => e.stopPropagation()}
              onClick={() => { selectedId.value = c.id; inspectorTab.value = 'trans'; if (!on) edit((q) => patchClip(q, c.id, { transIn: { type: 'fade', duration: 1 } })); }}>
              <Blend size={12} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The empty stretch before a clip. Pointing at it shows a button that closes it; pressing elsewhere in it still moves the playhead. */
function Gap({ from, to, onClose }: { from: number; to: number; onClose: () => void }) {
  const left = from * scale.value;
  const right = to * scale.value;
  // Centred on the part in view, so a long gap never hides its button.
  const { x, w } = scroll.value;
  const a = Math.max(left, x);
  const b = Math.min(right, x + w - HEAD);
  const label = t('刪除空隙', 'Delete gap');
  return (
    <div class="tl-gap" style={px({ left, width: right - left })} data-testid="gap">
      <button type="button" style={px({ left: (b > a ? (a + b) / 2 : (left + right) / 2) - left })} title={label} aria-label={label} data-testid="close-gap"
        onPointerDown={(e) => e.stopPropagation()} onClick={onClose}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

/** Finds the nearest clip edge or playhead for any of the moving edges. */
function snap(edges: number[], exclude: string): number {
  snapLine.value = null;
  if (!snapping.peek()) return 0;
  const targets = [0, time.peek(), ...history.peek()!.tracks.flatMap((x) => x.clips.filter((c) => c.id !== exclude).flatMap((c) => [c.start, clipEnd(c)]))];
  let best = SNAP_PX / scale.peek();
  let by = 0;
  for (const e of edges) {
    for (const target of targets) {
      if (Math.abs(target - e) < best) {
        best = Math.abs(target - e);
        by = target - e;
        snapLine.value = target;
      }
    }
  }
  return by;
}

let gesture = 0;

function ClipView({ clip: c, track }: { clip: Clip; track: Track }) {
  const pps = scale.value;
  const left = c.start * pps;
  const w = Math.max(2, c.duration * pps);
  const on = selectedId.value === c.id;

  const startMove = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.();
    selectedId.value = c.id;
    const base = history.peek()!;
    const key = `!clip-${gesture++}`;
    let outside = false;
    const rowAt = (y: number) => [...document.querySelectorAll<HTMLElement>(`[data-kind="${track.kind}"]`)].find((r) => {
      const b = r.getBoundingClientRect();
      return y >= b.top && y < b.bottom;
    })?.dataset.track;
    dragGesture(e, (dx, _dy, ev) => {
      let start = Math.max(0, c.start + dx / scale.peek());
      start = Math.max(0, start + snap([start, start + c.duration], c.id));
      const over = rowAt(ev.clientY);
      const rows = [...document.querySelectorAll<HTMLElement>(`[data-kind="${track.kind}"]`)].map((r) => r.getBoundingClientRect());
      // Dropping past the last row of this kind makes a new track there.
      outside = !over && (track.kind === 'audio' ? ev.clientY > Math.max(...rows.map((r) => r.bottom)) + 4 : ev.clientY < Math.min(...rows.map((r) => r.top)) - 4);
      history.commit(moveClip(base, c.id, start, over ?? track.id), key);
    }, (moved) => {
      snapLine.value = null;
      if (!moved || !outside) return;
      const grown = addTrack(base, track.kind);
      const fresh = grown.tracks.find((x) => !base.tracks.some((y) => y.id === x.id))!;
      const now = history.peek()!.tracks.flatMap((x) => x.clips).find((x) => x.id === c.id)!;
      history.commit(moveClip(grown, c.id, now.start, fresh.id), key);
    });
  };
  const startTrim = (edge: 'start' | 'end') => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    selectedId.value = c.id;
    const base = history.peek()!;
    const key = `!trim-${gesture++}`;
    const from = edge === 'start' ? c.start : clipEnd(c);
    const source = 'assetId' in c && c.type !== 'image' ? getAsset(c.assetId)?.duration ?? Infinity : Infinity;
    dragGesture(e, (dx) => {
      const to = from + dx / scale.peek();
      history.commit(trimClip(base, c.id, edge, to + snap([to], c.id), source), key);
    }, () => (snapLine.value = null));
  };

  return (
    <div class={`tl-clip ${c.type} ${on ? 'on' : ''}`} style={px({ left, width: w })} onPointerDown={startMove} title={c.name} data-testid={`clip-${c.type}`} data-clip={c.id}>
      {c.type === 'text' ? <span class="label">{c.style.text}</span> : <ClipBody clip={c} left={left} width={w} height={HEIGHT[track.kind] - 8} />}
      {c.type !== 'text' && w > 50 && <span class="label">{hasSound(c) && Math.abs(c.speed - 1) > 0.005 && <b>{c.speed.toFixed(2).replace(/\.?0+$/, '')}×</b>}{c.name}</span>}
      <i class="grip l" onPointerDown={startTrim('start')} data-testid="trim-start" />
      <i class="grip r" onPointerDown={startTrim('end')} data-testid="trim-end" />
    </div>
  );
}

/** Filmstrip and waveform. Only the part in view is drawn, so long clips stay cheap at any zoom. */
function ClipBody({ clip: c, left, width, height }: { clip: Exclude<Clip, { type: 'text' }>; left: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { x, w } = scroll.value;
  const from = Math.max(0, Math.floor(x - left - 50));
  const to = Math.min(width, Math.ceil(x + w - left + 50));
  const visible = to > from;
  const data = assetViews.value[c.assetId];
  const pps = scale.value;
  useEffect(() => {
    const el = ref.current;
    if (!el || !visible) return;
    const dpr = devicePixelRatio;
    el.width = Math.max(1, Math.round((to - from) * dpr));
    el.height = Math.round(height * dpr);
    const ctx = ctx2d(el);
    ctx.scale(dpr, dpr);
    ctx.translate(-from, 0);
    const wave = c.type === 'video' && c.volume > 0 && data?.peaks ? 18 : 0;
    if (c.type === 'video' && data?.strip) {
      const { frames, interval } = data.strip;
      const h = height - wave;
      const fw = (frames[0].width / frames[0].height) * h;
      for (let at = Math.floor(from / fw) * fw; at < to; at += fw) {
        const src = c.inPoint + ((at + fw / 2) / pps) * c.speed;
        const f = frames[clamp(Math.floor(src / interval), 0, frames.length - 1)];
        ctx.drawImage(f, at, 0, fw, h);
      }
    }
    if (c.type !== 'image' && data?.peaks) drawWave(ctx, c, data.peaks, from, to, pps, c.type === 'audio' ? 0 : height - wave, c.type === 'audio' ? height : wave);
  }, [c, data, from, to, pps, height, visible]);
  if (c.type === 'image') return <div class="tl-image" style={{ backgroundImage: `url(${data?.thumb})` }} />;
  return visible ? <canvas ref={ref} style={px({ left: from, width: to - from, height })} /> : null;
}

function drawWave(ctx: CanvasRenderingContext2D, c: SoundClip, peaks: Uint8Array, from: number, to: number, pps: number, top: number, h: number) {
  ctx.fillStyle = c.type === 'audio' ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.75)';
  if (c.type === 'video') {
    ctx.save();
    ctx.fillStyle = 'rgba(20,20,40,.85)';
    ctx.fillRect(from, top, to - from, h);
    ctx.restore();
  }
  for (let x = Math.floor(from / 2) * 2; x < to; x += 2) {
    const at = x / pps;
    const a = Math.floor((c.inPoint + at * c.speed) * PEAKS_PER_SECOND);
    const b = Math.max(a + 1, Math.floor((c.inPoint + (at + 2 / pps) * c.speed) * PEAKS_PER_SECOND));
    let peak = 0;
    for (let i = a; i < b && i < peaks.length; i++) peak = Math.max(peak, peaks[i]);
    const y = Math.min(1, (peak / 255) * gainAt(c, c.start + at)) * (h - 4);
    ctx.fillRect(x, top + (h - y) / 2, 1.4, Math.max(1, y));
  }
}
