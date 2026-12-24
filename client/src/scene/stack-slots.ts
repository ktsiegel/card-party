// Shows which suit an empty stack is for, by the color and symbol of its suit.

import type { Variant } from '@hanabi-live/game';
import { Mesh, PlaneGeometry } from 'three/webgpu';
import { HEIGHT, WIDTH } from '../card-face';
import { suitLook } from '../suits';
import { CARD } from './cards';
import { UNREFLECTED } from './shared';
import { hasSign, makePicture } from './stack-signs';

/** How wide the edge is. A corner is as round as a card's. */
const EDGE = 11;

/** The outline of a card, as large as one. It is dimmer than a card, so that it doesn't look played. */
export function makeStackSlot(variant: Variant, suit: number): { mesh: Mesh; dispose(): void } {
  const look = suitLook(variant, suit);
  // Black would be lost on the wood, and so would the darker shades of a color.
  const colors = look.dark ? [look.sky[0]!] : look.emblem && look.ink ? look.ink : look.colors;
  const { map, material, context } = makePicture(WIDTH, HEIGHT);
  /** All its colors from left to right, over this width from the middle. */
  const paint = (middle: number, half: number): CanvasGradient => {
    const gradient = context.createLinearGradient(middle - half, 0, middle + half, 0);
    colors.forEach((color, i) => gradient.addColorStop(i / Math.max(1, colors.length - 1), color));
    return gradient;
  };

  context.beginPath();
  context.roundRect(EDGE, EDGE, WIDTH - 2 * EDGE, HEIGHT - 2 * EDGE, 20);
  context.fillStyle = 'rgb(8 8 24 / 0.45)';
  context.fill();
  context.fillStyle = context.strokeStyle = paint(WIDTH / 2, WIDTH / 2);
  context.globalAlpha = 0.14;
  context.fill();
  context.globalAlpha = 0.6;
  context.lineWidth = EDGE;
  context.stroke();

  // A stack with a sign has its symbol below that already.
  const symbols = hasSign(variant, suit) ? [] : look.symbols;
  const scale = [1.75, 1.25, 0.95][symbols.length - 1]!;
  context.lineWidth = 9;
  context.lineJoin = 'round';
  context.strokeStyle = 'rgb(5 6 20 / 0.9)';
  context.fillStyle = paint(0, 60);
  symbols.forEach((symbol, i) => {
    const path = new Path2D(symbol);
    context.setTransform(scale, 0, 0, scale, WIDTH / 2, HEIGHT / 2 + (i - (symbols.length - 1) / 2) * 135 * scale);
    context.stroke(path);
    context.fill(path, 'evenodd');
  });

  const mesh = new Mesh(new PlaneGeometry(CARD.width, CARD.height), material);
  mesh.layers.set(UNREFLECTED);
  // After the soft shadows of the stacks beside it, which would darken it.
  mesh.renderOrder = 2;
  return {
    mesh,
    dispose() {
      for (const part of [mesh.geometry, map, material]) part.dispose();
    },
  };
}
