import type { Adjust } from '../engine/color';
import type { TextStyle } from '../engine/text';
import type { Box, Rect } from '../lib/geometry';

export const BLEND_MODES = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'soft-light', 'color', 'luminosity'] as const;
export type Blend = (typeof BLEND_MODES)[number];

interface LayerBase extends Box {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0 to 1. */
  opacity: number;
  blend: Blend;
  flipX: boolean;
  flipY: boolean;
}
export interface ImageLayer extends LayerBase {
  type: 'image';
  assetId: string;
  /** The part of the source image shown, in source pixels. */
  src: Rect;
  adjust: Adjust;
  radius: number;
}
export interface TextLayer extends LayerBase {
  type: 'text';
  style: TextStyle;
}
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow' | 'pen' | 'polygon';
/** Lines and arrows run along their box's horizontal midline, so moving an end only changes centre, width and rotation. */
export interface ShapeLayer extends LayerBase {
  type: 'shape';
  shape: ShapeKind;
  stroke: string | null;
  strokeWidth: number;
  fill: string | null;
  radius: number;
  /** Pen strokes and polygons only: points from 0 to 1 within the box. */
  points?: [number, number][];
}
/** Pixelates or blurs everything beneath it, leaving the layers themselves untouched. */
export interface EffectLayer extends LayerBase {
  type: 'effect';
  effect: 'mosaic' | 'blur';
  strength: number;
  ellipse: boolean;
}
/** Mirrors everything beneath it across the lines through its centre: `flipX` left to right, `flipY` top to bottom. */
export interface FlipLayer extends LayerBase {
  type: 'flip';
}
/** Layers with something of their own to draw. */
export type DrawnLayer = ImageLayer | TextLayer | ShapeLayer | EffectLayer;
export type Layer = DrawnLayer | FlipLayer;

export interface PhotoDoc {
  width: number;
  height: number;
  /** Null is transparent. */
  background: string | null;
  /** Bottom to top. */
  layers: Layer[];
}
