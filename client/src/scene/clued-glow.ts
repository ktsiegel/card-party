// A yellow glow around cards in hands that have been clued.

import { InstancedMesh, Matrix4, type Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { max, min, mix, positionGeometry, smoothstep, vec2 } from 'three/tsl';
import { CARD } from './cards';
import { type Float, tint, UNREFLECTED } from './shared';

/** How far it reaches from the edge of a card, whose height is about 1.1. */
const REACH = 0.24;
/** The most cards in all hands. */
const MOST = 25;

export interface CluedGlow {
  mesh: InstancedMesh;
  /** Puts it around these cards, where they are now, and around no others. `yours` face away from you. */
  show(theirs: readonly Mesh[], yours?: readonly Mesh[]): void;
}

/** It stands right behind the cards as you see them, so that it covers none. It is all one draw call. */
export function makeCluedGlow(): CluedGlow {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const round = 0.06;
  const at = positionGeometry.xy.abs();
  // Stretched at the sides, so that it ends there before the next card, which may have no clue.
  const wide = at.add(vec2(max(at.x.sub(CARD.width / 2), 0).mul(0.9), 0));
  const out = wide.sub(vec2(CARD.width / 2 - round, CARD.height / 2 - round));
  // How far outside the card's outline a point is.
  const distance: Float = max(out, 0).length().add(min(max(out.x, out.y), 0)).sub(round);
  // Blended and not added, or it would be lost against snow and daylight.
  const near = smoothstep(0, REACH, distance).oneMinus();
  material.colorNode = mix(tint('#ffb400'), tint('#ffd83a', 1.5), near);
  material.opacityNode = near.mul(near);

  const shape = new PlaneGeometry(CARD.width + REACH * 2, CARD.height + REACH * 2).translate(0, 0, -0.05);
  const mesh = new InstancedMesh(shape, material, MOST);
  mesh.count = 0;
  // Before the arrows and names, which stand in front of it.
  mesh.renderOrder = -1;
  mesh.layers.set(UNREFLECTED);
  // Its bounds would have to follow the matrices.
  mesh.frustumCulled = false;
  const around = new Matrix4().makeRotationY(Math.PI);
  const place = new Matrix4();
  return {
    mesh,
    show(theirs, yours = []) {
      const cards = [...theirs, ...yours];
      cards.forEach((card, i) => {
        card.updateMatrix();
        place.copy(card.matrix);
        if (i >= theirs.length) place.multiply(around);
        mesh.setMatrixAt(i, place);
      });
      mesh.count = cards.length;
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
