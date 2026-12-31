import type { BufferGeometry, Group, Material, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, SkinnedMesh, Vector3, WebGPURenderer } from 'three/webgpu';
import type { Viewport } from '../viewport';
import type { Parts } from './animals/rig';
import type { Quality } from './quality';
import type { Float, Solid, Vec3 } from './shared';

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

export interface Lying {
  x: number;
  z: number;
  across: number;
  deep: number;
}

export interface Arrangement {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  /** What lies on the table near its edge: the draw pile and the bomb, each by its middle and half its size. */
  lying?: readonly Lying[];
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

/** How a table breaks that isn't made of wooden boards. */
export type Wreck = (blast: Vec3, age: Float) => {
  /** What the scraps look like. They are scaled from about 1 in length. */
  chip: { geometry: BufferGeometry; material: Material };
  /**
   * Groups of pieces, where they were in the world. Each piece of a `slab` is flat and may have any outline. `thin` ones
   * may be bent, and never come to rest on their edge.
   */
  parts: { material: Material; slab: boolean; thin?: true; pieces(blast: Vector3): BufferGeometry[] }[];
};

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
  /** What lies on the table for good, and goes where it goes. */
  attached?: Mesh[];
  /** Left out for a table of wooden boards. */
  wreck?: Wreck;
  landing: Landing;
  /**
   * Where fireworks may burst, as shares of the picture's width, clear of anything bright in the sky. With a `window`, from
   * the first share to the last.
   */
  bursts: readonly number[];
  /** How far off they may burst at most, so that nothing stands before them. */
  farthest: number;
  /** The ground ends before them, so they may also burst below the horizon. */
  valley?: true;
  /** The window that the sky is seen through, if there is one: its top edge, and the height that things before it reach. Bursts stay between them. */
  window?: { top: Vector3; bottom: Vector3 };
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
  /** How far a point of the water is from what the table stands on, for those who float round it. */
  room?(x: number, z: number): number;
  /** There is no water anywhere, so the explosion is heard without splashes. */
  dry?: true;
  /** There is snow on the ground, for the animals to throw. */
  snowballs?: {
    /** Which way the surface looks that a small ball at this point has run into. Undefined while it is in the air. */
    meets(at: Vector3): Vector3 | undefined;
    /** Has someone who isn't a player throw one at a point too. */
    throwAt(target: Vector3): void;
    /** The one that they are throwing: its size and place, and whether it has left the hand. */
    held(): { size: number; at: Vector3; thrown: boolean } | undefined;
  };
  /** Each player has a pair of dumbbells on the floor beside them. */
  weights?: true;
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
