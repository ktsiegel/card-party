import { START } from './art';
import { CLUE_COLORS, recipeOf } from './deck';

/** The numbers of one stack in the order they go on. */
export interface Order {
  done: number[];
  /** What can go on now. Several, if the stack may still go either way. */
  next: { rank: number; way?: 'up' | 'down' }[];
  later: number[];
}

/** What a stack's sign says, or nothing if it simply counts from 1 to 5. The rules are those of `getNextPlayableRanks` in hanabi-live's game library. */
export function signOf(recipe: string, stacks: readonly number[][], suit: number): Order | undefined {
  const { suits, flags } = recipeOf(recipe);
  const done = stacks[suit] ?? [];
  const last = done.at(-1);
  if (flags.includes('sudoku')) {
    if (last === undefined) {
      const taken = stacks.map(([first]) => first);
      return { done, next: [1, 2, 3, 4, 5].filter((rank) => !taken.includes(rank)).map((rank) => ({ rank })), later: [] };
    }
    const rest = Array.from({ length: 5 - done.length }, (_, i) => ((last + i) % 5) + 1);
    return { done, next: rest.slice(0, 1).map((rank) => ({ rank })), later: rest.slice(1) };
  }
  const run = (from: number, to: number): number[] => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + Math.sign(to - from) * i);
  if (flags.includes('updown')) {
    if (last === undefined) return { done, next: [{ rank: 1, way: 'up' }, { rank: START }, { rank: 5, way: 'down' }], later: [] };
    if (last === START) return { done, next: [{ rank: 2, way: 'up' }, { rank: 4, way: 'down' }], later: [] };
    const falling = done.length > 1 ? last < done.at(-2)! : last === 5;
    if (last === (falling ? 1 : 5) && done.length > 1) return { done, next: [], later: [] };
    const rest = falling ? run(last - 1, 1) : run(last + 1, 5);
    return { done, next: [{ rank: rest[0]!, way: falling ? 'down' : 'up' }], later: rest.slice(1) };
  }
  if (!suits[suit]!.flags.includes('rev')) return undefined;
  const rest = last === 1 ? [] : run((last ?? 6) - 1, 1);
  return { done, next: rest.slice(0, 1).map((rank) => ({ rank, way: 'down' })), later: rest.slice(1) };
}

const FONT = 'system-ui, sans-serif';

/** A sign by a stack: played numbers filled in, the next one large and gold, and later ones only outlined. On a phone, `brief` leaves only the next. */
export function drawSign(context: CanvasRenderingContext2D, width: number, height: number, { done, next, later }: Order, color: string, brief = false): void {
  context.fillStyle = '#0b1024';
  context.strokeStyle = '#ffcf87';
  context.lineWidth = 6;
  context.beginPath();
  context.roundRect(4, 4, width - 8, height - 8, 26);
  context.fill();
  context.stroke();
  interface Tile { rank: number; kind: 'done' | 'next' | 'or' | 'later'; way?: 'up' | 'down' | undefined }
  const choices = next.flatMap(({ rank, way }, i): Tile[] => [...(i ? [{ rank: 0, kind: 'or' } as const] : []), { rank, way, kind: 'next' }]);
  const tiles: Tile[] = brief ? choices : [...done.map((rank): Tile => ({ rank, kind: 'done' })), ...choices, ...later.map((rank): Tile => ({ rank, kind: 'later' }))];
  const big = next.length > 3 ? 1.35 : next.length > 1 ? 1.6 : 2.3;
  const share = (kind: Tile['kind']): number => (kind === 'or' ? 0.62 : kind === 'next' ? big : 1);
  const unit = Math.min((width - 36) / tiles.reduce((sum, { kind }) => sum + share(kind), 0), brief ? 130 : 76);
  let x = (width - unit * tiles.reduce((sum, { kind }) => sum + share(kind), 0)) / 2;
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  for (const { rank, kind, way } of tiles) {
    const wide = unit * share(kind);
    if (kind === 'or') {
      context.fillStyle = '#fff3dc';
      context.font = `800 ${Math.min(44, wide * 0.85)}px ${FONT}`;
      context.fillText('or', x + wide / 2, height / 2 + 14, wide);
      x += wide;
      continue;
    }
    const tall = kind === 'next' ? height - 40 : height * 0.5;
    context.beginPath();
    context.roundRect(x + 4, (height - tall) / 2, wide - 8, tall, 14);
    context.fillStyle = kind === 'next' ? '#ffd23e' : kind === 'done' ? color : '#0b1024';
    context.fill();
    if (kind === 'later') {
      context.lineWidth = 4;
      context.strokeStyle = '#7f8bb0';
      context.stroke();
    }
    if (rank === START) {
      // The start card's own sign.
      const [cx, cy, reach] = [x + wide / 2, height / 2, tall * 0.4];
      const head = Math.min(reach * 0.62, wide * 0.3);
      context.lineWidth = Math.max(7, reach * 0.24);
      context.lineJoin = context.lineCap = 'round';
      context.strokeStyle = '#0a0f26';
      context.stroke(new Path2D(`M ${cx},${cy - reach} V ${cy + reach} M ${cx - head},${cy - reach + head} L ${cx},${cy - reach} L ${cx + head},${cy - reach + head} M ${cx - head},${cy + reach - head} L ${cx},${cy + reach} L ${cx + head},${cy + reach - head}`));
      x += wide;
      continue;
    }
    const size = kind === 'next' ? 128 : 62;
    context.fillStyle = kind === 'later' ? '#c4ccda' : '#0a0f26';
    context.font = `900 ${size}px ${FONT}`;
    const middle = x + wide / 2;
    // The way the stack goes from here.
    const shift = way && kind === 'next' ? unit * 0.3 : 0;
    context.fillText(String(rank), middle - shift, height / 2 + size * 0.36, wide - 14 - shift * 1.4);
    if (shift) {
      const [cx, sign] = [middle + wide * 0.27, way === 'up' ? -1 : 1];
      context.beginPath();
      context.moveTo(cx, height / 2 + sign * 38);
      context.lineTo(cx - 24, height / 2 - sign * 2);
      context.lineTo(cx - 9, height / 2 - sign * 2);
      context.lineTo(cx - 9, height / 2 - sign * 36);
      context.lineTo(cx + 9, height / 2 - sign * 36);
      context.lineTo(cx + 9, height / 2 - sign * 2);
      context.lineTo(cx + 24, height / 2 - sign * 2);
      context.fill();
    }
    x += wide;
  }
}

/** What a player at the table hears: an animal that hides the clue, or a clue that marks no card. */
export type Said = 'cow' | 'pig' | 'duck' | 'blind-color' | 'blind-number';

function animal(context: CanvasRenderingContext2D, said: Said): void {
  const oval = (x: number, y: number, rx: number, ry: number, color: string, turn = 0): void => {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(x, y, rx, ry, turn, 0, 7);
    context.fill();
  };
  const eyes = (y: number, apart: number): void => {
    for (const side of [-1, 1]) oval(side * apart, y, 9, 11, '#14161f'), oval(side * apart + 3, y - 4, 3, 4, '#ffffff');
  };
  if (said === 'cow') {
    for (const side of [-1, 1]) {
      oval(side * 58, -62, 9, 26, '#e8c98a', side * 0.5);
      oval(side * 84, -22, 30, 15, '#2b2a30', side * 0.35);
    }
    oval(0, 0, 68, 76, '#f6f3ec');
    oval(-36, -26, 30, 36, '#2b2a30', 0.4);
    oval(-30, -18, 14, 17, '#f6f3ec');
    oval(0, 44, 58, 36, '#d9a877');
    for (const side of [-1, 1]) oval(side * 22, 42, 8, 11, '#6b4426');
    eyes(-16, 29);
  } else if (said === 'pig') {
    for (const side of [-1, 1]) {
      context.fillStyle = '#c98a5a';
      context.beginPath();
      context.moveTo(side * 26, -62);
      context.lineTo(side * 82, -88);
      context.lineTo(side * 72, -22);
      context.fill();
    }
    oval(0, 0, 80, 74, '#e8b48a');
    oval(0, 22, 38, 28, '#c98a5a');
    for (const side of [-1, 1]) oval(side * 14, 22, 7, 12, '#5a3418');
    eyes(-22, 38);
  } else {
    oval(0, -4, 68, 72, '#ffd84a');
    for (const [x, turn] of [[-14, -0.5], [0, 0], [14, 0.5]] as const) oval(x, -80, 7, 20, '#ffd84a', turn);
    oval(0, 26, 58, 17, '#ff8a1f');
    oval(0, 38, 44, 13, '#e06a10');
    eyes(-20, 30);
  }
}

export function drawBubble(context: CanvasRenderingContext2D, width: number, height: number, said: Said): void {
  const tall = height - 60;
  const shape = new Path2D(`M 50,14 H ${width - 50} Q ${width - 14},14 ${width - 14},50 V ${tall - 36} Q ${width - 14},${tall} ${width - 50},${tall} H 170 L 60,${height - 8} L 90,${tall} H 50 Q 14,${tall} 14,${tall - 36} V 50 Q 14,14 50,14 Z`);
  context.lineJoin = 'round';
  context.lineWidth = 16;
  context.strokeStyle = '#0a0f26';
  context.stroke(shape);
  context.fillStyle = '#fff6e2';
  context.fill(shape);
  const text = (words: string, y: number, size: number, color = '#1a0d04'): void => {
    context.fillStyle = color;
    context.font = `900 ${size}px ${FONT}`;
    context.textAlign = 'left';
    context.fillText(words, 262, y, width - 262 - 34);
  };
  context.save();
  context.translate(142, tall / 2 + 10);
  if (said === 'cow' || said === 'pig' || said === 'duck') {
    context.scale(1.02, 1.02);
    animal(context, said);
    context.restore();
    text({ cow: 'Moo!', pig: 'Oink!', duck: 'Quack!' }[said], tall / 2 + 14, 116);
    text({ cow: 'some color', pig: 'some number', duck: 'a clue' }[said], tall / 2 + 82, 54, '#7a4a1c');
    return;
  }
  const { symbol, fill } = CLUE_COLORS.Red!;
  context.fillStyle = said === 'blind-color' ? fill : '#1a0d04';
  context.beginPath();
  context.roundRect(-88, -88, 176, 176, 34);
  context.fill();
  if (said === 'blind-color') {
    context.scale(1.05, 1.05);
    context.fillStyle = '#ffffff';
    context.strokeStyle = '#0a0f26';
    context.lineWidth = 14;
    context.stroke(new Path2D(symbol));
    context.fill(new Path2D(symbol));
  } else {
    context.fillStyle = '#fff6e2';
    context.font = `900 150px ${FONT}`;
    context.textAlign = 'center';
    context.fillText('4', 0, 54);
  }
  context.restore();
  text('At least', tall / 2 - 4, 84);
  text('one card', tall / 2 + 76, 84);
}
