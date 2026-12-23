import type { Group, PerspectiveCamera, WebGPURenderer } from 'three/webgpu';
import type { Viewport } from '../viewport';
import type { Quality } from './quality';

/** One frame of the scene's animation loop. */
export interface Frame {
  /** The scene's clock. It stands still for someone who prefers reduced motion. */
  seconds: number;
  /** Seconds since the last frame, at most 0.1, so that a hidden tab carries on from where it was. */
  delta: number;
  /** Someone prefers reduced motion. */
  still: boolean;
  /** Another object once the picture's size has changed. */
  viewport: Viewport;
}

/** Something on the page that covers part of the picture, in CSS pixels. A DOMRect will do. */
export type Panel = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

export interface Arrangement {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  /** What the setting should keep important things clear of, such as the moon. */
  panels: readonly Panel[];
}

/** Where the game takes place: all that is around the cards and the animals. Everything else is shared. */
export interface Setting {
  /** For people who can't see it. */
  description: string;
  /** The surroundings, the table and the lights on them. */
  group: Group;
  /** Called before the first frame, and again whenever the quality changes. */
  setQuality(quality: Quality): void;
  /** Call this whenever the layout, the panels or the place where the camera rests change. The moon is placed anew. */
  arrange(arrangement: Arrangement): void;
  /** Called every frame, after the camera has moved. */
  update(frame: Frame): void;
}

export type MakeSetting = (camera: PerspectiveCamera, renderer: WebGPURenderer) => Setting;
