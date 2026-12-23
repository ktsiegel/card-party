import type { Group, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Vector3, WebGPURenderer } from 'three/webgpu';
import type { Landing } from './bomb';
import type { Layout } from './layout';
import type { Sit } from './players';

/** Where the game takes place. It supplies all that is around the cards and the animals; everything else is shared. */
export interface Setting {
  /** For people who can't see it, if it isn't the dock. */
  description?: string;
  /** The surroundings, the table and the lights on them. */
  group: Group;
  /** The wood of the rails that hold the cards. */
  darkWood: MeshStandardNodeMaterial;
  /** The table's parts, tabletop first, for the bomb to break. */
  table: Mesh[];
  /** The tabletop's planks end square, and not along an oval. */
  square?: boolean;
  /** What the broken pieces come down on. */
  landing: Landing;
  /** What the animals sit in. Without it they stand. */
  sit?: Sit;
  /** How much further right the fireworks go, clear of anything bright in the sky. */
  aside?: number;
  /** Where a firework bursts and how big it is, in a window of this size. `place` runs from 0 to 3. Without it they go to fixed places. */
  aim?(place: number, camera: PerspectiveCamera, width: number, height: number): { target: Vector3; size: number };
  arrange(layout: Layout): void;
  /** Call before rendering, after the camera moves. */
  update(seconds: number, camera: PerspectiveCamera): void;
}

export type MakeSetting = (renderer: WebGPURenderer, camera: PerspectiveCamera) => Setting;
