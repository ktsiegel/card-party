// The marks on a card that say how clues touch it and what else is unusual about it, from the variant's rules.

import {
  doesCardMatchClueColor,
  doesCardMatchClueRank,
  getNumCopiesOfCard,
  isCardInverted,
  type KnownCardIdentity,
  START_CARD_RANK,
  type Variant,
} from '@hanabi-live/game';
import { CLUE_COLORS } from './suits.ts';

type Context = CanvasRenderingContext2D;

/** Undefined means that a card is as its suit and number say. */
export interface Marks {
  /** The names of the colors that touch it. */
  colors?: readonly string[];
  /** The numbers that touch it. */
  numbers?: readonly number[];
  /** Playing it discards it, and discarding it plays it. */
  swap: boolean;
  /** Its suit is built from 5 down to 1. */
  down: boolean;
  copies?: number;
}

const USUAL_COPIES: Record<number, number> = { 1: 3, 2: 2, 3: 2, 4: 2, 5: 1, [START_CARD_RANK]: 1 };
const DARK = '#0a0f26';
const HALO = '#04082a';

export function marksOf(variant: Variant, { suitIndex, rank }: KnownCardIdentity): Marks {
  const { suits, clueColors, clueRanks } = variant;
  const suit = suits[suitIndex]!;
  const colors = clueColors.filter((color) => doesCardMatchClueColor(variant, color, suit, rank)).map(({ name }) => name);
  const numbers = clueRanks.filter((said) => doesCardMatchClueRank(variant, said, suitIndex, suit, rank));
  // Red says enough about a card that only red touches, unless another suit is red too.
  const own = colors.length === 1 && suits.filter((other) => other.clueColors.some(({ name }) => name === colors[0]));
  const copies = getNumCopiesOfCard(suit, rank, variant);
  return {
    ...(!(own && own.length === 1 && own[0] === suit) && { colors }),
    // The clues of "Odds and Evens" aren't the numbers on cards.
    ...(!variant.oddsAndEvens && numbers.join() !== `${rank}` && { numbers }),
    swap: isCardInverted(variant, suitIndex, rank),
    down: suit.reversed,
    ...(copies !== USUAL_COPIES[rank] && { copies }),
  };
}

/** A band just inside the card's edge, in the colors that touch the card. Without any, it is a row of empty boxes. */
export function drawFrame(context: Context, colors: readonly string[], small: boolean): void {
  const fills = colors.map((name) => CLUE_COLORS[name]!.colors[0]!);
  const wide = small ? 22 : 19;
  const inset = 4 + wide / 2;
  const [w, h] = [143 - inset, 203 - inset];
  const band = new Path2D();
  band.roundRect(-w, -h, w * 2, h * 2, 14);
  const around = 4 * (w + h) - 8 * 14 + 2 * Math.PI * 14;
  context.save();
  const line = (color: string, width: number): void => {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke(band);
  };
  line(DARK, wide + 5);
  if (fills.length === 0) {
    const step = around / 26;
    context.setLineDash([step - 10, 10]);
    line('#e8ecf6', wide);
    context.setLineDash([step - 20, 20]);
    context.lineDashOffset = -5;
    line(DARK, wide - 9);
  } else if (fills.length > 2) {
    const count = Math.round(20 / fills.length) * fills.length;
    const step = around / count;
    context.setLineDash([step - 7, around - step + 7]);
    for (let i = 0; i < count; i++) {
      context.lineDashOffset = -i * step;
      line(fills[i % fills.length]!, wide);
    }
  } else {
    line(fills[0]!, wide);
    if (fills[1]) {
      // The two meet at opposite corners.
      context.clip(new Path2D('M 143,-203 L -143,203 H 143 Z'));
      line(fills[1], wide);
    }
  }
  context.restore();
}

function outlined(context: Context, shape: Path2D, edge: string, fill: string): void {
  for (const [color, width] of [[HALO, 13], [edge, 6]] as const) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke(shape);
  }
  context.fillStyle = fill;
  context.fill(shape);
}

/** A speech bubble: what a clue has to say to touch the card. */
function bubble(context: Context, edge: string, fill: string): void {
  const shape = 'M -34,-32 H 34 Q 42,-32 42,-24 V 22 Q 42,30 34,30 H 14 L 22,48 L -8,30 H -34 Q -42,30 -42,22 V -24 Q -42,-32 -34,-32 Z';
  outlined(context, new Path2D(shape), edge, fill);
}

function disc(context: Context, fill: string): void {
  for (const [color, radius] of [[HALO, 46], ['#ffffff', 41], [fill, 35]] as const) {
    context.fillStyle = color;
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.fill();
  }
}

function write(context: Context, text: string, y: number, size: number, fill: string): void {
  context.font = `900 ${size}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.fillStyle = fill;
  context.fillText(text, 0, y);
}

function strike(context: Context): void {
  for (const [color, width] of [[DARK, 17], ['#ff5a3c', 8]] as const) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke(new Path2D('M -33,22 L 33,-24'));
  }
}

function drawSymbol(context: Context, symbol: string, fill: string): void {
  context.fillStyle = fill;
  context.fill(new Path2D(symbol), 'evenodd');
}

/**
 * An exclamation point on a card that is still needed: a red `disc` on the last of its kind, or on a discard, a yellow
 * `triangle` if only one more is left.
 */
export type Warning = 'disc' | 'triangle';

export function drawMarks(context: Context, { colors, numbers, swap, down, copies }: Marks, twin?: 'sun' | 'moon', twinSymbol = '', warning?: Warning): void {
  /** From the top right corner down. */
  let y = -140;
  const mark = (draw: () => void): void => {
    context.save();
    context.translate(74, y);
    draw();
    context.restore();
    y += 82;
  };
  if (warning) {
    // First, so that it is always in the corner.
    mark(() => {
      context.scale(1.2, 1.2);
      if (warning === 'triangle') {
        // Yellow up to its thin edge, as a thick dark one runs into the exclamation point on small cards.
        outlined(context, new Path2D('M 0,-39 L 43,34 H -43 Z'), '#ffd800', '#ffd800');
        context.translate(0, 10);
        context.scale(0.9, 0.86);
      } else {
        disc(context, '#e0190f');
      }
      context.fillStyle = warning === 'triangle' ? DARK : '#ffffff';
      context.fill(new Path2D('M -8,-27 H 8 L 5,7 H -5 Z M 0,12 a 7,7 0 1 0 0.01,0 Z'));
    });
    y += 14;
  }
  if (colors?.length === 0) {
    mark(() => {
      bubble(context, '#ffffff', DARK);
      Object.values(CLUE_COLORS).forEach((look, i) => {
        context.fillStyle = look.colors[0]!;
        context.beginPath();
        context.moveTo(0, -1);
        context.arc(0, -1, 26, (i * Math.PI) / 2.5, ((i + 1) * Math.PI) / 2.5);
        context.fill();
      });
      strike(context);
    });
  } else if (colors?.length === 1) {
    const { symbols, colors: fills } = CLUE_COLORS[colors[0]!]!;
    mark(() => {
      bubble(context, '#ffffff', fills[0]!);
      context.translate(0, -1);
      context.scale(0.42, 0.42);
      drawSymbol(context, symbols[0]!, DARK);
    });
  }
  if (twin) {
    mark(() => {
      disc(context, twin === 'sun' ? '#8fd0ff' : '#0a1024');
      context.scale(0.556, 0.556);
      drawSymbol(context, twinSymbol, twin === 'sun' ? '#ffd400' : '#fff6d8');
      context.strokeStyle = '#7a3c00';
      context.lineWidth = 5.4;
      if (twin === 'sun') context.stroke(new Path2D(twinSymbol));
    });
  }
  if (numbers) {
    mark(() => {
      if (numbers.length === 0) {
        bubble(context, '#ffffff', DARK);
        write(context, '#', 23, 68, '#ffffff');
        strike(context);
      } else if (numbers.length === 1) {
        bubble(context, '#ffd23e', '#fff6e2');
        write(context, `“${numbers[0]}”`, 17, 47, '#1a0d04');
      } else {
        bubble(context, '#fff6d0', '#ffd23e');
        write(context, `${numbers[0]}-${numbers.at(-1)}`, 16, 45, '#1a0d04');
      }
    });
  }
  if (swap || down) {
    mark(() => {
      disc(context, '#1a0d04');
      context.scale(0.86, 0.86);
      if (down) return drawSymbol(context, 'M -10,-32 H 10 V 0 H 30 L 0,34 L -30,0 H -10 Z', '#ffd23e');
      drawSymbol(context, 'M -30,-22 H 4 V -36 L 34,-16 L 4,4 V -10 H -30 Z', '#ffffff');
      drawSymbol(context, 'M 30,22 H -4 V 36 L -34,16 L -4,-4 V 10 H 30 Z', '#ffb347');
    });
  }
  if (copies !== undefined) {
    // A paper tag.
    context.save();
    context.translate(-70, 146);
    const tag = new Path2D();
    tag.roundRect(-47, -31, 94, 62, 9);
    outlined(context, tag, '#a3160f', '#fff6e2');
    write(context, `×${copies}`, 21, 60, '#7a0f0a');
    context.restore();
  }
}
