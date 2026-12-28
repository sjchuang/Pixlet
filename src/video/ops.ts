import type { Asset } from '../engine/assets';
import { DEFAULT_TEXT, type TextStyle } from '../engine/text';
import { clamp, stripExt, uid } from '../lib/util';
import {
  type AudioClip, type Clip, DEFAULT_PICTURE, DEFAULT_SOUND, DEFAULT_VISUAL, EPS, MIN_CLIP, type SoundClip, type TextClip,
  type Track, type TrackKind, type Transition, type VideoClip, type VideoProject, clipEnd, hasSound, isVisual, trackKindOf,
} from './model';

const IMAGE_SECONDS = 5;
const TEXT_SECONDS = 3;

export const newTrack = (kind: TrackKind): Track => ({ id: uid(), kind, hidden: false, muted: false, volume: 1, clips: [] });
export const newProject = (width = 1920, height = 1080): VideoProject => ({
  width, height, background: '#000000', tracks: [newTrack('text'), newTrack('video'), newTrack('audio')], media: [],
});

export function clipFromAsset(a: Pick<Asset, 'id' | 'name' | 'kind' | 'duration'>): Clip {
  const base = { id: uid(), name: stripExt(a.name), start: 0, assetId: a.id };
  if (a.kind === 'image') return { ...base, ...DEFAULT_PICTURE, type: 'image', duration: IMAGE_SECONDS };
  if (a.kind === 'audio') return { ...base, ...DEFAULT_SOUND, type: 'audio', duration: a.duration };
  return { ...base, ...DEFAULT_PICTURE, ...DEFAULT_SOUND, type: 'video', duration: a.duration };
}

export function textClip(text: string, start: number, style: Partial<TextStyle> = {}, y = 0.38, duration = TEXT_SECONDS): TextClip {
  return { ...DEFAULT_VISUAL, id: uid(), type: 'text', name: text, start, duration, y, style: { ...DEFAULT_TEXT, size: 56, ...style, text } };
}

export const projectDuration = (p: VideoProject) => Math.max(0, ...p.tracks.flatMap((t) => t.clips.map(clipEnd)));
export const findClip = (p: VideoProject, id: string | null): { track: Track; clip: Clip } | null => {
  if (!id) return null;
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { track, clip };
  }
  return null;
};

const byStart = (a: Clip, b: Clip) => a.start - b.start;
const mapTrack = (p: VideoProject, id: string, f: (t: Track) => Track): VideoProject => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? f(t) : t)) });
const mapClip = (p: VideoProject, id: string, f: (c: Clip) => Clip): VideoProject => ({
  ...p, tracks: p.tracks.map((t) => (t.clips.some((c) => c.id === id) ? { ...t, clips: t.clips.map((c) => (c.id === id ? f(c) : c)) } : t)),
});
export const patchClip = (p: VideoProject, id: string, patch: Partial<Clip>) => mapClip(p, id, (c) => ({ ...c, ...patch }) as Clip);
export const patchTrack = (p: VideoProject, id: string, patch: Partial<Track>) => mapTrack(p, id, (t) => ({ ...t, ...patch }));

/** The free position nearest to where the user wants the clip. There is always room at the end. */
export function nearestGap(clips: Pick<Clip, 'start' | 'duration'>[], duration: number, desired: number): number {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  let best = Infinity;
  let from = 0;
  for (let i = 0; i <= sorted.length; i++) {
    const to = i < sorted.length ? sorted[i].start : Infinity;
    if (to - from >= duration - EPS) {
      const at = clamp(desired, from, Math.max(from, to - duration));
      if (Math.abs(at - desired) < Math.abs(best - desired)) best = at;
    }
    if (i < sorted.length) from = Math.max(from, clipEnd(sorted[i]));
  }
  return best;
}

/** Adds a clip to a track, or to the first track of its kind, creating one if needed. */
export function insertClip(p: VideoProject, clip: Clip, start: number | 'end', trackId?: string): VideoProject {
  const kind = trackKindOf(clip);
  let next = p;
  let track = p.tracks.find((t) => t.id === trackId && t.kind === kind);
  if (!track) {
    // The lowest video row is the main one; overlays go above it.
    const same = p.tracks.filter((t) => t.kind === kind);
    track = same[same.length - 1];
  }
  if (!track) {
    next = addTrack(p, kind);
    track = next.tracks.find((t) => t.kind === kind)!;
  }
  const desired = start === 'end' ? Math.max(0, ...track.clips.map(clipEnd)) : Math.max(0, start);
  const placed = { ...clip, start: nearestGap(track.clips, clip.duration, desired) };
  return mapTrack(next, track.id, (t) => ({ ...t, clips: [...t.clips, placed].sort(byStart) }));
}

export function addTrack(p: VideoProject, kind: TrackKind): VideoProject {
  const tracks = [...p.tracks];
  if (kind === 'audio') tracks.push(newTrack(kind));
  else if (kind === 'text') tracks.unshift(newTrack(kind));
  else {
    const i = tracks.findIndex((t) => t.kind === 'video');
    const audio = tracks.findIndex((t) => t.kind === 'audio');
    tracks.splice(i >= 0 ? i : audio >= 0 ? audio : tracks.length, 0, newTrack(kind));
  }
  return { ...p, tracks };
}
export const removeTrack = (p: VideoProject, id: string): VideoProject => ({ ...p, tracks: p.tracks.filter((t) => t.id !== id) });

export function moveClip(p: VideoProject, id: string, start: number, trackId?: string): VideoProject {
  const found = findClip(p, id);
  if (!found) return p;
  const target = p.tracks.find((t) => t.id === trackId && t.kind === found.track.kind) ?? found.track;
  return insertClip(removeClip(p, id), found.clip, start, target.id);
}

export function removeClip(p: VideoProject, id: string, ripple = false): VideoProject {
  const found = findClip(p, id);
  if (!found) return p;
  const { clip, track } = found;
  const rest = track.clips.filter((c) => c.id !== id);
  return mapTrack(p, track.id, (t) => ({
    ...t, clips: ripple ? rest.map((c) => (c.start >= clip.start ? { ...c, start: Math.max(0, c.start - clip.duration) } : c)) : rest,
  }));
}

/** Closes the gap in front of a clip by moving it and everything after it on the track. */
export function closeGapBefore(p: VideoProject, id: string): VideoProject {
  const found = findClip(p, id);
  if (!found) return p;
  const { clip, track } = found;
  const gap = clip.start - Math.max(0, ...track.clips.filter((c) => c.start < clip.start).map(clipEnd));
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c.start >= clip.start ? { ...c, start: c.start - gap } : c)) }));
}

/** Closes every gap on a track. */
export function closeGaps(p: VideoProject, trackId: string): VideoProject {
  let at = 0;
  return mapTrack(p, trackId, (t) => ({
    ...t, clips: t.clips.map((c) => {
      const moved = { ...c, start: at };
      at += c.duration;
      return moved;
    }),
  }));
}

/** Drags one edge of a clip to a timeline position, within its neighbours and its source. */
export function trimClip(p: VideoProject, id: string, edge: 'start' | 'end', to: number, sourceDuration: number): VideoProject {
  const found = findClip(p, id);
  if (!found) return p;
  const { clip: c, track } = found;
  const others = track.clips.filter((x) => x.id !== id);
  if (edge === 'start') {
    let lo = Math.max(0, ...others.filter((x) => x.start < c.start).map(clipEnd));
    if (hasSound(c)) lo = Math.max(lo, c.start - c.inPoint / c.speed);
    const start = clamp(to, lo, clipEnd(c) - MIN_CLIP);
    const by = start - c.start;
    return patchClip(p, id, { start, duration: c.duration - by, ...(hasSound(c) ? { inPoint: Math.max(0, c.inPoint + by * c.speed) } : {}) });
  }
  let hi = Math.min(Infinity, ...others.filter((x) => x.start > c.start).map((x) => x.start));
  if (hasSound(c)) hi = Math.min(hi, c.start + (sourceDuration - c.inPoint) / c.speed);
  return patchClip(p, id, { duration: clamp(to, c.start + MIN_CLIP, Math.max(hi, c.start + MIN_CLIP)) - c.start });
}

export function splitClip(p: VideoProject, id: string, at: number): { project: VideoProject; right: string } | null {
  const found = findClip(p, id);
  if (!found) return null;
  const { clip: c, track } = found;
  const cut = at - c.start;
  if (cut < MIN_CLIP - EPS || c.duration - cut < MIN_CLIP - EPS) return null;
  const left = { ...c, duration: cut } as Clip;
  const right = { ...c, id: uid(), start: at, duration: c.duration - cut } as Clip;
  if (hasSound(left) && hasSound(right)) {
    right.inPoint = left.inPoint + cut * left.speed;
    left.fadeOut = 0;
    right.fadeIn = 0;
  }
  if (isVisual(left) && isVisual(right)) {
    left.transOut = null;
    right.transIn = null;
  }
  return { project: mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.flatMap((x) => (x.id === id ? [left, right] : [x])) })), right: right.id };
}

export const MIN_FRAME = 64;
export const MAX_FRAME = 4096;

/** A frame size the encoders accept: even sides within range, scaled down in proportion when too large. */
export function frameSize(width: number, height: number) {
  const k = Math.min(1, MAX_FRAME / Math.max(width, height));
  const side = (n: number) => Math.max(MIN_FRAME, Math.round((n * k) / 2) * 2);
  return { width: side(width), height: side(height) };
}

/** A GIF that starts a project sets the frame, so saving gives back the same size and clear areas. */
export function frameFor(p: VideoProject, a: Pick<Asset, 'width' | 'height' | 'gif'>): VideoProject {
  if (!a.gif || p.media.length || p.tracks.some((t) => t.clips.length)) return p;
  const k = Math.min(1, MAX_FRAME / Math.max(a.width, a.height));
  return { ...p, width: Math.round(a.width * k), height: Math.round(a.height * k), background: a.gif.transparent ? 'transparent' : p.background };
}

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 16;

/** Changes speed, keeping the same stretch of source. Later clips are pushed only as far as needed. */
export function setSpeed(p: VideoProject, id: string, speed: number): VideoProject {
  const found = findClip(p, id);
  if (!found || !hasSound(found.clip)) return p;
  const c = found.clip;
  const s = clamp(speed, MIN_SPEED, MAX_SPEED);
  const duration = (c.duration * c.speed) / s;
  let oldEnd = clipEnd(c);
  let newEnd = c.start + duration;
  return mapTrack(p, found.track.id, (t) => ({
    ...t, clips: t.clips.map((x) => {
      if (x.id === id) return { ...c, speed: s, duration, fadeIn: Math.min(c.fadeIn, duration), fadeOut: Math.min(c.fadeOut, duration) };
      if (x.start < c.start) return x;
      // Clips that touched the one before keep touching it, so speeding up leaves no hole.
      const touching = Math.abs(x.start - oldEnd) < EPS;
      const start = touching ? newEnd : Math.max(x.start, newEnd);
      oldEnd = clipEnd(x);
      newEnd = start + x.duration;
      return start === x.start ? x : { ...x, start };
    }),
  }));
}

/** Moves a video clip's sound to its own clip on an audio track. */
export function detachAudio(p: VideoProject, id: string): VideoProject {
  const found = findClip(p, id);
  if (!found || found.clip.type !== 'video') return p;
  const c = found.clip;
  const audio: AudioClip = {
    id: uid(), type: 'audio', name: c.name, start: c.start, duration: c.duration, assetId: c.assetId,
    inPoint: c.inPoint, speed: c.speed, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut,
  };
  const muted = patchClip(p, id, { volume: 0 });
  // It must stay in sync, so use a track with that exact spot free, or make one.
  const free = muted.tracks.find((t) => t.kind === 'audio' && Math.abs(nearestGap(t.clips, c.duration, c.start) - c.start) < EPS);
  if (free) return insertClip(muted, audio, c.start, free.id);
  const grown = addTrack(muted, 'audio');
  return insertClip(grown, audio, c.start, grown.tracks[grown.tracks.length - 1].id);
}

/* ---- timing ---- */

export const sourceTime = (c: SoundClip, t: number) => Math.max(0, c.inPoint + (t - c.start) * c.speed);

export interface ActiveVisual {
  clip: Exclude<Clip, AudioClip>;
  /** Present while a transition runs; `p` goes from 0 to 1. */
  trans?: { type: Transition['type']; p: number; role: 'in' | 'out'; paired: boolean };
}

/** What is on screen at a moment, bottom to top. */
export function visibleAt(p: VideoProject, t: number): ActiveVisual[] {
  const out: ActiveVisual[] = [];
  for (const track of [...p.tracks].reverse()) {
    if (track.hidden || track.kind === 'audio') continue;
    const clips = track.clips.filter(isVisual);
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const prev = clips[i - 1];
      const joined = prev && Math.abs(clipEnd(prev) - c.start) < EPS;
      // A transition straddles the cut: the outgoing clip runs on, the incoming one starts early.
      if (joined && c.transIn) {
        const h = halfSpan(prev, c);
        if (t >= c.start - h && t < c.start + h) {
          const at = { type: c.transIn.type, p: (t - (c.start - h)) / (2 * h), paired: true };
          out.push({ clip: prev, trans: { ...at, role: 'out' } }, { clip: c, trans: { ...at, role: 'in' } });
        }
      }
      if (t < c.start || t >= clipEnd(c)) continue;
      if (joined && c.transIn && t < c.start + halfSpan(prev, c)) continue;
      const next = clips[i + 1];
      const nextJoined = next && Math.abs(clipEnd(c) - next.start) < EPS;
      if (nextJoined && next.transIn && t >= next.start - halfSpan(c, next)) continue;
      const inD = c.transIn && !joined ? Math.min(c.transIn.duration, c.duration) : 0;
      const outD = c.transOut && !nextJoined ? Math.min(c.transOut.duration, c.duration) : 0;
      if (inD && t < c.start + inD) out.push({ clip: c, trans: { type: c.transIn!.type, p: (t - c.start) / inD, role: 'in', paired: false } });
      else if (outD && t >= clipEnd(c) - outD) out.push({ clip: c, trans: { type: c.transOut!.type, p: (t - clipEnd(c) + outD) / outD, role: 'out', paired: false } });
      else out.push({ clip: c });
    }
  }
  return out;
}
const halfSpan = (a: Clip, b: ActiveVisual['clip']) => Math.min(b.transIn!.duration, a.duration, b.duration) / 2;

export const usedMedia = (p: VideoProject) => [...new Set([...p.media, ...p.tracks.flatMap((t) => t.clips.flatMap((c) => ('assetId' in c ? [c.assetId] : [])))])];
export const isVideoClip = (c: Clip): c is VideoClip => c.type === 'video';
