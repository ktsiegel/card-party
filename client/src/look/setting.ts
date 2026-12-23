import type { Group, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, WebGPURenderer } from 'three/webgpu';
import type { Landing } from './bomb';
import type { Layout } from './layout';
import type { Sit } from './players';

/** Where the game takes place. It supplies all that is around the cards and the animals; everything else is shared. */
export interface Setting {
  /** The surroundings, the table and the lights on them. */
  group: Group;
  /** The wood of the rails that hold the cards. */
  darkWood: MeshStandardNodeMaterial;
  /** The table's parts, tabletop first, for the bomb to break. */
  table: Mesh[];
  /** What the broken pieces come down on. */
  landing: Landing;
  /** What the animals sit in. Without it they stand. */
  sit?: Sit;
  arrange(layout: Layout): void;
  /** Call before rendering, after the camera moves. */
  update(seconds: number, camera: PerspectiveCamera): void;
}

export type MakeSetting = (renderer: WebGPURenderer, camera: PerspectiveCamera) => Setting;
