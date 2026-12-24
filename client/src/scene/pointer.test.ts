import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { Group, type Mesh, MeshStandardNodeMaterial, PerspectiveCamera, type Sprite, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import { connect } from '../connection';
// Rainbow for 3, and a game of 5, both as the player in seat 1 saw them.
import recorded from '../connection.game.json';
import games from '../ending.games.json';
import { makeCards } from './cards';
import { makeHands } from './hands';
import { makePointer } from './pointer';
import type { GameScene } from './scene';
import type { Frame } from './setting';
import { makeTablePieces } from './table-pieces';
import { makeTableView } from './table-view';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));
let say: (message: object) => void;

/** What is attached to a card. */
function markOn(card: Mesh) {
  const [group, ...more] = card.children;
  expect(more).toEqual([]);
  const [outline, arrow] = (group?.children ?? []) as [Mesh, Sprite];
  return group && { outline, arrow };
}

/** A table on which part of a game was played, with a pointer. */
function setUp(rules: object, players: number, events: unknown[], [width, height]: readonly [number, number]) {
  const { view } = connect('wss://hanabi.test/socket');
  say({ type: 'hello', version: 1 });
  say({ type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
  say({ type: 'gameStarted', game: 7, variant: variantRulesSchema.parse(rules), players: ['Ana', 'Ben', 'Cleo', 'Dee', 'Eli'].slice(0, players), seat: 1, events: z.array(gameEventSchema).parse(events) });
  const [camera, cards] = [new PerspectiveCamera(), new Group()];
  const steps: ((frame: Frame) => void)[] = [];
  const scene = { camera, cards, setting: { darkWood: new MeshStandardNodeMaterial(), arrange() {} }, onFrame: (step: (frame: Frame) => void) => steps.push(step) } as unknown as GameScene;
  const table = makeTableView(scene);
  const hands = makeHands(scene, table);
  table.show(players);
  const { variant } = view().game!;
  const faces = makeCards(variant);
  const pieces = makeTablePieces(variant, faces);
  cards.add(pieces.group);
  const find = (order: number) => hands.find(order) ?? pieces.find(order);
  const pointer = makePointer(scene, find);
  camera.aspect = width / height;
  const frame = () => {
    hands.show({ game: view().game!, cards: faces });
    pieces.show(view().game!, table.layout);
    for (const step of steps) step({ viewport: { width, height, pixelRatio: 1 }, seconds: 0, still: true } as Frame);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    cards.updateMatrixWorld();
  };
  frame(); // Lays the table.
  frame();
  const { state } = view().game!;
  const tops = state.playStacks.flatMap((stack) => stack.at(-1) ?? []);
  /** Where a card is on the page, or a point that far from its middle. */
  const middle = (order: number, up = 0, across = 0) => {
    const { x, y } = find(order)!.localToWorld(new Vector3(across, up, 0)).project(camera);
    return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
  };
  const seen = [...state.hands.flat(), ...tops];
  const marked = () => seen.filter((order) => markOn(find(order)!));
  return { state, view, pointer, find, frame, middle, seen, tops, marked };
}
const five = games.deck;
const table5 = (size: readonly [number, number]) => setUp(five.rules, five.players, five.before.slice(0, 110), size);

beforeEach(() => {
  vi.stubGlobal('WebSocket', class {
    static readonly OPEN = 1;
    onmessage?: (event: { data: string }) => void;
    constructor() {
      say = (message) => this.onmessage!({ data: JSON.stringify(message) });
    }
  });
  const context = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
  vi.stubGlobal('Path2D', class {});
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, createElement: () => ({ getContext: () => context }) });
  vi.stubGlobal('requestAnimationFrame', () => 0);
});

test.each([[1280, 800], [390, 844], [844, 390]] as const)('at %i by %i with five players, a point on a card is that card', (...size) => {
  const { pointer, seen, middle } = table5(size);
  expect(seen).toHaveLength(25);
  for (const order of seen) {
    const { x, y } = middle(order);
    expect(pointer.at(seen, x, y)).toBe(order);
    // Near its corners too, where another card's middle can be closer. A card in front can hide them.
    for (const [up, across] of [[0, 0], [0.5, 0.35], [0.5, -0.35], [-0.5, 0.35], [-0.5, -0.35]]) {
      const corner = middle(order, up, across);
      const exact = pointer.at(seen, corner.x, corner.y);
      expect(exact).toBeDefined();
      expect(pointer.at(seen, corner.x, corner.y, 24)).toBe(exact);
    }
  }
});

test('a tap beside a small card picks the nearest one, but not from far away', () => {
  const { pointer, seen, middle, state } = table5([390, 844]);
  for (const order of state.hands[1]!) {
    // Below your cards there is only the table.
    const { x, y } = middle(order, -1.2);
    expect(pointer.at(seen, x + 3, y)).toBeUndefined();
    expect(pointer.at(seen, x + 3, y, 24)).toBe(order);
    expect(pointer.at(seen, x, y + 40, 24)).toBeUndefined();
  }
  expect(pointer.at(seen, 5, 5, 24)).toBeUndefined();
});

test('marks exactly the given cards, from below if that hides less', () => {
  const { pointer, marked, find, frame, state, tops } = table5([1280, 800]);
  const chosen = [state.hands[1]![0]!, state.hands[2]![0]!, tops[0]!];
  pointer.look(chosen);
  frame();
  expect(marked()).toEqual(chosen);
  const heights = chosen.map((order) => Math.sign(markOn(find(order)!)!.arrow.position.y));
  expect(heights).toEqual([-1, 1, -1]);
  const arrows = chosen.map((order) => markOn(find(order)!)!.arrow.material);
  expect(new Set(arrows).size).toBe(3);

  pointer.look([chosen[0]!], 'picked');
  frame();
  expect(marked()).toEqual([chosen[0]]);
  expect(arrows).not.toContain(markOn(find(chosen[0]!)!)!.arrow.material);
  pointer.look([]);
  frame();
  expect(marked()).toEqual([]);
});

test('what the player looks up goes before a clue that is being given, which then comes back', () => {
  const { pointer, frame, marked, state } = table5([1280, 800]);
  const [card, ...clue] = state.hands[2]!;
  const steps = [() => pointer.point(clue), () => pointer.look([card!], 'picked'), () => pointer.point(clue.slice(1)), () => pointer.look([]), () => pointer.point([])];
  expect(steps.map((step) => (step(), frame(), marked()))).toEqual([clue, [card], [card], clue.slice(1), []]);
});

test('a mark follows its card from a hand to a stack, also under later cards, and leaves with a discard', () => {
  const { pointer, find, frame, view } = setUp(recorded.rules, 3, recorded.moves[0]!.events, [1280, 800]);
  pointer.point([0]);
  frame();
  const inHand = find(0)!;
  expect(markOn(inHand)).toBeDefined();
  for (const { events } of recorded.moves.slice(1, 7)) say({ type: 'gameEvents', events });
  frame();
  const { playStacks } = view().game!.state;
  expect(playStacks[0]).toHaveLength(2);
  expect(playStacks[0]![0]).toBe(0);
  expect(inHand.children).toEqual([]);
  expect(find(0)).toBe(find(playStacks[0]![1]!));
  expect(markOn(find(0)!)).toBeDefined();

  for (const { events } of recorded.moves.slice(7)) say({ type: 'gameEvents', events });
  frame();
  const gone = view().game!.state.discardStacks.flat()[0]!;
  pointer.point([gone]);
  frame();
  expect(find(gone)).toBeUndefined();
  expect(markOn(find(0)!)).toBeUndefined();
});

test('covers only a picked card, but every card while it shows those of a clue', () => {
  const { pointer, state } = table5([1280, 800]);
  const [card, other] = state.hands[2]!;
  const covered = () => [card!, other!].map((order) => pointer.covers(order));
  expect(covered()).toEqual([false, false]);
  pointer.look([card!], 'picked');
  expect(covered()).toEqual([true, false]);
  pointer.look([card!]);
  expect(covered()).toEqual([true, true]);
  pointer.look([]);
  pointer.point([card!]);
  expect(covered()).toEqual([true, true]);
});
