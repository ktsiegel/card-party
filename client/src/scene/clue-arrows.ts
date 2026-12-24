// Arrows at the cards that the latest clue touched, which say what the clue was.

import { getClueName, type StateClue, type Variant } from '@hanabi-live/game';
import { CanvasTexture, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import type { Game } from '../connection';
import { CLUE_COLORS, suitLook, suitOfColor } from '../suits';
import { CARD } from './cards';
import type { Hands } from './hands';
import { bobbing, type Pointer } from './pointer';
import type { GameScene } from './scene';
import { retire, UNREFLECTED } from './shared';
import { hasSign } from './stack-signs';

export interface ClueArrows {
  /**
   * Puts an arrow above each card that the latest clue touched, as long as it is in its hand. They stay until the next
   * clue or the end of the game. Call it after `show` of the hands.
   */
  show(game?: Game): void;
}

/** What an arrow looks like: a color clue's arrow has its color and symbol, and any other is white with the clue's name. */
interface Look {
  color: string;
  /** For what is on it. */
  ink: string;
  symbol?: string | undefined;
  text?: string;
}

const DARK = '#0a0d1c';
const WHITE = '#ffffff';

/** In "Duck" and "Cow and Pig", a clue's name is only the sound that everyone hears. */
export function arrowLook(clue: StateClue, variant: Variant): Look {
  const color = clue.type === 'color' ? variant.clueColors[clue.color] : undefined;
  if (!color) return { color: WHITE, ink: DARK, text: getClueName(clue, variant) };
  // Some variants have several suits of a color, or none, and then no symbol stands for it.
  const suit = suitOfColor(variant, color);
  const look = suit === undefined ? undefined : suitLook(variant, suit);
  const { colors } = look ?? CLUE_COLORS[color.name] ?? { colors: [color.fill] };
  return { color: colors[0]!, ink: look?.dark ? WHITE : DARK, symbol: look?.symbols[0] };
}

function makeMaterial({ color, ink, symbol, text }: Look): SpriteNodeMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.scale(2, 2);
  const word = !!text && text.length > 1;
  const arrow = new Path2D(word ? 'M 12,12 H 116 V 62 H 100 L 64,104 L 28,62 H 12 Z' : 'M 36,12 H 92 V 66 H 114 L 64,116 L 14,66 H 36 Z');
  /** The middle of what is on it, from the top. */
  const middle = word ? 38 : 54;
  context.lineJoin = 'round';
  // The pale rim shows a dark arrow against the night, and the dark one a pale arrow against a card.
  for (const [style, width] of [[DARK, 20], [WHITE, 11], [color, 3]] as const) {
    context.fillStyle = context.strokeStyle = style;
    context.lineWidth = width;
    context.stroke(arrow);
    context.fill(arrow);
  }
  context.fillStyle = ink;
  if (text) {
    context.font = `900 ${word ? 38 : 72}px system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 64, word ? middle : middle + 2, word ? 100 : 58);
  }
  if (symbol) {
    context.translate(64, middle);
    context.scale(0.42, 0.42);
    context.fill(new Path2D(symbol), 'evenodd');
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const material = new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
  material.positionNode = bobbing;
  return material;
}

/** An arrow makes room while `pointer` has one at its card, or shows the cards of another clue. */
export function makeClueArrows({ onFrame }: GameScene, hands: Pick<Hands, 'find'>, pointer: Pick<Pointer, 'covers'>): ClueArrows {
  /** Few, as a variant has about ten clues. */
  const materials = new Map<string, SpriteNodeMaterial>();
  let arrows: { order: number; sprite: Sprite }[] = [];

  onFrame(() => {
    for (const { order, sprite } of arrows) sprite.visible = !pointer.covers(order);
  });

  return {
    show(game) {
      for (const { sprite } of arrows) retire(sprite);
      arrows = [];
      const clue = game?.state.clues.at(-1);
      if (!clue || game!.state.turn.currentPlayerIndex === undefined) return;
      const { state, seat, watching } = game!;
      const hand: readonly number[] = state.hands[seat]!;
      const look = arrowLook(clue, game!.variant);
      const signs = game!.variant.suits.some((_, suit) => hasSign(game!.variant, suit));
      const key = JSON.stringify(look);
      const material = materials.get(key) ?? makeMaterial(look);
      materials.set(key, material);
      arrows = clue.list.flatMap((order) => {
        const card = hands.find(order);
        if (!card) return [];
        const front = hand.includes(order);
        const sprite = new Sprite(material);
        sprite.layers.set(UNREFLECTED);
        // Smaller at the cards in front and partly over them, as the stacks are right behind them, and even closer if those
        // have signs in front. A bit to the right there, clear of the number. Your own cards face away.
        sprite.scale.setScalar(front ? 0.44 : 0.62);
        const y = !front ? 0.36 : signs ? -0.13 : 0.03;
        sprite.position.set(front && signs ? (watching ? 0.09 : -0.09) : 0, CARD.height / 2 + y, 0);
        sprite.visible = !pointer.covers(order);
        card.add(sprite);
        return { order, sprite };
      });
    },
  };
}
