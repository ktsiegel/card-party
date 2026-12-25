// The hole in the middle of the table, for "Throw It in a Hole". Whatever is played goes in, whether it worked or not.

import { CircleGeometry, Euler, Matrix4, Mesh, MeshStandardNodeMaterial, Quaternion, Vector3 } from 'three/webgpu';
import { mix, positionGeometry, smoothstep, vec2 } from 'three/tsl';
import type { Layout } from './layout';
import { TABLE_TOP } from './setting';
import { tint, UNREFLECTED } from './shared';

/** For cards of size 1. Theirs drop in at a slant, too fast to see that a corner can touch the rim. */
export const RADIUS = 0.8;
/** How far below the table a card is gone. */
const DEEP = 1.2;

/** Where a played card ends, out of sight below the hole. It is the same for all, and shows nothing but their backs. */
export const inHole = ({ card, stacks }: Layout): Matrix4 =>
  new Matrix4().compose(new Vector3(0, TABLE_TOP - DEEP * card, stacks), new Quaternion().setFromEuler(new Euler(1.2, 0, 0)), new Vector3(card, card, card));

/** Lies on the table and only looks deep, so it goes with the other flat marks when the table blows up. */
export function makeHole() {
  const material = new MeshStandardNodeMaterial({ roughness: 0.9 });
  const at = positionGeometry.xy;
  // The rim is worn pale. The bottom edge is nearer to you than the top one, so the wall shows at the far side.
  const rim = smoothstep(0.9, 0.93, at.length());
  const wall = smoothstep(0.62, 1.05, at.add(vec2(0, 0.28)).length());
  const inside = mix(tint('#010103'), tint('#4a2c17'), wall);
  const color = mix(inside, tint('#a87a4c'), rim);
  material.colorNode = color;
  // As on the pale marks of empty stacks, so that it shows in the dark.
  material.emissiveNode = color.mul(0.25);
  const mesh = new Mesh(new CircleGeometry(1, 64), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.layers.set(UNREFLECTED);
  return {
    mesh,
    place({ card, stacks }: Layout): void {
      // Just above the shadows of the hands, which reach under it.
      mesh.position.set(0, TABLE_TOP + 0.005, stacks);
      mesh.scale.setScalar(RADIUS * card);
    },
    dispose(): void {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
