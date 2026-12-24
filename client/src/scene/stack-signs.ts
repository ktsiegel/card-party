// Signs for stacks that don't simply count up from 1: reversed suits, "Up or Down" and Sudoku.

import {
  type GameState,
  getNextPlayableRanksAfter,
  getStackDirectionAfterPlay,
  type Rank,
  StackDirection,
  START_CARD_RANK,
  type SuitIndex,
  type Variant,
} from '@hanabi-live/game';
import { CanvasTexture, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SRGBColorSpace } from 'three/webgpu';
import type { Game } from '../connection';
import { type SuitLook, suitLook } from '../suits';
import type { Layout } from './layout';
import { UNREFLECTED } from './shared';

export type Stacks = Pick<GameState, 'playStacks' | 'playStackDirections' | 'playStackStarts'>;

/** The numbers of one stack in the order they go on. */
export interface StackOrder {
  played: number[];
  /** What can go on now, and which way the stack then goes. Several, if that isn't decided yet. */
  next: { rank: number; way?: 'up' | 'down' | undefined }[];
  /** What follows, if there is only one next. */
  later: number[];
}

export const hasSign = ({ upOrDown, sudoku, suits }: Variant, suit: number): boolean => upOrDown || sudoku || suits[suit]!.reversed;

/** Nothing if a card on the stack wasn't named. */
export function stackOrder(variant: Variant, { playStacks, playStackDirections, playStackStarts }: Stacks, shown: Game['shown'], suit: number): StackOrder | undefined {
  const played = playStacks[suit]!.map((order) => shown[order]?.rank);
  if (!played.every((rank) => rank !== undefined)) return undefined;
  const direction = playStackDirections[suit]!;
  const nextAfter = (top: Rank | undefined, now: StackDirection) =>
    getNextPlayableRanksAfter(suit as SuitIndex, top, now, playStackStarts, variant) as readonly Rank[];
  const after = (now: StackDirection, rank: Rank) => getStackDirectionAfterPlay(now, rank, playStackStarts[suit], variant);

  // A START card goes between those of the two ways.
  const place = (rank: Rank): number => (rank === START_CARD_RANK ? 3 : rank);
  const ranks = [...nextAfter(played.at(-1), direction)].sort((a, b) => place(a) - place(b));
  const next = ranks.map((rank) => {
    const way = direction === StackDirection.Undecided ? after(direction, rank) : direction;
    // Sudoku only goes up, but from 5 on to 1, so an arrow would mislead.
    return { rank, way: variant.sudoku ? undefined : way === StackDirection.Up ? 'up' as const : way === StackDirection.Down ? 'down' as const : undefined };
  });
  const later: number[] = [];
  if (ranks.length === 1) {
    let [rank, now] = [ranks[0]!, direction];
    while (played.length + 1 + later.length < variant.stackSize) {
      now = after(now, rank);
      later.push((rank = nextAfter(rank, now)[0]!));
    }
  }
  return { played, next, later };
}

const [WIDTH, HEIGHT] = [512, 256];
const GOLD = '#ffd23e';
const INK = '#0a0f26';
const PANEL = '#0b1024';

/** An arrow from the middle of a shaft, with a head at one end or both. */
function drawArrow(context: CanvasRenderingContext2D, x: number, reach: number, heads: readonly (1 | -1)[]): void {
  const head = reach * 0.6;
  const y = HEIGHT / 2;
  context.lineWidth = reach * 0.34;
  context.strokeStyle = INK;
  context.beginPath();
  context.moveTo(x, y - reach);
  context.lineTo(x, y + reach);
  for (const side of heads) {
    context.moveTo(x - head, y + side * (reach - head));
    context.lineTo(x, y + side * reach);
    context.lineTo(x + head, y + side * (reach - head));
  }
  context.stroke();
}

/** Played numbers filled in, the next one large and gold, and later ones only outlined. `brief` leaves out all but the next. */
function drawSign(context: CanvasRenderingContext2D, { played, next, later }: StackOrder, color: string, brief: boolean): void {
  type Tile = { kind: 'played' | 'next' | 'or' | 'later' | 'complete'; text: string; start?: boolean; way?: 'up' | 'down' | undefined };
  const tile = (kind: Tile['kind']) => (rank: number): Tile => ({ kind, text: `${rank}`, start: rank === START_CARD_RANK });
  // On a phone, three choices leave no room for arrows or "or". Only an empty stack has as many, and there 1 can only go up and 5 down.
  const arrows = !brief || next.length < 3;
  const or: Tile[] = next.length > (brief ? 2 : 3) ? [] : [{ kind: 'or', text: 'or' }];
  const choices = next.flatMap(({ rank, way }, i): Tile[] => [...(i ? or : []), { ...tile('next')(rank), way: arrows ? way : undefined }]);
  const complete: Tile[] = next.length ? [] : [{ kind: 'complete', text: '✓' }];
  const tiles = brief ? [...choices, ...complete] : [...played.map(tile('played')), ...choices, ...later.map(tile('later'))];

  const tall = brief ? HEIGHT : 180;
  context.clearRect(0, 0, WIDTH, HEIGHT);
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.lineJoin = context.lineCap = 'round';
  const box = (x: number, width: number, height: number, corner: number) => {
    context.beginPath();
    context.roundRect(x, (HEIGHT - height) / 2, width, height, corner);
  };
  box(4, WIDTH - 8, tall - 8, 26);
  context.fillStyle = PANEL;
  context.fill();
  context.lineWidth = 6;
  context.strokeStyle = '#ffcf87';
  context.stroke();

  const big = next.length > 3 ? 1.35 : next.length > 1 ? 1.6 : 2.3;
  const shares = { played: 1, next: big, or: 0.62, later: 1, complete: 2.3 };
  const total = tiles.reduce((sum, { kind }) => sum + shares[kind], 0);
  const unit = Math.min((WIDTH - 36) / total, brief ? 130 : 76);
  let x = (WIDTH - unit * total) / 2;
  for (const { kind, text, start, way } of tiles) {
    const width = unit * shares[kind];
    const middle = x + width / 2;
    const large = kind === 'next' || kind === 'complete';
    if (kind !== 'or') {
      box(x + 4, width - 8, large ? tall - 40 : tall / 2, 14);
      context.fillStyle = kind === 'next' ? GOLD : kind === 'later' ? PANEL : color;
      context.fill();
      if (kind === 'later') {
        context.lineWidth = 4;
        context.strokeStyle = '#7f8bb0';
        context.stroke();
      }
    }
    if (start) {
      // As on the START card, which goes either way.
      drawArrow(context, middle, Math.min(width * 0.42, large ? tall * 0.33 : 32), [1, -1]);
    } else {
      const size = large ? (brief && next.length < 4 ? 200 - 20 * next.length : 136) : kind === 'or' ? Math.min(44, width * 0.85) : 62;
      const aside = way ? width * 0.2 : 0;
      context.fillStyle = kind === 'or' ? '#fff3dc' : kind === 'later' ? '#c4ccda' : INK;
      context.font = `900 ${size}px system-ui, sans-serif`;
      context.fillText(text, middle - aside, HEIGHT / 2 + size * 0.36, width - 14 - aside * 1.6);
      if (way) drawArrow(context, middle + width * 0.27, Math.min(brief ? 56 : 38, width * 0.3), [way === 'up' ? -1 : 1]);
    }
    x += width;
  }
}

/** Something to draw on, and a material that shows it flat and unlit. */
export function makePicture(width: number, height: number): { map: CanvasTexture; material: MeshBasicNodeMaterial; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return { map, material: new MeshBasicNodeMaterial({ map, transparent: true, depthWrite: false }), context: canvas.getContext('2d')! };
}

export interface StackSign {
  /** Its middle is that of the stack, on the table. Cards here are 1 at their own size. */
  group: Group;
  show(order: StackOrder | undefined, signs: Layout['signs']): void;
  dispose(): void;
}

/** What to play next on a stack, on a small board that leans back like a name card. A stack without cards also shows its suit. */
export function makeStackSign(variant: Variant, suit: number): StackSign {
  const look: SuitLook = suitLook(variant, suit);
  // Black would be lost on the wood.
  const color = look.dark ? look.sky[0]! : look.colors[0]!;
  const sign = makePicture(WIDTH, HEIGHT);
  const board = new Mesh(new PlaneGeometry(1, HEIGHT / WIDTH), sign.material);
  board.rotation.x = -0.85;

  const symbol = makePicture(128, 128 * look.symbols.length);
  symbol.context.fillStyle = color;
  look.symbols.forEach((path, i) => {
    symbol.context.setTransform(0.9, 0, 0, 0.9, 64, 64 + 128 * i);
    symbol.context.fill(new Path2D(path), 'evenodd');
  });
  const empty = new Mesh(new PlaneGeometry(0.5, 0.5 * look.symbols.length), symbol.material);
  empty.rotation.x = -Math.PI / 2;

  const group = new Group();
  group.add(board, empty);
  for (const mesh of [board, empty]) {
    mesh.layers.set(UNREFLECTED);
    // After the soft shadows on the table, which would darken them.
    mesh.renderOrder = 2;
  }
  let drawn = '';
  return {
    group,
    show(order, { z, y, width, brief, symbol: back }) {
      group.visible = order !== undefined;
      if (!order) return;
      board.position.set(0, y, z);
      board.scale.setScalar(width);
      empty.position.set(0, 0.012, back);
      empty.visible = order.played.length === 0;
      const key = JSON.stringify([order, brief]);
      if (key === drawn) return;
      drawn = key;
      drawSign(sign.context, order, color, brief);
      sign.map.needsUpdate = true;
    },
    dispose() {
      for (const part of [board.geometry, empty.geometry, sign.map, sign.material, symbol.map, symbol.material]) part.dispose();
    },
  };
}
