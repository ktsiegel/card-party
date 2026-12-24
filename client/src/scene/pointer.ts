import type { CardOrder } from '@hanabi-live/game';
import { CanvasTexture, Color, Mesh, MeshBasicMaterial, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { CARD } from './cards';
import type { Hands } from './hands';
import { time, UNREFLECTED } from './shared';

/** How far the outline reaches past a card, and the size of an arrow. Cards are 0.79 wide. */
const RIM = 0.045;
const ARROW = 0.42;

/** An arrow that bobs. The scene's clock stands still for reduced motion, and so does the arrow. */
function arrowMaterial(): SpriteNodeMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const arrow = new Path2D('M 46,12 H 82 V 58 H 112 L 64,116 L 16,58 H 46 Z');
  context.lineJoin = 'round';
  context.lineWidth = 20;
  context.strokeStyle = '#1a0d04';
  context.stroke(arrow);
  context.fillStyle = '#ffd23e';
  context.fill(arrow);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const material = new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
  material.positionNode = vec3(0, time.mul(5).sin().mul(0.04), 0);
  return material;
}

/**
 * Returns a function that points at cards in hands, by their order in the deck, instead of those it pointed at
 * before. Make one per page. The marks move with their cards, and a card that leaves its hand takes its mark along.
 */
export function makePointer(hands: Pick<Hands, 'find'>): (orders: readonly CardOrder[]) => void {
  const bright = new MeshBasicMaterial({ color: new Color('#ffc83d').multiplyScalar(1.8) });
  let arrows: SpriteNodeMaterial | undefined;
  const marks: [outline: Mesh, arrow: Sprite][] = [];
  return (orders) => {
    for (const part of marks.flat()) part.removeFromParent();
    orders.forEach((order, i) => {
      const card = hands.find(order);
      if (!card) return;
      const [outline, arrow] = (marks[i] ??= [new Mesh(card.geometry, bright), new Sprite((arrows ??= arrowMaterial()))]);
      // A slightly larger but thinner copy of the card inside it, so that only its rim shows.
      outline.geometry = card.geometry;
      outline.scale.set(1 + (2 * RIM) / CARD.width, 1 + (2 * RIM) / CARD.height, 0.5);
      arrow.scale.setScalar(ARROW);
      arrow.position.y = CARD.height / 2 + 0.3;
      for (const part of [outline, arrow]) part.layers.set(UNREFLECTED);
      card.add(outline, arrow);
    });
  };
}
