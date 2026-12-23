import { variantRulesSchema } from '@hanabi-live/game';
import { Group, type Material, type Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import { connect } from '../connection';
// A rainbow game of 3, as the player in seat 1 saw it. See connection.test.ts.
import recorded from '../connection.game.json';
import { type Hands, makeHands } from './hands';
import type { GameScene } from './scene';
import type { Frame } from './setting';
import { makeTableView, type TableView } from './table-view';

const YOU = 1;
let say: (message: object) => void;

/** The real store, playing the recorded game up to a move. */
function store() {
  const { view } = connect('wss://hanabi.test/socket');
  say({ type: 'hello', version: 1 });
  say({ type: 'joined', code: 'H7KM2X', token: '0123456789abcdef0123456789abcdef' });
  return () => view().game!;
}
const started = (move: number, game = 7) => ({
  type: 'gameStarted',
  game,
  variant: variantRulesSchema.parse(recorded.rules),
  players: ['Ana', 'Ben', 'Cleo'],
  seat: YOU,
  events: recorded.moves.slice(0, move + 1).flatMap(({ events }) => events as object[]),
});

let camera: PerspectiveCamera;
let cards: Group;
let table: TableView;
let hands: Hands;
let frame: (width: number, height: number) => void;

beforeEach(() => {
  class Socket {
    static readonly OPEN = 1;
    onmessage?: (event: { data: string }) => void;
    constructor() {
      say = (message) => this.onmessage!({ data: JSON.stringify(message) });
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('document', { hidden: false });
  // Cards wait for this to draw their pictures, which needs a real page.
  vi.stubGlobal('requestAnimationFrame', () => 0);

  camera = new PerspectiveCamera();
  cards = new Group();
  const steps: ((frame: Frame) => void)[] = [];
  const setting = { darkWood: new MeshStandardNodeMaterial(), arrange() {} };
  const view = { camera, cards, setting, onFrame: (step: (frame: Frame) => void) => steps.push(step) } as unknown as GameScene;
  table = makeTableView(view);
  hands = makeHands(view, table);
  frame = (width, height) => {
    camera.aspect = width / height;
    for (const step of steps) step({ viewport: { width, height, pixelRatio: 1 }, seconds: 0 } as Frame);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    cards.updateMatrixWorld();
  };
  table.show(3);
});

/** Where a card is in the picture, in pixels. */
function seenAt(order: number, width: number, height: number): Vector3 {
  const { x, y, z } = hands.find(order)!.getWorldPosition(new Vector3()).project(camera);
  return new Vector3(((x + 1) / 2) * width, ((1 - y) / 2) * height, z);
}

test.each([[1280, 800], [393, 852], [852, 393]])('at %i by %i, your newest card is the rightmost and a teammate’s is the leftmost', (width, height) => {
  const game = store();
  say(started(20));
  hands.show(game());
  frame(width, height);
  game().state.hands.forEach((hand, player) => {
    // Hands run from oldest to newest.
    const across = hand.map((order) => seenAt(order, width, height).x);
    expect(across).toEqual(across.toSorted((a, b) => (player === YOU ? a - b : b - a)));
    expect(new Set(across).size).toBe(5);
    // Clockwise, so whoever plays after you is on your left.
    const place = table.layout.hands[{ 1: 0, 2: 1, 0: 2 }[player]!]!;
    const middle = hands.find(hand[2]!)!.position;
    expect(Math.hypot(middle.x - place.x, middle.z - place.z)).toBeLessThan(0.05);
  });
});

test('teammates’ cards look at you, and yours look away and have no face, even when the clues tell which they are', () => {
  const game = store();
  let known = 0;
  for (let move = 0; move < recorded.moves.length; move++) {
    // Another game each time, so that every card is made anew, as after loading the page again.
    say(started(move, move));
    hands.show(game());
    frame(1280, 800);
    const { state, shown } = game();
    const back = hands.find(state.hands[YOU]![0]!)!.material;
    expect(back).not.toBeInstanceOf(Array);
    state.hands.forEach((hand, player) => {
      for (const order of hand) {
        const card = hands.find(order)!;
        const towardsYou = card.getWorldDirection(new Vector3()).dot(new Vector3(0, 0, 1));
        if (player === YOU) {
          expect(card.material).toBe(back);
          expect(towardsYou).toBeLessThan(-0.9);
          if (state.deck[order]?.suitIndex != null && state.deck[order].rank != null) known++;
        } else {
          expect((card.material as Material[])[1]).toBe(back);
          expect(shown[order]).toBeDefined();
          expect(towardsYou).toBeGreaterThan(0.5);
        }
      }
    });
  }
  // Otherwise this game shows nothing about a card that only the rules know.
  expect(known).toBeGreaterThan(0);
});

test('a card that stays in a hand is the same object, and one that leaves is gone', () => {
  const game = store();
  say(started(0));
  hands.show(game());
  const [played, kept] = [hands.find(0), hands.find(1)];
  expect(played!.parent).toBe(cards);
  const move = recorded.moves.findIndex(({ state }) => !state.hands[0]!.includes(0));
  for (let i = 1; i <= move; i++) say({ type: 'gameEvents', events: recorded.moves[i]!.events });
  hands.show(game());
  expect(hands.find(0)).toBeUndefined();
  expect(played!.parent).toBeNull();
  expect(hands.find(1)).toBe(kept);
  const held = game().state.hands.flat().map((order) => hands.find(order)!);
  expect(held.every((card) => card.parent === cards)).toBe(true);
});

test('finds the card under the pointer', () => {
  const game = store();
  say(started(0));
  hands.show(game());
  for (const [width, height] of [[1280, 800], [393, 852]] as const) {
    frame(width, height);
    for (const order of game().state.hands.flat()) {
      const { x, y } = seenAt(order, width, height);
      expect(hands.at(x, y)).toBe(order);
    }
    expect(hands.at(5, 5)).toBeUndefined();
  }
});

test('a new game frees the cards of the old one, but coming back to a game keeps them', () => {
  const game = store();
  say(started(3));
  hands.show(game());
  const things = cards.children.length;
  const card = hands.find(game().state.hands[YOU]![0]!)!;
  const freed = vi.fn();
  for (const part of [card.geometry, card.material as Material, ...cards.children.map((child) => (child as Mesh).geometry)]) part.addEventListener('dispose', freed);
  say(started(3));
  hands.show(game());
  expect(freed).not.toHaveBeenCalled();
  expect(hands.find(game().state.hands[YOU]![0]!)).toBe(card);

  say(started(3, 8));
  hands.show(game());
  // The cards' shape and back, and three rails.
  expect(new Set(freed.mock.contexts).size).toBe(5);
  expect(cards.children).toHaveLength(things);
  expect(cards.children).not.toContain(card);
  hands.show();
  expect(cards.children).toHaveLength(2); // The lights and shadows, which every game uses.
  frame(1280, 800);
});
