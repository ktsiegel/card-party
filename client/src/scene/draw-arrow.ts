// The sign painted on a hand's rail where new cards join: a card, and a green arrow from it towards the older ones.

import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { float, fwidth, max, min, mix, smoothstep, uv, vec2 } from 'three/tsl';
import { type Float, tint, UNREFLECTED, type Vec2 } from './shared';

/** Across a rail from its front to its back, just off the wood: up the front, over the worn corner and along the top. */
const PATH = [[0.004, 0.106], [0.108, 0.106], [0.126, 0.088], [0.126, 0.014]] as const;
const LENGTH = 0.58;
const HEIGHT = PATH.slice(1).reduce((sum, [y, z], i) => sum + Math.hypot(y - PATH[i]![0], z - PATH[i]![1]), 0);

/** How far outside a box something is, or inside if it is below 0. */
function box(at: Vec2, x: number, y: number, halfWidth: number, halfHeight: number, round = 0): Float {
  const out = at.sub(vec2(x, y)).abs().sub(vec2(halfWidth - round, halfHeight - round));
  return max(out, 0).length().add(min(max(out.x, out.y), 0)).sub(round);
}

/** It is its own light, or it would be lost in the dark front of the wood. All rails share it. */
export function drawArrowMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  // From the end of the rail inwards, and up.
  const at = uv();
  const middle = HEIGHT / 2;
  const card = box(at, 0.09, middle, 0.062, middle - 0.006, 0.016);
  const shaft = box(at, 0.29, middle, 0.09, 0.026);
  // The head's slanted sides, and its flat back.
  const [back, tip, half] = [0.36, 0.53, middle - 0.018];
  const slant = Math.hypot(tip - back, half);
  const side = at.y.sub(middle).abs().mul(tip - back).add(at.x.sub(tip).mul(half)).div(slant);
  const arrow = min(shaft, max(side, float(back).sub(at.x)));
  const soft = fwidth(at.y).max(0.002);
  const inside = (distance: Float): Float => smoothstep(soft.mul(-0.5), soft.mul(0.5), distance).oneMinus();
  const rim = 0.012;
  // A white border around a night sky, like the real cards.
  const face = mix(tint('#f4f1e6'), tint('#16245c'), inside(card.add(0.024)));
  const paint = mix(face, tint('#4fae6c'), inside(arrow));
  const painted = inside(min(card, arrow));
  material.colorNode = mix(tint('#06140b'), paint, painted);
  material.opacityNode = inside(min(card, arrow).sub(rim)).mul(mix(float(0.7), 1, painted));
  return material;
}

/** For a rail whose right end is at `end`, seen from its front. Its arrow points left from there, or right from the left end. */
export function makeDrawArrow(material: MeshBasicNodeMaterial, end: number, fromLeft: boolean): Mesh {
  const [left, right] = fromLeft ? [-end, LENGTH - end] : [end - LENGTH, end];
  const [positions, uvs, index]: number[][] = [[], [], []];
  let up = 0;
  PATH.forEach(([y, z], i) => {
    if (i) up += Math.hypot(y - PATH[i - 1]![0], z - PATH[i - 1]![1]);
    positions!.push(left, y, z, right, y, z);
    uvs!.push(fromLeft ? 0 : LENGTH, up, fromLeft ? LENGTH : 0, up);
    if (i) index!.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions!, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs!, 2));
  geometry.setIndex(index!);
  geometry.computeVertexNormals();
  const arrow = new Mesh(geometry, material);
  // Over the shadow that lies on the rail.
  arrow.renderOrder = 2;
  arrow.layers.set(UNREFLECTED);
  return arrow;
}
