import { gameEventSchema, getVariantByRecipe, variantRulesSchema } from '@hanabi-live/game';
import { type BufferGeometry, Group, InstancedMesh, type Material, Matrix4, Mesh, type MeshBasicNodeMaterial, Sprite, Vector3 } from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import curated from '../../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import recorded from '../connection.game.json';
import { connect, type Game } from '../connection';
import type { ServerMessage } from '../messages';
import { CARD, makeCards } from './cards';
import { layoutFor } from './layout';
import { TABLE_TOP } from './setting';
import { makeTablePieces, onPile, onStack, type TablePieces } from './table-pieces';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));

const LAYOUT = layoutFor(1.6, 3);
const rules = variantRulesSchema.parse(recorded.rules);
const moves = recorded.moves.map(({ events }) => z.array(gameEventSchema).parse(events));
const start = (events: typeof moves, more: object = {}): ServerMessage => ({
  type: 'gameStarted', game: 7, variant: rules, players: ['Ana', 'Ben', 'Cleo'], seat: 1, events: events.flat(), ...more,
});

let socket: { onmessage(event: { data: string }): void; onclose(): void };
const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
const enter = () => say({ type: 'hello', version: 1 }, { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
/** What is written on the pile. */
let written: string | undefined;
/** What the last sign to be drawn says. */
let said: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', () => {}); // The pictures are never drawn.
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('Path2D', class {});
  const makeCanvas = () => {
    const canvas = { width: 0, height: 0, getContext: () => context };
    // The pile's number is on the only picture of this size. The rest are signs.
    const isNumber = () => canvas.width === 192;
    const own: Record<string, unknown> = {
      createLinearGradient: () => ({ addColorStop() {} }),
      clearRect: () => (isNumber() ? (written = undefined) : (said = [])),
      measureText: () => ({ width: 0 }),
      fillText: (text: string) => (isNumber() ? (written = text) : said.push(text)),
    };
    const context = new Proxy(own, { get: (known, name: string) => known[name] ?? (() => {}) });
    return canvas;
  };
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: makeCanvas });
  vi.stubGlobal('WebSocket', class {
    static readonly OPEN = 1;
    onmessage() {}
    onclose() {}
    constructor() {
      socket = this;
    }
    send() {}
    close() {}
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Shown = Parameters<TablePieces['show']>[0];
const setUp = (variant: Game['variant']) => {
  const cards = makeCards(variant);
  return { variant, cards, pieces: makeTablePieces(variant, cards) };
};
/** What can be seen on the table: how many cards lie in each place, and what is on top. */
function seen({ variant, cards, pieces }: ReturnType<typeof setUp>, layout = LAYOUT) {
  const parts = pieces.group.children;
  const [covered, empty] = parts.filter((part) => part instanceof InstancedMesh);
  const places = ({ count, instanceMatrix }: InstancedMesh) =>
    Array.from({ length: count }, (_, i) => new Vector3().setFromMatrixPosition(new Matrix4().fromArray(instanceMatrix.array, i * 16)));
  const near = (points: Vector3[], place: Matrix4) => {
    const { x, z } = new Vector3().setFromMatrixPosition(place);
    return points.filter((point) => Math.hypot(point.x - x, point.z - z) < 0.1).length;
  };
  const [under, outlines] = [places(covered!), places(empty!)];
  const flat = parts.filter((part): part is Mesh => part instanceof Mesh && !(part instanceof InstancedMesh) && part.visible);
  const isCard = ({ geometry }: Mesh) => geometry === cards.make().geometry;
  const [tops, slots] = [flat.filter(isCard), flat.filter((part) => !isCard(part))];
  const stacks = variant.suits.map((_, suit) => {
    const place = onStack(layout, variant, suit, 1);
    const top = tops.filter(({ position }) => near([position], place));
    const face = variant.ranks.find((rank) => top[0] && String(materials(cards.make({ suitIndex: suit, rank } as never))) === String(materials(top[0])));
    return { cards: near(under, place) + top.length, face, outline: near(slots.map(({ position }) => position), place) };
  });
  const pile = onPile(layout, 1);
  expect(under.length + tops.length).toBe(near(under, pile) + stacks.reduce((sum, stack) => sum + stack.cards, 0));
  return { pile: near(under, pile), written, outline: near(outlines, pile), stacks };
}
const materials = ({ material }: Mesh) => [material].flat().map(({ uuid }) => uuid);
/** What there should be, from the number of cards on each stack and the ranks on top. */
const expected = (left: number, heights: number[], faces: (number | undefined)[] = heights.map((height) => height || undefined)) => ({
  pile: left,
  written: `${left}`,
  outline: left ? 0 : 1,
  stacks: heights.map((height, i) => ({ cards: height, face: faces[i], outline: height ? 0 : 1 })),
});
/** The engine's own state after a move. */
function engineAfter(move: number) {
  const identities = new Map(moves.slice(0, move + 1).flat().flatMap((event) => ('identity' in event && event.identity ? [[event.order as number, event.identity]] : [])));
  const { cardsLeft, played } = recorded.moves[move]!.state;
  return expected(cardsLeft, rules.suits.map((_, suit) => played.filter((order) => identities.get(order)!.suitIndex === suit).length));
}
const made = (playStacks: number[][], left: number, shown: Shown['shown'] = {}): Shown =>
  ({ state: { playStacks, playStackDirections: playStacks.map(() => 'Down'), playStackStarts: [], cardsRemainingInTheDeck: left }, shown }) as unknown as Shown;

test('the stacks and the pile match the game after every event, a reconnect and a restart', () => {
  const connection = connect('wss://hanabi.test/socket');
  enter();
  say(start([]));
  const table = setUp(connection.view().game!.variant);
  const show = () => table.pieces.show(connection.view().game!, LAYOUT);
  show();
  expect(seen(table)).toEqual(expected(50, [0, 0, 0, 0, 0]));
  moves.forEach((events, move) => {
    for (const event of events) {
      say({ type: 'gameEvents', events: [event] });
      show();
      const { state } = connection.view().game!;
      expect(seen(table)).toEqual(expected(state.cardsRemainingInTheDeck, state.playStacks.map(({ length }) => length)));
    }
    expect(seen(table)).toEqual(engineAfter(move));
  });
  // Otherwise the changes never reach the graphics card.
  for (const part of table.pieces.group.children) {
    if (part instanceof InstancedMesh) expect(part.instanceMatrix.version).toBeGreaterThan(moves.length);
  }
  // So full stacks were seen, but no empty pile.
  expect(engineAfter(moves.length - 1)).toEqual(expected(4, [5, 5, 5, 5, 5]));
  table.pieces.show(made([[], [], [], [], []], 0), LAYOUT);
  expect(seen(table)).toEqual(expected(0, [0, 0, 0, 0, 0]));

  // Back in the middle of the game, on the same table.
  socket.onclose();
  vi.advanceTimersToNextTimer();
  enter();
  say(start(moves.slice(0, 21)));
  show();
  expect(seen(table)).toEqual(engineAfter(20));

  say(start(moves.slice(0, 1), { game: 8 }));
  show();
  expect(seen(table)).toEqual(engineAfter(0));
});

test('the card on top is the last one played, whatever its number', () => {
  const table = setUp(getVariantByRecipe('r-y-g-b-p.rev'));
  const shown = { 3: { suitIndex: 4, rank: 5 }, 9: { suitIndex: 4, rank: 4 }, 1: { suitIndex: 0, rank: 1 } } as const;
  table.pieces.show(made([[1], [], [], [], [3, 9]], 30, shown), LAYOUT);
  expect(seen(table)).toEqual(expected(30, [1, 0, 0, 0, 2], [1, undefined, undefined, undefined, 4]));

  // The last ones are still on their way there.
  table.pieces.show(made([[1], [], [], [], [3, 9]], 30, shown), LAYOUT, new Set([1, 9]));
  expect(seen(table)).toEqual(expected(30, [0, 0, 0, 0, 1], [undefined, undefined, undefined, undefined, 5]));
});

test('only stacks that do not count up from 1 have a sign, which is drawn again when it changes', () => {
  const table = setUp(getVariantByRecipe('r-y-g-b-p.rev'));
  const signs = table.pieces.group.children.filter((part) => part instanceof Group);
  expect(signs).toHaveLength(1);
  const [board, symbol] = signs[0]!.children as Mesh[];
  const { map } = board!.material as MeshBasicNodeMaterial;
  const shown = { 3: { suitIndex: 4, rank: 5 } } as const;
  const drawings = [[[], [], [], [], []], [[], [], [], [], [3]], [[], [], [], [], [3]]].map((stacks) => {
    table.pieces.show(made(stacks, 30, shown), LAYOUT);
    // The sign belongs to the last stack.
    expect(signs[0]!.position.x).toBeCloseTo(new Vector3().setFromMatrixPosition(onStack(LAYOUT, table.variant, 4, 1)).x, 1);
    return [map!.version, symbol!.visible];
  });
  const [first] = drawings[0]! as [number, boolean];
  expect(drawings).toEqual([[first, true], [first + 1, false], [first + 1, false]]);

  // It waits for a card in the air, and is drawn anew for a phone, and at the size of its stack.
  const next = made([[], [], [], [], [3, 9]], 30, { ...shown, 9: { suitIndex: 4, rank: 4 } } as const);
  table.pieces.show(next, LAYOUT, new Set([9]));
  expect(map!.version).toBe(first + 1);
  table.pieces.show(next, LAYOUT);
  expect(map!.version).toBe(first + 2);
  expect(said).toEqual(['5', '4', '3', '2', '1']);
  const narrow = layoutFor(0.46, 5);
  table.pieces.show(next, narrow);
  expect(map!.version).toBe(first + 3);
  expect(said).toEqual(['3']);
  expect(signs[0]!.scale.x).toBeCloseTo(narrow.card);
  expect(board!.position.z).toBe(narrow.signs.z);
  // A card that wasn't named leaves nothing to say.
  table.pieces.show(made([[], [], [], [], [3, 9]], 30, shown), narrow);
  expect(signs[0]!.visible).toBe(false);
});

test('a new number reaches the graphics card, and all moves with the layout', () => {
  const table = setUp(getVariantByRecipe('r-y-g-b-p'));
  const number = table.pieces.group.children.find((part) => part instanceof Sprite)!;
  const stacks = [[], [], [], [], []];
  table.pieces.show(made(stacks, 20), LAYOUT);
  const { version } = number.material.map!;
  for (const layout of [LAYOUT, layoutFor(0.46, 3)]) {
    table.pieces.show(made(stacks, 19), layout);
    expect(seen(table, layout)).toEqual(expected(19, [0, 0, 0, 0, 0]));
    const { x, z } = number.position;
    expect({ x, z }).toEqual(layout.pile);
  }
  expect(number.material.map!.version).toBeGreaterThan(version);
});

test('says only what the server said', () => {
  // A card that wasn't named shows its back.
  const table = setUp(getVariantByRecipe('r-y-g-b-p'));
  table.pieces.show(made([[4], [], [], [], []], 20), LAYOUT);
  expect(seen(table).stacks[0]).toEqual({ cards: 1, face: undefined, outline: 0 });

  // Here even an empty stack would be wrong, as cards were played. There is only the hole, and how many went in and arrived.
  const { group, show } = setUp(getVariantByRecipe('r-y-g-b-p-t_hole')).pieces;
  const now = made([[], [], [], [], []], 20);
  Object.assign(now.state, { hole: [3, 8, 9] });
  show(now, LAYOUT, new Set([9]));
  expect(written).toBe('2');
  const holes = group.children.filter((part) => part instanceof Mesh && !(part instanceof InstancedMesh));
  expect(holes.map(({ position: { x, z } }) => [x, z])).toEqual([[0, LAYOUT.stacks]]);
  expect(group.children.filter((part) => part instanceof InstancedMesh).map(({ count }) => count)).toEqual([20, 0, 1]);
});

test('every variant fits where five stacks do, and cards lie on each other', () => {
  const size = new Vector3();
  const [at, above] = [new Vector3(), new Vector3()];
  for (const variant of curated.flatMap(({ recipes }) => recipes).map(getVariantByRecipe)) {
    let edge = -Infinity;
    for (const suit of variant.suits.keys()) {
      const place = onStack({ ...LAYOUT, card: 1 }, variant, suit, 1);
      const [half, middle] = [(CARD.width * size.setFromMatrixScale(place).x) / 2, at.setFromMatrixPosition(place).x];
      expect(middle - half, 'clear of the last stack').toBeGreaterThan(edge);
      edge = middle + half;
      expect(Math.abs(middle) + half).toBeLessThan((4 * 1.09 + CARD.width * 1.25) / 2 + 0.013);
    }
  }
  const variant = getVariantByRecipe('r-y-g-b-p');
  for (const place of [(i: number) => onStack(LAYOUT, variant, 2, i), (i: number) => onPile(LAYOUT, i)]) {
    at.setFromMatrixPosition(place(1));
    size.setFromMatrixScale(place(1));
    expect(at.y - (size.z * CARD.thickness) / 2).toBeCloseTo(TABLE_TOP, 4);
    above.setFromMatrixPosition(place(2));
    expect(above.y - at.y).toBeCloseTo(size.z * CARD.thickness, 4);
    // The front looks up.
    expect(new Vector3(0, 0, 1).transformDirection(place(1)).y).toBeCloseTo(1);
  }
});

// Three meshes, three shapes, four materials and a picture, and for each stack a shape, a material and a picture. A sign adds two shapes, two materials and two pictures, and the hole a shape, two materials and a picture.
test.each([['r-y-g-b-p', 26], ['r-y-g-b-p.rev', 32], ['r-y-g-b-p-t_hole', 15]])('dispose frees all but the cards, which the hands share: %s', (recipe, count) => {
  const { cards, pieces } = setUp(getVariantByRecipe(recipe));
  const card = cards.make();
  const parts = new Set<object>();
  pieces.group.traverse((object) => {
    const { geometry, material } = object as Mesh | Sprite;
    if (object instanceof InstancedMesh) parts.add(object);
    if (object instanceof Mesh) parts.add(geometry);
    for (const each of [material].flat() as (Material & { map?: object })[]) {
      if (!each) continue;
      parts.add(each);
      if (each.map) parts.add(each.map);
    }
  });
  const freed = new Set<object>();
  for (const part of parts) (part as BufferGeometry).addEventListener('dispose', () => freed.add(part));
  pieces.dispose();
  expect(parts.size).toBe(count);
  expect([...parts].filter((part) => !freed.has(part))).toEqual([card.geometry, card.material]);
});
