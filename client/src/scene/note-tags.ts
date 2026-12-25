// Paper tags on the cards that you wrote a note about.

import { CanvasTexture, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import type { Game } from '../connection';
import type { Notes } from '../notes';
import { CARD } from './cards';
import { type Hands, SPACING } from './hands';
import { retire, UNREFLECTED } from './shared';

export interface NoteTags {
  /**
   * Puts the notes on the cards in hands. Call it after `show` of the hands, and when a note or the window changes. In a
   * `low` window, buttons are where the text would go, so your own cards get a small sheet too.
   */
  show(game?: Game, low?: boolean): void;
}

const INK = '#2a1608';
/** Of a tag with text, in pixels of its picture. */
const [WIDE, EDGE] = [256, 12];
/** The largest letters that fit are used, as a card can be small. On a phone, only the first two are easy to read. */
const SIZES = [{ font: 58, lines: 2 }, { font: 46, lines: 2 }, { font: 38, lines: 2 }];

/** Breaks a text into lines, also inside a word that is too long for one. `fits` says whether a line does. */
export function wrap(text: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && fits(`${line} ${word}`)) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const letter of word) {
      if (line && !fits(line + letter)) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  return [...lines, line];
}

/** The start of the text, if it is too long. Without a text, it is a small sheet of paper with writing on it. */
function drawTag(text?: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const paper = (width: number, height: number): void => {
    [canvas.width, canvas.height] = [width, height];
    const sheet = new Path2D();
    sheet.roundRect(5, 5, width - 10, height - 10, 14);
    context.fillStyle = '#fff3c4';
    context.fill(sheet);
    context.strokeStyle = INK;
    context.lineWidth = 6;
    context.stroke(sheet);
  };
  if (!text) {
    paper(128, 128);
    context.lineWidth = 11;
    context.lineCap = 'round';
    context.stroke(new Path2D('M 32,40 H 96 M 32,64 H 96 M 32,88 H 70'));
    return canvas;
  }
  const letters = (font: number): string => `700 ${font}px system-ui, sans-serif`;
  const fits = (line: string): boolean => context.measureText(line).width <= WIDE - EDGE * 2;
  let [size, lines] = [SIZES[0]!, [] as string[]];
  for (size of SIZES) {
    context.font = letters(size.font);
    lines = wrap(text, fits);
    // Rather smaller than with a word broken in two.
    if (lines.length <= size.lines && text.split(/\s+/).every(fits)) break;
  }
  if (lines.length > size.lines) {
    lines = lines.slice(0, size.lines);
    let last = lines.pop()!;
    while (last && !fits(`${last}…`)) last = [...last].slice(0, -1).join('');
    lines.push(`${last.trimEnd()}…`);
  }
  paper(WIDE, Math.round(lines.length * size.font * 1.12 + EDGE * 2));
  // Another size of the canvas has cleared this.
  context.font = letters(size.font);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = INK;
  lines.forEach((line, i) => context.fillText(line, WIDE / 2, EDGE + size.font * 1.12 * (i + 0.53)));
  return canvas;
}

function makeMaterial(text?: string): SpriteNodeMaterial {
  const map = new CanvasTexture(drawTag(text));
  map.colorSpace = SRGBColorSpace;
  return new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
}

/** Your own cards have room for the text below them. Those of others get a small sheet, as they are too small for it. */
export function makeNoteTags(hands: Pick<Hands, 'find'>, notes: Pick<Notes, 'of'>): NoteTags {
  let sheet: SpriteNodeMaterial | undefined;
  /** By the card's order in the deck. */
  const tags = new Map<number, { look: string; sprite: Sprite }>();

  function take(order: number): void {
    const { sprite } = tags.get(order)!;
    tags.delete(order);
    retire(sprite);
    const { material } = sprite;
    if (material === sheet) return;
    // A little later, as in `retire`.
    setTimeout(() => {
      (material as SpriteNodeMaterial).map!.dispose();
      material.dispose();
    }, 1000);
  }

  return {
    show(game, low = false) {
      const inHand = game?.state.hands.flat() ?? [];
      const front: readonly number[] = game?.state.hands[game.seat] ?? [];
      const wanted = new Map<number, { own: boolean; text: string; look: string }>();
      for (const order of inHand) {
        const own = front.includes(order);
        const text = own && !low ? notes.of(order) : '';
        if (notes.of(order) && hands.find(order)) wanted.set(order, { own, text, look: `${own} ${text}` });
      }
      for (const [order, { look, sprite }] of [...tags]) {
        // Another game has other cards.
        if (wanted.get(order)?.look !== look || sprite.parent !== hands.find(order)) take(order);
      }
      for (const [order, { own, text, look }] of wanted) {
        if (tags.has(order)) continue;
        const sprite = new Sprite(text ? makeMaterial(text) : (sheet ??= makeMaterial()));
        const { width, height } = sprite.material.map!.image as HTMLCanvasElement;
        const wide = text ? SPACING * 0.98 : 0.3;
        sprite.scale.set(wide, (wide * height) / width, 1);
        const corner = CARD.width / 2 - 0.12;
        if (text) {
          // Below the rail.
          sprite.center.set(0.5, 1);
          sprite.position.set(0, -CARD.height / 2 - 0.2, 0);
        } else {
          // Where a card has the least: the upper right of your own, which face away, and the lower left of a front.
          sprite.position.set(own && game!.watching ? corner : -corner, (CARD.height / 2) * (own ? 1 : -1), 0);
        }
        sprite.layers.set(UNREFLECTED);
        hands.find(order)!.add(sprite);
        tags.set(order, { look, sprite });
      }
    },
  };
}
