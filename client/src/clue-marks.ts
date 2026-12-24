// What you know about a card in your hand, on its back: what it can still be, laid out as on hanab.live.

import { type CardState, START_CARD_RANK, type Variant } from '@hanabi-live/game';
import { BURSTS, DARK, drawBurst, drawPicture, drawSkyline, HEIGHT, NUMBERS, WIDTH } from './card-face.ts';
import { seededRandom } from './scene/shared.ts';
import { DOUBLE, PALM, PEONY, RINGS, type SuitLook, suitLook } from './suits.ts';

type Context = CanvasRenderingContext2D;

/** `gone` is what the clues allow, but the cards that you see rule out. What is in neither list isn't shown. */
interface Choices {
  left: readonly number[];
  gone: readonly number[];
}
export interface Known {
  suits: Choices;
  ranks: Choices;
}

/** Undefined if nothing is possible. This never uses `suitIndex` and `rank`, which can name your own cards. */
export function knownOf({ possibleCards, possibleCardsFromClues }: Pick<CardState, 'possibleCards' | 'possibleCardsFromClues'>): Known | undefined {
  if (!possibleCards.length) return undefined;
  const choices = (part: 0 | 1): Choices => {
    const [left, clued] = [possibleCards, possibleCardsFromClues].map((cards) => [...new Set<number>(cards.map((card) => card[part]))].sort((a, b) => a - b));
    return { left: left!, gone: clued!.filter((each) => !left!.includes(each)) };
  };
  return { suits: choices(0), ranks: choices(1) };
}

/** Numbers of a color that isn't known. */
const SILVER = ['#ffffff', '#b9c4d8', '#eef2f8', '#cfd7e6'];

/** The slanted brush of the fronts, with its middle at 0 and about 100 high. */
function brush(rank: number): Path2D {
  const path = new Path2D();
  const start = rank === START_CARD_RANK;
  for (let i = -9; i <= 9; i++) {
    path.addPath(new Path2D(NUMBERS[rank]), new DOMMatrix(start ? [1.1, 0, 0, 1, i * 0.45 - 24, -46] : [1.1, 0, -0.17, 1.08, i - 24, i * -0.55 - 49]));
  }
  return path;
}

/** With the dark line and the pale rim that it has on the fronts. `line` is how thick a number's brush is, and 0 for a symbol. */
function stamp(context: Context, path: Path2D, line: number, colors: readonly string[], [x, y, size]: readonly [number, number, number]): void {
  context.save();
  context.translate(x, y);
  context.scale(size, size);
  context.lineJoin = context.lineCap = 'round';
  const paint = context.createLinearGradient(0, -50, 0, 50);
  colors.forEach((color, i) => paint.addColorStop(i / Math.max(1, colors.length - 1), color));
  for (const [style, extra] of [[DARK, 16], ['#ffffff', 6], [paint, 0]] as const) {
    context.strokeStyle = context.fillStyle = style;
    context.lineWidth = line + extra || 1;
    if (line + extra) context.stroke(path);
    if (!line) context.fill(path, extra ? 'nonzero' : 'evenodd');
  }
  context.restore();
}

/** Rainbow has its stripes twice: for its number, and for its symbol. */
const inkOf = ({ ink }: SuitLook) => (ink && ink.length > 8 ? ink.slice(ink.length / 2) : ink);

/** A suit's symbols side by side, in the space of one. */
function drawSuit(context: Context, variant: Variant, suitIndex: number, x: number, y: number, size: number): void {
  const look = suitLook(variant, suitIndex);
  const { symbols, colors } = look;
  const each = size * [1, 0.62, 0.45][symbols.length - 1]!;
  symbols.forEach((symbol, i) => {
    const fill = inkOf(look) ?? [symbols.length > 1 ? (colors[i] ?? '#ffffff') : colors[0]!];
    stamp(context, new Path2D(symbol), 0, fill, [x + (i - (symbols.length - 1) / 2) * 130 * each, y, each]);
  });
}

/** Draws something, fainter and crossed out if it is gone. */
function drawChoice(context: Context, gone: boolean, x: number, y: number, draw: () => void): void {
  context.globalAlpha = gone ? 0.35 : 1;
  draw();
  context.globalAlpha = 1;
  if (!gone) return;
  context.lineCap = 'round';
  for (const [style, width] of [[DARK, 15], ['#e9edf5', 6.5]] as const) {
    context.strokeStyle = style;
    context.lineWidth = width;
    context.stroke(new Path2D(`M ${x - 17},${y - 17} l 34,34 m 0,-34 l -34,34`));
  }
}

/** The usual back, dimmed, or the sky of the card's color once that is known. */
export function drawKnown(variant: Variant, { suits, ranks }: Known, width: number): HTMLCanvasElement {
  const [suit, rank] = [suits, ranks].map(({ left }) => (left.length === 1 ? left[0] : undefined));
  const look = suit === undefined ? undefined : suitLook(variant, suit);
  const [colors, hearts] = look ? [look.colors, look.hearts] : [['#c4ccda'], ['#ffffff']];
  const random = seededRandom(5);
  const context = drawPicture(width, look?.sky ?? ['#6d7890', '#4c566e', '#323a52', '#222940', '#151a2c'], random, (sky) => {
    const bursts = rank === undefined ? ([[-52, -112, 74], [40, 0, 88], [74, -130, 56], [-72, 48, 48]] as const) : BURSTS[rank]!;
    bursts.forEach((burst, i) => {
      const firework = (rank !== undefined && look?.firework) || [PEONY, DOUBLE, PALM, RINGS][i % 4]!;
      drawBurst(sky, burst, firework, colors[i % colors.length]!, hearts[i % hearts.length]!, random);
    });
    drawSkyline(sky, look ? colors[0]! : '#9aa3b5', '#0a0d1c');
    // The marks have to stand out from it.
    sky.fillStyle = look ? '#050a3058' : '#070b1e96';
    sky.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  });

  // Everything has its own place, which stays empty once it is ruled out. The numbers are below, until one is known.
  const middle = rank === undefined ? -52 : 0;
  if (suit !== undefined) {
    drawSuit(context, variant, suit, 0, middle, rank === undefined ? 1.45 : 1.02);
  } else {
    for (const i of [...suits.left, ...suits.gone]) {
      const angle = (i / variant.suits.length - 0.25) * Math.PI * 2;
      // Flatter between large numbers, to stay clear of them.
      const [x, y] = [Math.cos(angle) * 84, middle + Math.sin(angle) * (rank === undefined ? 84 : 60)];
      drawChoice(context, suits.gone.includes(i), x, y, () => drawSuit(context, variant, i, x, y, 0.54));
    }
  }
  if (rank !== undefined) {
    const paint = look ? (inkOf(look) ?? colors.slice(0, look.symbols.length)) : SILVER;
    for (const turn of [0, Math.PI]) {
      context.save();
      context.rotate(turn);
      stamp(context, brush(rank), 8, paint, look ? [-76, -118, 1.08] : [-82, -130, 0.96]);
      context.restore();
    }
  } else {
    const apart = 255 / variant.ranks.length;
    for (const each of [...ranks.left, ...ranks.gone]) {
      const x = (variant.ranks.indexOf(each as never) - (variant.ranks.length - 1) / 2) * apart;
      drawChoice(context, ranks.gone.includes(each), x, 128, () => stamp(context, brush(each), 8, SILVER, [x, 128, apart / 77]));
    }
  }
  return context.canvas;
}
