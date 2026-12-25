import type { Group, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, SkinnedMesh, WebGPURenderer } from 'three/webgpu';
import type { Viewport } from '../viewport';
import type { Parts } from './animals/rig';
import type { Quality } from './quality';
import type { Solid } from './shared';

/** The height of every setting's tabletop. */
export const TABLE_TOP = 0.86;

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
  /** Another object once it has changed. Effects can draw less at a lower one. */
  quality: Quality;
}

/** Something on the page that covers part of the picture, in CSS pixels. A DOMRect will do. */
export type Panel = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

export interface Arrangement {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  viewport: Viewport;
  /** What the setting should keep important things clear of, such as the moon. */
  panels: readonly Panel[];
  /** Where the lobby's animals lie on the water, if they float: each one's outline there fills its box. */
  floating?: readonly Panel[] | undefined;
}

/** What broken pieces of the table come down on. */
export interface Landing {
  /** The height of the water. */
  water: number;
  /** The edges of a deck at height 0. Without one, everything falls in the water. */
  deck?: { left: number; right: number; back: number; front: number };
  /** Upright things that never move. */
  posts: Solid[];
}

/** A moment of the music. */
export interface Groove {
  /** Beats so far. Whole numbers fall on the drum. */
  beats: number;
  /** From 0 to 1 while the music celebrates. */
  cheer: number;
}

/** Where the game takes place: all that is around the cards and the animals. Everything else is shared. */
export interface Setting {
  /** For people who can't see it. */
  description: string;
  /** The surroundings, the table and the lights on them. */
  group: Group;
  /** The wood of the rails that hold the cards. */
  darkWood: MeshStandardNodeMaterial;
  /** The table's parts, tabletop first, for the bomb to break. */
  table: Mesh[];
  /** Whether the table is metal instead of wood, so that it breaks into metal. */
  metalTable?: boolean;
  landing: Landing;
  /** Where fireworks may burst, as shares of the picture's width, clear of anything bright in the sky. */
  bursts: readonly number[];
  /** How far off they may burst at most, so that nothing stands before them. */
  farthest: number;
  /** The ground ends before them, so they may also burst below the horizon. */
  valley?: true;
  /** Called before the first frame, and again whenever the quality changes. */
  setQuality(quality: Quality): void;
  /**
   * Call this before the first frame, and again whenever the layout, the picture's size, the panels or the place
   * where the camera rests change. The camera must be at rest there, as the moon is placed by what it sees.
   */
  arrange(arrangement: Arrangement): void;
  /**
   * Gives an animal that has its place something to sit in, and answers how far that reaches from its middle, in the
   * animal's own size. Without it the animals stand.
   */
  sit?(player: number, body: SkinnedMesh, parts: Parts): number;
  /** There is snow on the ground, for the animals to throw. */
  snowballs?: true;
  /** The music that the players move to while they do nothing else. Undefined without it, and they stand quietly. */
  groove?(): Groove;
  /** Marks a completed stack in its own way, with the colors of its suit. Without it there are fireworks. */
  celebrate?(colors: readonly string[]): void;
  /** Tells it how to ask for how many seconds into its music the player is, which is undefined while there is none to hear. */
  listen?(position: () => number | undefined): void;
  /** Called every frame, after the camera has moved. `shadows` says to redraw them. */
  update(frame: Frame, shadows: boolean): void;
}

export type MakeSetting = (camera: PerspectiveCamera, renderer: WebGPURenderer) => Setting;
