import { getVariantByRecipe, variantRulesSchema } from '@hanabi-live/game';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { Box3, Group, type InstancedMesh, type Material, Matrix4, type Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { knownOf } from '../clue-marks';
import { connect, type Game } from '../connection';
// A rainbow game of 3, as the player in seat 1 saw it. See connection.test.ts.
import recorded from '../connection.game.json';
import { CARD, type Cards, makeCards } from './cards';
import { FLIGHT } from './flights';
import { cardPlace, DEAL, makeHands, type Seen, seatFrom, WAIT } from './hands';
import type { GameScene } from './scene';
import { type Frame, TABLE_TOP } from './setting';
import { onStack } from './table-pieces';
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

function makeScene(landed?: (order: number, seen: Seen) => void) {
  const [camera, cards] = [new PerspectiveCamera(), new Group()];
  const steps: ((frame: Frame) => void)[] = [];
  const setting = { darkWood: new MeshStandardNodeMaterial(), arrange() {} };
  const view = { camera, cards, setting, onFrame: (step: (frame: Frame) => void) => steps.push(step) } as unknown as GameScene;
  const table = makeTableView(view);
  const hands = makeHands(view, table, landed);
  table.show(3);
  let set: Cards | undefined;
  return {
    camera, cards, table, hands,
    show: (game: Game) => hands.show({ game, cards: (set ??= makeCards(game.variant)) }),
    frame(width: number, height: number, still = false) {
      camera.aspect = width / height;
      for (const step of steps) step({ viewport: { width, height, pixelRatio: 1 }, seconds: 0, still } as Frame);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      cards.updateMatrixWorld();
    },
  };
}
let { camera, cards, table, hands, show, frame } = {} as ReturnType<typeof makeScene>;

afterEach(() => void vi.useRealTimers());
beforeEach(() => {
  vi.useFakeTimers();
  class Socket {
    static readonly OPEN = 1;
    onmessage?: (event: { data: string }) => void;
    constructor() {
      say = (message) => this.onmessage!({ data: JSON.stringify(message) });
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('document', { hidden: false, addEventListener() {} });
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
    // On a computer it leans back a little.
    const back = (table.layout.card * CARD.height * Math.sin(table.layout.lean)) / 2;
    expect(Math.hypot(middle.x + Math.sin(place.turn) * back - place.x, middle.z + Math.cos(place.turn) * back - place.z)).toBeLessThan(0.05);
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
      // What the rules worked out a card to be must not show. What it can still be may, on its back.
      { ...real, state: { ...state, deck: state.deck.map((card) => ({ ...card, suitIndex: undefined, rank: undefined })) } } as Game,
      { ...real, shown: { ...shown, ...Object.fromEntries(yours.map((order, i) => [order, { suitIndex: i, rank: 1 }])) } } as Game,
    ];
    scenes.forEach((scene, i) => scene.show(versions[i]!));
    // On the pile, in mid-air, and in place.
    for (const wait of [0, 200, 200, 200, FLIGHT]) {
      vi.advanceTimersByTime(wait);
      const [seen, ...others] = scenes.map((scene) => {
        scene.frame(1280, 800);
        return everythingIn(scene.cards, scene.numbers);
      });
      for (const other of others) expect(other).toEqual(seen);
    }

    // And yours are alike if you know the same about them, and look away.
    const [{ hands, table }] = scenes as [(typeof scenes)[0]];
    const backs = new Set(yours.map((order) => hands.find(order)!.material));
    expect(backs.size).toBe(new Set(yours.map((order) => JSON.stringify(knownOf(state.deck[order]!)))).size);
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

test('marks what you know about your own cards, and the same after coming back', () => {
  const game = store();
  const marksAt = (scene: ReturnType<typeof makeScene>, set: Cards) => {
    const mark = vi.spyOn(set, 'mark');
    scene.hands.show({ game: game(), cards: set });
    return new Map(game().state.hands.flat().map((order) => {
      return [order, mark.mock.calls.findLast(([card]) => card === scene.hands.find(order))?.[1]];
    }));
  };
  say(started(0));
  const [scene, set] = [makeScene(), makeCards(game().variant)];
  const watched = recorded.moves.slice(1, 40).map(({ events }) => {
    say({ type: 'gameEvents', events });
    return marksAt(scene, set);
  });
  let touched = 0;
  watched.forEach((marks, i) => {
    say(started(i + 1));
    expect(marksAt(makeScene(), makeCards(game().variant))).toEqual(marks);
    const { hands: all, clues } = game().state;
    for (const [order, known] of marks) {
      // Teammates' cards show their fronts.
      expect(!!known).toBe(all[YOU]!.some((each) => each === order));
      if (known && clues.some(({ list }) => list.some((each) => each === order))) touched++;
    }
  });
  expect(touched).toBeGreaterThan(0);
});

test('shows a teammate’s whole hand as they know it, for as long as it has the card that you hold down', () => {
  const game = store();
  const set = makeCards(getVariantByRecipe('r-y-g-b-ra'));
  const [mark, warn] = [vi.spyOn(set, 'mark'), vi.spyOn(set, 'warn')];
  say(started(20));
  const update = () => hands.show({ game: game(), cards: set });
  update();
  const known = (player: number) => game().state.hands[player]!.map((order) => {
    const { possibleCardsFromClues, possibleCardsForEmpathy } = game().state.deck[order]!;
    return [hands.find(order), knownOf({ possibleCardsFromClues, possibleCards: possibleCardsForEmpathy })];
  });
  const changes = (change: () => void) => {
    for (const spy of [mark, warn]) spy.mockClear();
    change();
    const yours = game().state.hands[YOU]!.map((order) => hands.find(order));
    return { marked: mark.mock.calls.filter(([card]) => !yours.includes(card)), fronts: warn.mock.calls.length };
  };

  const [ana, , cleo] = game().state.hands;
  // What you know about their cards, which is what they are, must not show.
  expect(known(0).every(([, about]) => (about as ReturnType<typeof knownOf>)!.suits.left.length === 1)).toBe(false);
  expect(changes(() => hands.empathize(ana![1]))).toEqual({ marked: known(0), fronts: cleo!.length });
  expect(changes(() => hands.empathize(ana![2])).marked).toEqual(known(0));
  expect(changes(() => hands.empathize(cleo![0])).marked).toEqual(known(2));
  expect(changes(() => hands.empathize(game().state.hands[YOU]![0])).marked).toEqual([]);
  expect(changes(() => hands.empathize())).toEqual({ marked: [], fronts: ana!.length + cleo!.length });

  // It keeps up with the game, until the card leaves.
  const later = recorded.moves.slice(21);
  const gone = (order: number) => later.findIndex(({ events }) => (events as { type: string; order?: number }[]).some((event) => event.type !== 'draw' && event.order === order));
  const pointed = ana!.toSorted((a, b) => gone(b) - gone(a))[0]!;
  hands.empathize(pointed);
  let [stayed, left] = [0, 0];
  for (const { events } of later) {
    say({ type: 'gameEvents', events });
    const { marked } = changes(update);
    const there = game().state.hands[0]!.includes(pointed);
    expect(marked).toEqual(there ? known(0) : []);
    if (there) stayed++;
    else left++;
  }
  expect(Math.min(stayed, left)).toBeGreaterThan(0);
});

test.each([false, true])('the cards that a clue has touched glow until they leave their hand, from behind as you see them, watching: %s', (watching) => {
  const game = store();
  const glow = cards.children[2] as InstancedMesh;
  let [clued, yours] = [0, 0];
  for (let move = 0; move < recorded.moves.length; move++) {
    if (move) say({ type: 'gameEvents', events: recorded.moves[move]!.events });
    else say(started(0));
    show({ ...game(), watching });
    vi.advanceTimersByTime(WAIT + FLIGHT);
    frame(1280, 800);
    const { hands: all, clues } = game().state;
    const touched = all.flat().filter((order) => clues.some(({ list }) => list.some((each) => each === order)));
    clued += touched.length;
    yours += touched.filter((order) => all[YOU]!.some((each) => each === order)).length;
    const places = Array.from({ length: glow.count }, (_, i) => {
      const place = new Matrix4();
      glow.getMatrixAt(i, place);
      return { at: new Vector3().setFromMatrixPosition(place), front: new Vector3().setFromMatrixColumn(place, 2) };
    });
    expect(places).toHaveLength(touched.length);
    for (const order of touched) expect(places.some(({ at }) => at.distanceTo(hands.find(order)!.position) < 1e-4)).toBe(true);
    // It is drawn only from its front, and stands behind that.
    expect(places.every(({ front }) => front.z > 0)).toBe(true);
  }
  expect(Math.min(clued, yours)).toBeGreaterThan(0);

  hands.show();
  frame(1280, 800);
  expect(glow.count).toBe(0);
});

test('warns of teammates’ last cards that are still needed, and never of yours', () => {
  const game = store();
  const set = makeCards(getVariantByRecipe('r-y-g-b-ra'));
  const warn = vi.spyOn(set, 'warn');
  const deal = (player: number, from: number, faces: string[]) =>
    faces.map((face, i) => ({ type: 'draw', playerIndex: player, order: from + i, ...(face && { identity: { suitIndex: +face[0]!, rank: +face[1]! } }) }));
  const events: object[] = [...deal(0, 0, ['13', '24', '31', '12', '31']), ...deal(YOU, 5, ['', '', '', '', '']), ...deal(2, 10, ['03', '24', '31', '02', '05'])];
  const warned = (...more: object[]) => {
    events.push(...more);
    // Also right after coming back.
    say({ ...started(0), events });
    const { state, shown } = game();
    warn.mockClear();
    // Not even if something says what yours are.
    const told = Object.fromEntries(state.hands[YOU]!.map((order) => [order, { suitIndex: 0, rank: 3 }]));
    hands.show({ game: { ...game(), shown: { ...shown, ...told } as Game['shown'] }, cards: set });
    const orders = warn.mock.calls.map(([card]) => state.hands.flat().find((order) => hands.find(order) === card)!);
    expect(new Set(orders)).toEqual(new Set([...state.hands[0]!, ...state.hands[2]!]));
    return orders.filter((_, i) => warn.mock.calls[i]![2]).sort((a, b) => a - b);
  };
  const gone = (type: 'play' | 'discard' | 'misplay', playerIndex: number, order: number, suitIndex: number, rank: number) =>
    ({ type, playerIndex, order, identity: { suitIndex, rank } });

  expect(warned()).toEqual([14]); // A 5 is the last from the start.
  expect(warned(gone('discard', YOU, 5, 0, 3))).toEqual([10, 14]);
  expect(warned(gone('discard', 2, 11, 2, 4))).toEqual([1, 10, 14]);
  // A wrong play loses a card too.
  expect(warned(gone('misplay', YOU, 6, 1, 2))).toEqual([1, 3, 10, 14]);
  // One blue 1 is on its stack and one is discarded, so the last isn't needed.
  expect(warned(gone('play', 0, 2, 3, 1), gone('discard', 2, 12, 3, 1))).toEqual([1, 3, 10, 14]);
  // Without red 2s, the red 3 and 5 can't be played any more.
  expect(warned(gone('discard', YOU, 7, 0, 2))).toEqual([1, 3, 10, 13, 14]);
  expect(warned(gone('discard', 2, 13, 0, 2))).toEqual([1, 3]);
});

test('dims teammates’ cards that are on their stacks already, and never yours', () => {
  const game = store();
  const set = makeCards(getVariantByRecipe('r-y-g-b-ra'));
  const warn = vi.spyOn(set, 'warn');
  const deal = (player: number, from: number, faces: string[]) =>
    faces.map((face, i) => ({ type: 'draw', playerIndex: player, order: from + i, ...(face && { identity: { suitIndex: +face[0]!, rank: +face[1]! } }) }));
  const events: object[] = [...deal(0, 0, ['01', '11', '02', '01', '03']), ...deal(YOU, 5, ['', '', '', '', '']), ...deal(2, 10, ['01', '02', '04', '12', '05'])];
  const dimmed = (hide: object, ...more: object[]) => {
    events.push(...more);
    say({ ...started(0), events });
    const { state, shown } = game();
    warn.mockClear();
    // Not even if something says that yours are red 1s.
    const told = Object.fromEntries(state.hands[YOU]!.map((order) => [order, { suitIndex: 0, rank: 1 }]));
    hands.show({ game: { ...game(), state: { ...state, ...hide }, shown: { ...shown, ...told } as Game['shown'] }, cards: set });
    return warn.mock.calls.filter(([, , , played]) => played).map(([card]) => state.hands.flat().find((order) => hands.find(order) === card)).sort((a, b) => a! - b!);
  };
  const gone = (type: 'play' | 'discard', playerIndex: number, order: number, suitIndex: number, rank: number) =>
    ({ type, playerIndex, order, identity: { suitIndex, rank } });

  expect(dimmed({})).toEqual([]);
  expect(dimmed({}, gone('play', 0, 0, 0, 1))).toEqual([3, 10]);
  expect(dimmed({}, gone('play', YOU, 5, 0, 2))).toEqual([2, 3, 10, 11]);
  // Without yellow 1s, the yellow 2 can't be played any more, but it hasn't been.
  expect(dimmed({}, gone('discard', 0, 1, 1, 1), gone('discard', YOU, 6, 1, 1), gone('discard', YOU, 7, 1, 1))).toEqual([2, 3, 10, 11]);
  // As in "Throw It in a Hole", where the stacks are secret.
  expect(dimmed({ playStacks: [[], [], [], [], []] })).toEqual([]);
});

test('a card that stays in a hand is the same object, and one that leaves is gone', () => {
  const game = store();
  say(started(0));
  show(game());
  const [played, kept] = [hands.find(0), hands.find(1)];
  const freed = vi.spyOn(played!, 'dispatchEvent');
  expect(played!.parent).toBe(cards);
  const move = recorded.moves.findIndex(({ state }) => !state.hands[0]!.includes(0));
  for (let i = 1; i <= move; i++) say({ type: 'gameEvents', events: recorded.moves[i]!.events });
  show(game());
  vi.advanceTimersByTime(FLIGHT);
  frame(1280, 800);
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
  for (const thing of cards.children.slice(3)) thing.addEventListener('dispose' as never, () => gone.push(thing));
  const old = cards.children.slice(3);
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
  expect(cards.children).toHaveLength(3); // The lights, the shadows and the glow, which every game uses.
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

test.each([[1280, 800], [393, 852], [852, 393]])('at %i by %i, an arrow on each rail starts under the newest card and points to the oldest', (width, height) => {
  const game = store();
  say(started(0));
  show(game());
  frame(width, height);
  const { state, seat: you } = game();
  state.hands.forEach((hand, player) => {
    const rail = (cards.children as Mesh[]).filter((child) => child.receiveShadow && child.children.length)[seatFrom(you, player, 3)]!;
    const arrow = rail.children[0] as Mesh;
    const [position, uv] = [arrow.geometry.getAttribute('position'), arrow.geometry.getAttribute('uv')];
    /** Where the drawing's start and tip are across the picture. */
    const ends = [Math.min, Math.max].map((pick) => {
      const at = pick(...Array.from({ length: uv.count }, (_, i) => uv.getX(i)));
      const corner = Array.from({ length: uv.count }, (_, i) => i).find((i) => uv.getX(i) === at)!;
      return arrow.localToWorld(new Vector3().fromBufferAttribute(position, corner)).project(camera).x;
    });
    const [oldest, newest] = [hand[0]!, hand.at(-1)!].map((order) => (seenAt(order, width, height).x / width) * 2 - 1);
    expect(Math.sign(ends[1]! - ends[0]!)).toBe(Math.sign(oldest! - newest!));
    expect(Math.abs(ends[0]! - newest!)).toBeLessThan(Math.abs(ends[0]! - oldest!));
  });
});

test('someone who watches sees the front of every card, also of the hand closest to them', () => {
  const game = store();
  const { seat: _, events, ...rest } = started(20);
  const known = new Map(recorded.moves.flatMap((move) => (move.events as { order?: number; identity?: object }[]).flatMap(({ order, identity }) => (identity ? [[order, identity] as const] : []))));
  // As the server sends it: with every card.
  say({ ...rest, events: (events as { type: string; order: number }[]).map((event) => (event.type === 'draw' ? { ...event, identity: known.get(event.order) ?? { suitIndex: 0, rank: 5 } } : event)) });
  show(game());
  frame(1280, 800);
  const { state, seat, watching } = game();
  expect([watching, seat]).toEqual([true, 0]);
  for (const order of state.hands.flat()) {
    const card = hands.find(order)!;
    const towards = camera.position.clone().sub(card.position);
    expect(card.getWorldDirection(new Vector3()).dot(towards)).toBeGreaterThan(0);
  }
  // From oldest to newest, as a player sees their own.
  const across = state.hands[0]!.map((order) => seenAt(order, 1280, 800).x);
  expect(across).toEqual(across.toSorted((a, b) => a - b));

  say(started(20, 8));
  show(game());
  frame(1280, 800);
  const own = hands.find(game().state.hands[YOU]![0]!)!;
  expect(own.getWorldDirection(new Vector3()).dot(camera.position.clone().sub(own.position))).toBeLessThan(0);
});

test('waits for a table with as many players', () => {
  const game = store();
  say(started(0));
  table.show(2);
  // After a game of 2.
  const { state, players, metadata } = game();
  show({ ...game(), metadata: { ...metadata }, players: players.slice(1), state: { ...state, hands: state.hands.slice(1) }, seat: 0 } as unknown as Game);
  frame(1280, 800);
  show(game());
  move(1);
  show(game());
  frame(1280, 800);
  table.show(3);
  frame(1280, 800);
  const { x, z } = table.layout.hands[0]!;
  const { position } = hands.find(game().state.hands[YOU]![2]!)!;
  const back = (table.layout.card * CARD.height * Math.sin(table.layout.lean)) / 2;
  expect(Math.hypot(position.x - x, position.z + back - z)).toBeLessThan(0.05);
});

/** That every card is where it belongs, and none is left over. */
function expectAllInPlace(game: Game, scene = { cards, hands, table }): void {
  const { hands: all } = game.state;
  all.forEach((hand, player) => hand.forEach((order, i) => {
    const { position, quaternion, scale } = scene.hands.find(order)!;
    const place = cardPlace(scene.table.layout, seatFrom(YOU, player, all.length), i, hand.length, order);
    new Matrix4().compose(position, quaternion, scale).elements.forEach((value, at) => expect(value).toBeCloseTo(place.elements[at]!, 5));
  }));
  expect(scene.hands.leaving.size).toBe(0);
  expect(scene.hands.moving).toBe(false);
  expect(scene.cards.children).toHaveLength(3 + all.length + all.flat().length); // The light, shadows and glow, and the rails.
}
const move = (i: number) => say({ type: 'gameEvents', events: recorded.moves[i]!.events });

test('a drawn card flies from the pile to your right, and to the left of a teammate’s hand as you see it', () => {
  const game = store();
  say(started(0));
  show(game());
  frame(1280, 800);
  // Ana draws card 15, and then you draw card 16.
  for (const [i, order, player] of [[1, 15, 0], [2, 16, YOU]] as const) {
    move(i);
    show(game());
    frame(1280, 800);
    const { position } = hands.find(order)!;
    const { x, z } = table.layout.pile;
    expect(Math.hypot(position.x - x, position.z - z)).toBeLessThan(0.05);
    vi.advanceTimersByTime(WAIT + FLIGHT / 2);
    frame(1280, 800);
    expect(position.y).toBeGreaterThan(2);
    show(game()); // As after a clue, which doesn't start it again.
    vi.advanceTimersByTime(FLIGHT / 2);
    frame(1280, 800);
    expectAllInPlace(game());
    const across = game().state.hands[player]!.map((each) => seenAt(each, 1280, 800).x);
    expect(seenAt(order, 1280, 800).x).toBe(player === YOU ? Math.max(...across) : Math.min(...across));
  }
});

test('a new game is dealt from the pile round the table, also while the layout changes, and then stays in place', () => {
  const game = store();
  say(started(0));
  const scene = makeScene();
  const { hands, table, frame } = scene;
  const cards = makeCards(game().variant);
  const { state } = game();
  const onPile = () => {
    const { x, z } = table.layout.pile;
    return state.hands.map((hand) => hand.filter((order) => Math.hypot(hands.find(order)!.position.x - x, hands.find(order)!.position.z - z) < 0.05).length);
  };
  hands.show({ game: game(), cards }, 0);
  frame(1280, 800);
  expect(onPile()).toEqual([5, 5, 5]);
  expect(hands.moving).toBe(true);
  // Nobody is more than one card ahead.
  for (let time = 0; time < DEAL[1]; time += 100) {
    vi.advanceTimersByTime(100);
    if (time < 700) frame(1280, 800);
    else frame(393, 852);
    const left = onPile();
    expect(Math.max(...left) - Math.min(...left)).toBeLessThan(2);
  }
  expect(Math.max(...onPile())).toBeLessThan(2);
  vi.advanceTimersByTime(FLIGHT + 100);
  frame(393, 852);
  expect(hands.moving).toBe(false);
  expectAllInPlace(game(), scene);
});

test('a new game stays on the pile until it is time to deal', () => {
  const game = store();
  say(started(0));
  const scene = makeScene();
  scene.hands.show({ game: game(), cards: makeCards(game().variant) }, 2);
  const waiting = () => {
    const { x, z } = scene.table.layout.pile;
    return game().state.hands.flat().filter((order) => Math.hypot(scene.hands.find(order)!.position.x - x, scene.hands.find(order)!.position.z - z) < 0.05).length;
  };
  vi.advanceTimersByTime(2000);
  scene.frame(1280, 800);
  expect(waiting()).toBe(15);
  vi.advanceTimersByTime(DEAL[1] + FLIGHT + 100);
  scene.frame(1280, 800);
  expect(waiting()).toBe(0);
  expectAllInPlace(game(), scene);
});

test('nothing goes back to the pile if a deal is cut short', () => {
  const game = store();
  say(started(0));
  const scene = makeScene();
  const cards = makeCards(game().variant);
  scene.hands.show({ game: game(), cards }, 0);
  scene.frame(1280, 800, true); // Reduced motion.
  expect(scene.hands.moving).toBe(false);
  scene.hands.show({ game: { ...game() }, cards });
  scene.frame(1280, 800);
  expect(scene.hands.moving).toBe(false);
  expectAllInPlace(game(), scene);
});

test('a played card lands on its stack, and any other over the table, but a wrong one waits first', () => {
  const landings: number[] = [];
  const places = new Map<number, Seen>();
  const scene = makeScene((order, seen) => {
    places.set(order, seen);
    expect(scene.hands.leaving.has(order)).toBe(false);
    landings.push(order);
  });
  const game = store();
  say(started(0));
  scene.show(game());
  scene.frame(1280, 800);
  const gone: number[] = [];
  let strikes = 0;
  for (let i = 1; i < recorded.moves.length; i++) {
    const before = game().state.hands.flat();
    move(i);
    scene.show(game());
    const left = before.filter((order) => !game().state.hands.flat().includes(order));
    expect([...scene.hands.leaving.keys()]).toEqual(left);
    gone.push(...left);
    const flying = left.map((order) => scene.hands.leaving.get(order)!);
    expect(scene.hands.moving).toBe(left.length > 0);
    if (left[0] !== undefined && game().state.strikes[0]?.order === left[0]) {
      strikes++;
      vi.advanceTimersByTime(WAIT + FLIGHT);
      scene.frame(1280, 800);
      expect(scene.hands.moving).toBe(false);
      expect([...scene.hands.leaving.keys()]).toEqual(left);
      const stack = new Vector3().setFromMatrixPosition(onStack(scene.table.layout, game().variant, game().shown[left[0]!]!.suitIndex, 1));
      expect(Math.hypot(flying[0]!.position.x - stack.x, flying[0]!.position.z - stack.z)).toBeLessThan(1e-6);
      expect(flying[0]!.position.y).toBeGreaterThan(stack.y + 0.5);
      scene.hands.discardWrong();
    }
    vi.advanceTimersByTime(FLIGHT - 1);
    scene.frame(1280, 800);
    expect(landings).toHaveLength(gone.length - left.length);
    vi.advanceTimersByTime(1);
    scene.frame(1280, 800);
    expect(landings).toEqual(gone);
    vi.advanceTimersByTime(WAIT);
    scene.frame(1280, 800);
    expectAllInPlace(game(), scene);
    left.forEach((order, at) => {
      const { position } = flying[at]!;
      const { suitIndex, rank } = game().shown[order]!;
      if (game().state.playStacks[suitIndex]!.includes(order)) {
        expect(position.distanceTo(new Vector3().setFromMatrixPosition(onStack(scene.table.layout, game().variant, suitIndex, rank)))).toBeLessThan(1e-6);
      } else {
        // Clear of the panels at the top, and the page knows where, to take it on from there.
        const { x, y } = position.clone().project(scene.camera);
        const seen = places.get(order)!;
        expect(seen.x).toBeCloseTo(((x + 1) / 2) * 1280, 3);
        expect(seen.y).toBeCloseTo(((1 - y) / 2) * 800, 3);
        expect(seen.x).toBeGreaterThan(200);
        expect(seen.x).toBeLessThan(1000);
        expect(seen.y).toBeGreaterThan(150);
        expect(seen.y).toBeLessThan(500);
        expect(seen.width).toBeGreaterThan(40);
        expect(seen.width).toBeLessThan(120);
      }
    });
  }
  expect(gone).toHaveLength(31);
  expect(strikes).toBe(1);
});

test('all ends in place when moves come fast, in the background, after a drop, in a new layout and with reduced motion', () => {
  const landings: number[] = [];
  const scene = makeScene((order) => landings.push(order));
  const game = store();
  const next = (from: number, to: number, wait: number) => {
    for (let i = from; i < to; i++) {
      move(i);
      scene.show(game());
      vi.advanceTimersByTime(wait);
    }
  };
  say(started(0));
  scene.show(game());
  scene.frame(1280, 800);
  // Faster than cards fly, with a frame now and then.
  for (let i = 1; i < 16; i += 3) {
    next(i, i + 3, 60);
    scene.frame(1280, 800);
  }
  vi.advanceTimersByTime(WAIT + FLIGHT);
  scene.frame(1280, 800);
  expectAllInPlace(game(), scene);

  // Without frames, only the last move is still to land.
  next(16, 30, 5000);
  expect(scene.hands.leaving.size).toBeLessThan(2);
  scene.frame(1280, 800);
  expectAllInPlace(game(), scene);

  // Turning a phone, and reduced motion.
  next(30, 32, 0);
  scene.frame(390, 844);
  expectAllInPlace(game(), scene);
  next(32, 34, 0);
  scene.frame(390, 844, true);
  expectAllInPlace(game(), scene);
  expect(new Set(landings).size).toBe(landings.length);

  // What was in the air when the connection dropped is forgotten.
  next(34, 36, 0);
  const before = landings.length;
  vi.advanceTimersByTime(FLIGHT);
  say(started(36));
  scene.show(game());
  expectAllInPlace(game(), scene);
  vi.advanceTimersByTime(FLIGHT);
  scene.frame(390, 844);
  expect(landings).toHaveLength(before);
  next(37, 39, 0);
  scene.hands.skip();
  expectAllInPlace(game(), scene);
});

test.each(['at once', 'one by one'])('several moves shown %s land in the order they were played', (how) => {
  const landings: number[] = [];
  const scene = makeScene((order) => landings.push(order));
  const game = store();
  say(started(0));
  scene.show(game());
  let shown = game().state.hands.flat();
  const played: number[] = [];
  for (let i = 1; i < 41; i++) {
    move(i);
    if (how === 'one by one') scene.show(game());
    scene.hands.discardWrong();
    played.push(...shown.filter((order) => !played.includes(order) && !game().state.hands.flat().includes(order)));
    if (how === 'one by one') shown = game().state.hands.flat();
  }
  expect(played).not.toEqual(played.toSorted((a, b) => a - b));
  scene.show(game());
  scene.hands.skip();
  expect(landings).toEqual(played);
});

test('in "Throw It in a Hole", every play goes to the same place, and yours keeps its back', () => {
  const game = store();
  say(started(1));
  const hidden = getVariantByRecipe('r-y-g-b-p-t_hole');
  const open = game();
  const before = { ...open, variant: hidden, state: { ...open.state, playStacks: open.state.playStacks.map(() => []) } } as unknown as Game; // Secret there.
  const places = before.state.hands.flat().map((order) => {
    const scene = makeScene();
    scene.show(before);
    scene.frame(1280, 800);
    const card = scene.hands.find(order)!;
    const looks = card.material;
    const hands = before.state.hands.map((hand) => hand.filter((each) => each !== order));
    const strikes = order % 2 ? [{ segment: 1, order }] : []; // Some fail.
    scene.show({ ...before, state: { ...before.state, hands, hole: [order], strikes } } as unknown as Game);
    expect(card.material).toBe(looks);
    scene.frame(1280, 800, true);
    expect(card.parent).toBeNull();
    return card.position.toArray();
  });
  expect(new Set(places.map(String)).size).toBe(1);
  const [x, y] = places[0]!;
  expect(x).toBe(0); // In the middle of the table, and not with the discards.
  expect(y).toBeLessThan(TABLE_TOP - 0.5); // Out of sight.
});

test('a card that is carried stays where it is held, then goes back to its place or on from there', () => {
  const game = store();
  say(started(7));
  show(game());
  frame(1280, 800);
  const order = game().state.hands[YOU]![1]!;
  const card = hands.find(order)!;
  const [home, held] = [card.position.clone(), new Vector3(0, 3, 0)];
  const place = () => new Matrix4().compose(held, card.quaternion, card.scale);
  hands.carry(order, place());
  vi.advanceTimersByTime(FLIGHT);
  frame(1280, 800);
  expect([card.position.equals(held), hands.moving]).toEqual([true, false]);
  hands.carry(order);
  expect(hands.moving).toBe(true);
  // Picked up again on its way.
  vi.advanceTimersByTime(FLIGHT / 2);
  frame(1280, 800);
  hands.carry(order, place());
  expect(hands.moving).toBe(false);
  hands.carry(order);
  vi.advanceTimersByTime(FLIGHT);
  frame(1280, 800);
  expect(card.position.equals(home)).toBe(true);
  hands.carry(99_999, place()); // Not in a hand.
});

test('your card that is discarded while it is carried lands at once, where it was held', () => {
  const landed = vi.fn();
  ({ camera, cards, table, hands, show, frame } = makeScene(landed));
  const game = store();
  const move = recorded.moves.findIndex(({ events }) => events.some((event) => event.type === 'discard' && event.playerIndex === YOU));
  say(started(move - 1));
  show(game());
  frame(1280, 800);
  const { order } = recorded.moves[move]!.events.find(({ type }) => type === 'discard') as unknown as { order: number };
  const { quaternion, scale } = hands.find(order)!;
  const held = new Vector3(-2, 3, 0);
  hands.carry(order, new Matrix4().compose(held, quaternion, scale));
  say({ type: 'gameEvents', events: recorded.moves[move]!.events });
  show(game());
  expect(hands.leaving.size).toBe(0);
  const at = held.project(camera);
  expect(landed).toHaveBeenCalledExactlyOnceWith(order, expect.objectContaining({ x: expect.closeTo(((at.x + 1) / 2) * 1280), y: expect.closeTo(((1 - at.y) / 2) * 800) }));
});
