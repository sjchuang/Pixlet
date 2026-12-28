import { type Adjust, NEUTRAL } from '../engine/color';
import type { TextStyle } from '../engine/text';

export const TRANSITIONS = ['fade', 'dip', 'slide-left', 'slide-right', 'slide-up', 'wipe', 'iris', 'zoom'] as const;
export interface Transition {
  type: (typeof TRANSITIONS)[number];
  /** Seconds. */
  duration: number;
}

interface ClipBase {
  id: string;
  name: string;
  /** Position on the timeline, in seconds. */
  start: number;
  /** Length on the timeline, in seconds, after speed. */
  duration: number;
}
/** Anything that shows on the picture. Positions are fractions of the frame, so any output size works. */
export interface Visual {
  /** Offset of the centre from the frame's centre. */
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  /** Plays across the cut with the clip before it, or as an entrance when there is none. */
  transIn: Transition | null;
  /** Exit; ignored when another clip follows directly. */
  transOut: Transition | null;
}
export interface Picture extends Visual {
  flipX: boolean;
  flipY: boolean;
  fit: 'contain' | 'cover';
  /** Fractions cut from each side of the source. */
  crop: { l: number; t: number; r: number; b: number };
  adjust: Adjust;
}
export interface Sound {
  /** Where playback starts within the source, in seconds. */
  inPoint: number;
  speed: number;
  /** 1 is the original level, up to 2. */
  volume: number;
  fadeIn: number;
  fadeOut: number;
}
export interface VideoClip extends ClipBase, Picture, Sound {
  type: 'video';
  assetId: string;
}
export interface ImageClip extends ClipBase, Picture {
  type: 'image';
  assetId: string;
}
export interface AudioClip extends ClipBase, Sound {
  type: 'audio';
  assetId: string;
}
export interface TextClip extends ClipBase, Visual {
  type: 'text';
  /** Sizes are in units where the frame's short side is 1080. */
  style: TextStyle;
}
export type Clip = VideoClip | ImageClip | AudioClip | TextClip;
export type VisualClip = VideoClip | ImageClip | TextClip;
export type SoundClip = VideoClip | AudioClip;

export type TrackKind = 'video' | 'audio' | 'text';
export interface Track {
  id: string;
  kind: TrackKind;
  hidden: boolean;
  muted: boolean;
  volume: number;
  clips: Clip[];
}
export interface VideoProject {
  width: number;
  height: number;
  /** A colour, or 'transparent', which only GIF and screenshots can keep; elsewhere it is black. */
  background: string;
  /** Top row first; upper rows cover lower ones. */
  tracks: Track[];
  /** Asset ids in the media bin. */
  media: string[];
}

export const TEXT_UNIT = 1080;
export const MIN_CLIP = 0.1;
export const EPS = 1e-3;

export const DEFAULT_VISUAL: Visual = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, transIn: null, transOut: null };
export const DEFAULT_PICTURE: Picture = {
  ...DEFAULT_VISUAL, flipX: false, flipY: false, fit: 'contain', crop: { l: 0, t: 0, r: 0, b: 0 }, adjust: NEUTRAL,
};
export const DEFAULT_SOUND: Sound = { inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0 };

export const ASPECTS = [
  { label: '16:9', w: 1920, h: 1080 }, { label: '9:16', w: 1080, h: 1920 }, { label: '1:1', w: 1080, h: 1080 },
  { label: '4:5', w: 1080, h: 1350 }, { label: '4:3', w: 1440, h: 1080 }, { label: '21:9', w: 2520, h: 1080 },
];

export const isVisual = (c: Clip): c is VisualClip => c.type !== 'audio';
export const isPicture = (c: Clip): c is VideoClip | ImageClip => c.type === 'video' || c.type === 'image';
export const hasSound = (c: Clip): c is SoundClip => c.type === 'video' || c.type === 'audio';
export const clipEnd = (c: Pick<Clip, 'start' | 'duration'>) => c.start + c.duration;
export const trackKindOf = (c: Clip): TrackKind => (c.type === 'audio' ? 'audio' : c.type === 'text' ? 'text' : 'video');
