import { variantRulesSchema } from '@hanabi-live/game';
import { Box3, Group, type InstancedMesh, type Material, type Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { connect, type Game } from '../connection';
// A rainbow game of 3, as the player in seat 1 saw it. See connection.test.ts.
import recorded from '../connection.game.json';
import { type Cards, makeCards } from './cards';
import { makeHands } from './hands';
import type { GameScene } from './scene';
import type { Frame } from './setting';
import { makeTableView } from './table-view';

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

function makeScene() {
  const [camera, cards] = [new PerspectiveCamera(), new Group()];
  const steps: ((frame: Frame) => void)[] = [];
  const setting = { darkWood: new MeshStandardNodeMaterial(), arrange() {} };
  const view = { camera, cards, setting, onFrame: (step: (frame: Frame) => void) => steps.push(step) } as unknown as GameScene;
  const table = makeTableView(view);
  const hands = makeHands(view, table);
  table.show(3);
  let set: Cards | undefined;
  return {
    camera, cards, table, hands,
    show: (game: Game) => hands.show({ game, cards: (set ??= makeCards(game.variant)) }),
    frame(width: number, height: number) {
      camera.aspect = width / height;
      for (const step of steps) step({ viewport: { width, height, pixelRatio: 1 }, seconds: 0 } as Frame);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      cards.updateMatrixWorld();
    },
  };
}
let { camera, cards, table, hands, show, frame } = {} as ReturnType<typeof makeScene>;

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

  ({ camera, cards, table, hands, show, frame } = makeScene());
});

/** Where a card is in the picture, in pixels. */
function seenAt(order: number, width: number, height: number): Vector3 {
  const { x, y, z } = hands.find(order)!.getWorldPosition(new Vector3()).project(camera);
  return new Vector3(((x + 1) / 2) * width, ((1 - y) / 2) * height, z);
}

test.each([[1280, 800], [393, 852], [852, 393]])('at %i by %i, your newest card is the rightmost and a teammate’s is the leftmost', (width, height) => {
  const game = store();
  say(started(20));
  show(game());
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

/** All that a scene's cards show. Materials and shapes are numbered as they first appear in it. */
function everythingIn(group: Group, numbers: Map<unknown, number>) {
  const numberOf = (part: unknown): number => {
    if (!numbers.has(part)) numbers.set(part, numbers.size);
    return numbers.get(part)!;
  };
  return group.children.map((child) => {
    child.updateMatrix();
    const { material, geometry, count, instanceMatrix, instanceColor } = child as InstancedMesh;
    const { name, userData, visible, renderOrder, castShadow, receiveShadow, layers, matrix, children } = child;
    return {
      name, userData, visible, renderOrder, castShadow, receiveShadow, layers: layers.mask, children: children.length,
      matrix: matrix.elements,
      looks: [material, geometry].flat().map(numberOf),
      patches: instanceMatrix && [count, instanceMatrix.array.slice(0, count * 16), instanceColor?.array.slice(0, count * 3)],
    };
  });
}

test.each([
  ['watching', () => 7],
  ['loading the page again after each move', (move: number) => move],
])('nothing in the scene depends on what your own cards are, while %s', (_, numberAt) => {
  const game = store();
  const scenes = [makeScene(), makeScene(), makeScene()].map((scene) => ({ ...scene, numbers: new Map<unknown, number>() }));
  let known = 0;
  for (let move = 0; move < recorded.moves.length; move++) {
    if (move && numberAt(move) === numberAt(0)) say({ type: 'gameEvents', events: recorded.moves[move]!.events });
    else say(started(move, numberAt(move)));
    const real = game();
    const { state, shown } = real;
    const yours = state.hands[YOU]!;
    known += yours.filter((order) => state.deck[order]?.suitIndex != null && state.deck[order].rank != null).length;
    const versions: Game[] = [
      real,
      { ...real, state: { ...state, deck: [] } },
      { ...real, shown: { ...shown, ...Object.fromEntries(yours.map((order, i) => [order, { suitIndex: i, rank: 1 }])) } } as Game,
    ];
    const [seen, ...others] = scenes.map((scene, i) => {
      scene.show(versions[i]!);
      scene.frame(1280, 800);
      return everythingIn(scene.cards, scene.numbers);
    });
    for (const other of others) expect(other).toEqual(seen);

    // And yours are all alike, and look away.
    const [{ hands, table }] = scenes as [(typeof scenes)[0]];
    const backs = new Set(yours.map((order) => hands.find(order)!.material));
    expect(backs.size).toBe(1);
    expect(table.layout.hands).toHaveLength(3);
    state.hands.forEach((hand, player) => {
      for (const order of hand) {
        const card = hands.find(order)!;
        expect(backs.has(card.material)).toBe(player === YOU);
        const towardsYou = card.getWorldDirection(new Vector3()).z;
        if (player === YOU) expect(towardsYou).toBeLessThan(-0.9);
        else expect(towardsYou).toBeGreaterThan(0.5);
      }
    });
  }
  // Otherwise this game shows nothing about a card that only the rules know.
  expect(known).toBeGreaterThan(0);
});

test('a card that stays in a hand is the same object, and one that leaves is gone', () => {
  const game = store();
  say(started(0));
  show(game());
  const [played, kept] = [hands.find(0), hands.find(1)];
  const freed = vi.spyOn(played!, 'dispatchEvent');
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  expect(played!.parent).toBe(cards);
  const move = recorded.moves.findIndex(({ state }) => !state.hands[0]!.includes(0));
  for (let i = 1; i <= move; i++) say({ type: 'gameEvents', events: recorded.moves[i]!.events });
  show(game());
  expect(hands.find(0)).toBeUndefined();
  expect(played!.parent).toBeNull();
  // Later, or a restart would take the shaders with the last card, and build them again.
  expect(freed).not.toHaveBeenCalledWith({ type: 'dispose' });
  vi.advanceTimersByTime(2000);
  expect(freed).toHaveBeenCalledWith(expect.objectContaining({ type: 'dispose' }));
  expect(hands.find(1)).toBe(kept);
  const held = game().state.hands.flat().map((order) => hands.find(order)!);
  expect(held.every((card) => card.parent === cards)).toBe(true);
});

test('finds the card under the pointer', () => {
  const game = store();
  say(started(0));
  show(game());
  for (const [width, height] of [[1280, 800], [393, 852]] as const) {
    frame(width, height);
    for (const order of game().state.hands.flat()) {
      const { x, y } = seenAt(order, width, height);
      expect(hands.at(x, y)).toBe(order);
    }
    expect(hands.at(5, 5)).toBeUndefined();
  }
});

test('the scene has the same cards in the same order, whether you watched or came back', () => {
  const game = store();
  say(started(0));
  show(game());
  for (let move = 1; move < 30; move++) {
    say({ type: 'gameEvents', events: recorded.moves[move]!.events });
    show(game());
  }
  const orders = () => {
    const inHand = game().state.hands.flat();
    return cards.children.flatMap((child) => inHand.find((order) => hands.find(order) === child) ?? []);
  };
  const watched = orders();
  expect(watched).toEqual(game().state.hands.flat().sort((a, b) => a - b));
  say(started(29));
  show(game());
  expect(orders()).toEqual(watched);
});

/** Its front first. */
const picturesOf = (card: Mesh): Material[] => [card.material].flat();

test('another game replaces every card, even with the same number, and leaves their pictures alone', () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const game = store();
  say(started(3));
  show(game());
  const order = game().state.hands[0]![0]!;
  const before = hands.find(order)!;
  const freed: unknown[] = [];
  const watch = (part: Material | Mesh['geometry']) => part.addEventListener('dispose', () => freed.push(part));
  for (const part of [before.geometry, ...picturesOf(before)]) watch(part);

  // Another room's game can have the same number, and the same card there is another.
  const { state, shown } = game();
  const face = { suitIndex: (shown[order]!.suitIndex + 1) % 5, rank: shown[order]!.rank };
  const other = { ...game(), metadata: { ...game().metadata }, state, shown: { ...shown, [order]: face } } as Game;
  const gone: unknown[] = [];
  for (const thing of cards.children.slice(2)) thing.addEventListener('dispose' as never, () => gone.push(thing));
  const old = cards.children.slice(2);
  show(other);
  vi.advanceTimersByTime(2000);
  expect(new Set(gone)).toEqual(new Set(old)); // Three.js would keep them for as long as their materials.
  expect(hands.find(order)).not.toBe(before);
  expect(picturesOf(hands.find(order)!)[0]).not.toBe(picturesOf(before)[0]);
  expect(before.parent).toBeNull();
  say(started(3));
  show(game());
  expect(picturesOf(hands.find(order)!)[0]).toBe(picturesOf(before)[0]);
  expect(freed).toEqual([]);

  hands.show();
  expect(freed).toEqual([]); // The stacks still use them.
  expect(cards.children).toHaveLength(2); // The lights and shadows, which every game uses.
  frame(1280, 800);
});

test('a rail as long as a full hand stands under each, and none is left over from the last game', () => {
  const game = store();
  for (const number of [1, 2]) {
    say(started(0, number));
    show(game());
    frame(1280, 800);
    const rails = (cards.children as Mesh[]).filter((child) => child.receiveShadow && !game().state.hands.flat().some((order) => hands.find(order) === child));
    expect(rails).toHaveLength(3);
    rails.forEach(({ position, geometry }, i) => {
      const { x, z } = table.layout.hands[i]!;
      expect([position.x, position.z]).toEqual([x, z]);
      const { min, max } = new Box3().setFromBufferAttribute(geometry.attributes.position as never);
      expect(max.x - min.x).toBeCloseTo(5 * 0.9 + 0.06, 1);
    });
  }
});

test('waits for a table with as many players', () => {
  const game = store();
  say(started(0));
  table.show(2);
  show(game());
  frame(1280, 800);
  table.show(3);
  frame(1280, 800);
  const { x, z } = table.layout.hands[0]!;
  const { position } = hands.find(game().state.hands[YOU]![2]!)!;
  expect(Math.hypot(position.x - x, position.z - z)).toBeLessThan(0.05);
});
