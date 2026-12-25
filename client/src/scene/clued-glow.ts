// A yellow glow around teammates' cards that have been clued.

import { InstancedMesh, type Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { max, min, mix, positionGeometry, smoothstep, vec2 } from 'three/tsl';
import { CARD } from './cards';
import { type Float, tint, UNREFLECTED } from './shared';

/** How far it reaches from the edge of a card, whose height is about 1.1. */
const REACH = 0.24;
/** The most cards that everyone but you can hold. Someone who watches sees five hands. */
const MOST = 25;

export interface CluedGlow {
  mesh: InstancedMesh;
  /** Puts it around these cards, where they are now, and around no others. */
  show(cards: readonly Mesh[]): void;
}

/** It stands right behind the cards, so that it covers no face. It is all one draw call. */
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
  return {
    mesh,
    show(cards) {
      cards.forEach((card, i) => {
        card.updateMatrix();
        mesh.setMatrixAt(i, card.matrix);
      });
      mesh.count = cards.length;
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
