import { signal } from '@preact/signals';
import type { Rect } from '../lib/geometry';

/** Zoom is screen pixels per document pixel; x and y place the picture's corner in the stage. */
export const view = signal({ zoom: 1, x: 0, y: 0, fitted: true });
/** The crop in progress: of the picture layer named by `layer`, or of the whole canvas. `rect` is measured from the corner of what is being cropped. */
export const cropState = signal<{ rect: Rect; angle: number; aspect: number | null; layer: string | null } | null>(null);
