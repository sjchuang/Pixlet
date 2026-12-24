import { signal } from '@preact/signals';

export type Screen = 'home' | 'photo' | 'video';
export const screen = signal<Screen>('home');
