import { CardStatus, getCardsPerHand, getTotalCardsInDeck, type KnownCardIdentity, type Variant } from '@hanabi-live/game';
import { Color, Matrix4, Mesh, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import { knownOf } from '../clue-marks';
import type { Game } from '../connection';
import { suitLook } from '../suits';
import { CARD, type Cards, RAISED } from './cards';
import { ON_SHEET } from './card-sheets';
import { makeCluedGlow } from './clued-glow';
import { drawArrowMaterial, makeDrawArrow } from './draw-arrow';
import { FLIGHT, makeFlights, type Motion } from './flights';
import { inHole } from './hole';
import type { Layout } from './layout';
import { makePatches } from './patches';
import type { GameScene } from './scene';
import { TABLE_TOP } from './setting';
import { ON_TABLE, retire, seededRandom, UNREFLECTED } from './shared';
import { onPile, onStack } from './table-pieces';
import type { TableView } from './table-view';
import { hewnBeam } from './wood';

/** From the middle of one card to the next. */
export const SPACING = 0.9;
/** The size of the rails that hold them. */
export const RAIL = { width: 0.2, height: 0.12 };
/** How long a drawn card stays on the pile, in milliseconds, so that the card before it is out of its way. */
export const WAIT = 250;
/** When the first card of a new game leaves the pile, and the last one, in milliseconds. They land with the taps in deal.mp3, after its shuffle. */
export const DEAL = [200, 1400] as const;
/** Into a hand and out of one, clear of the hands and of each other. */
const DRAWN: Motion = {
  lift: 2.2,
  // Soon, as a back that is tilted towards the lamp shines white, and more so the higher it is.
  turn: [0, 0.4],
};
const PLAYED: Motion = { lift: 1.6, turn: [0.2, 0.8] };
/** Up over the table, where it shows its front. */
const DISCARDED: Motion = { lift: 0.5, turn: [0.1, 0.7] };

/** Where a card is in the picture, in CSS pixels. `x` and `y` are its middle. */
export interface Seen {
  x: number;
  y: number;
  width: number;
}

export interface Hands {
  /**
   * Shows the hands of a game as they are now, or none. Nothing gets a place until the table is laid for as many
   * players. `cards` are the ones that `makeTablePieces` has too, and are never disposed of here.
   *
   * What has changed since the last time in the same game moves there. Everything is in place at once after coming back
   * to a game, when the layout changes, and with reduced motion. With `deal`, a new game's cards come from the pile one
   * by one after so many seconds, round the table, also while its layout is still changing.
   */
  show(now?: { game: Game; cards: Cards }, deal?: number): void;
  /** The cards that have left a hand and are still in the air, for `show` of the table's pieces. */
  readonly leaving: ReadonlyMap<number, Mesh>;
  /**
   * Some card isn't in its place yet. The bomb throws cards from where they are when it is struck, so strike it once
   * this is false. Check that in each frame and not in `landed`, as a drawn card arrives later than the one before it.
   */
  readonly moving: boolean;
  /**
   * Sends wrong cards to the discards. Until then each waits over the stack that it doesn't fit, in `leaving`. Call it
   * once the bomb is no longer `burning`, but not after the last strike: then they blow up with the table.
   */
  discardWrong(): void;
  /**
   * Holds a card of a hand somewhere else, as while you drag it. It is yours to move until it leaves the hand, and flies
   * on from there, or is in the discards at once. Without `place`, it goes back to its place.
   */
  carry(order: number, place?: Matrix4): void;
  /**
   * Shows a teammate's hand as they know it, in place of its fronts: the hand that has this card, for as long as it
   * does. None shows every front again.
   */
  empathize(order?: number): void;
  /** Puts every card in its place now. */
  skip(): void;
  /** A card that is in a hand or on its way there, by its order in the deck. */
  find(order: number): Mesh | undefined;
  /** The order of the card at a point of the page, in CSS pixels, if one is in a hand there. */
  at(x: number, y: number): number | undefined;
}

/** Which seat a player has, counted clockwise from yours. */
export const seatFrom = (you: number, player: number, players: number): number => (player - you + players) % players;

/** The space of a hand: its middle is 0, on the table, and it looks along +z. */
function handSpace({ hands, card }: Layout, seat: number): Matrix4 {
  const { x, z, turn } = hands[seat]!;
  return new Matrix4().makeRotationY(turn).scale(new Vector3(card, card, card)).setPosition(x, TABLE_TOP, z);
}

/** How far to the right of its middle a card is, as its holder's hand looks along +z. `index` counts from the oldest. */
const offset = (seat: number, index: number, count: number): number => (index - (count - 1) / 2) * SPACING * (seat ? -1 : 1);

/**
 * Where a card in a hand belongs in the scene. `seat` counts clockwise from yours, and `index` from the oldest card.
 * New cards join on their holder's own right: your right, and the left of a teammate's hand as you see it.
 * `hidden` is for cards that you can't see: none if you are only watching.
 */
export function cardPlace(layout: Layout, seat: number, index: number, count: number, order: number, hidden = seat === 0): Matrix4 {
  const random = seededRandom(order);
  const jitter = (size: number): number => (random() * 2 - 1) * size;
  // Straight, but never quite in line, as cards stood by hand. Yours face away from you.
  const place = new Matrix4().makeRotationY((hidden ? Math.PI : 0) + jitter(0.05)).multiply(new Matrix4().makeRotationZ(jitter(0.007)));
  place.setPosition(offset(seat, index, count) + jitter(0.008), RAISED + CARD.height / 2, jitter(0.02));
  // Leaning back from its lower edge.
  const lean = new Matrix4().makeRotationX(-layout.lean).setPosition(0, RAISED, 0).multiply(new Matrix4().makeTranslation(0, -RAISED, 0));
  return handSpace(layout, seat).multiply(lean).multiply(place);
}

/**
 * Whether losing a card would lower the best score that is still possible: it is the last of its kind, and still
 * needed. This goes only by what everyone has seen, so it says nothing about your own cards. A 5 is the last from the start.
 */
const isDangerous = ({ state }: Game, { suitIndex, rank }: KnownCardIdentity): boolean =>
  rank <= 5 && state.cardStatus[suitIndex]?.[rank] === CardStatus.Critical;

/**
 * Whether a card like this is on its stack already, so that nobody needs another. In "Throw It in a Hole" the stacks
 * are secret and stay empty, so it is never true there.
 */
const isPlayed = ({ state, shown }: Game, { suitIndex, rank }: KnownCardIdentity): boolean =>
  !!state.playStacks[suitIndex]?.some((order) => shown[order]?.rank === rank);

/** How much of its light on the table a dimmed card keeps. */
const DIMMED = 0.5;

/** The middle of a suit's colors. */
function lightOf(variant: Variant, suitIndex: number): Color {
  const { colors } = suitLook(variant, suitIndex);
  return colors.reduce((sum, color) => sum.add(new Color(color).multiplyScalar(1 / colors.length)), new Color(0));
}

/**
 * Everyone's cards, standing in rails on the table, and the ways to and from there.
 *
 * `landed` runs when a card that was played or discarded has come to rest, on its stack or over the table, and is no
 * longer in `leaving`. Discards are gone from the picture then, and the page takes them on from where they were `seen`. It is the moment to show the table's pieces again. It doesn't run for cards that were still
 * in the air when another game started, and for a wrong card only after `discardWrong`.
 */
export function makeHands({ cards: group, camera, setting, onFrame }: Pick<GameScene, 'cards' | 'camera' | 'setting' | 'onFrame'>, table: TableView, landed?: (order: number, seen: Seen) => void): Hands {
  let game: Game | undefined;
  /** The cards in hands, by their order in the deck. */
  const held = new Map<number, Mesh>();
  const leaving = new Map<number, Mesh>();
  /** Those in `leaving` that wait over a stack, or are on their way there. */
  const wrong = new Set<number>();
  /** When each card that was dealt leaves the pile, by the clock, and its place there. Empty once all must be in place. */
  const dealt = new Map<number, { start: number; number: number }>();
  /** Held somewhere else, see `carry`. */
  let carried: number | undefined;
  let cards: Cards | undefined;
  /** See `empathize`. */
  let empathized: number | undefined;
  const flights = makeFlights();
  let rails: Mesh[] = [];
  /** One on each rail. */
  let arrows: Mesh[] = [];
  const arrowMaterial = drawArrowMaterial();
  /** The layout that everything has its place in. */
  let layout: Layout | undefined;
  const [lights, shadows] = [makePatches(25, 'light'), makePatches(10, 'shadow')];
  lights.count = shadows.count = 0;
  const glow = makeCluedGlow();
  group.add(lights, shadows, glow.mesh);

  function clear(): void {
    flights.clear();
    for (const mesh of [...arrows, ...rails, ...held.values(), ...leaving.values()]) retire(mesh);
    for (const { geometry } of [...arrows, ...rails]) geometry.dispose();
    arrows = [];
    rails = [];
    held.clear();
    leaving.clear();
    wrong.clear();
    dealt.clear();
    carried = empathized = undefined;
    layout = undefined;
    lights.count = shadows.count = 0;
    glow.show([]);
  }

  /** Rails are as long as the hands that were dealt, also when hands get shorter at the end. */
  function setUp({ metadata, players }: Game): void {
    const end = new Vector3((getCardsPerHand(metadata.options) * SPACING) / 2 + 0.03, 0.06, 0);
    rails = players.map((_, seat) => {
      const rail = new Mesh(hewnBeam(new Vector3(-end.x, end.y, 0), end, [RAIL.width, RAIL.height], 1, 20 + seat), setting.darkWood);
      rail.castShadow = rail.receiveShadow = true;
      rail.layers.set(UNREFLECTED);
      rail.layers.enable(ON_TABLE);
      return rail;
    });
    // At the end where `offset` puts the newest card.
    arrows = rails.map((_, seat) => makeDrawArrow(arrowMaterial, end.x, seat !== 0));
    rails.forEach((rail, seat) => rail.add(arrows[seat]!));
    group.add(...rails);
  }

  /** Puts a card face down on the pile, in line with its holder's hand. */
  function putOnPile(card: Mesh, number: number, yours: boolean): void {
    const turned = yours ? new Matrix4().makeRotationY(Math.PI) : new Matrix4().makeRotationX(Math.PI);
    onPile(table.layout, number).multiply(turned).decompose(card.position, card.quaternion, card.scale);
  }

  /** One card for everyone, then the next. */
  function deal({ state, variant }: Game, after: number): void {
    const orders = state.hands.flatMap((hand, player) => hand.map((order, index) => ({ order, at: index * state.hands.length + player })));
    const [now, total] = [performance.now(), getTotalCardsInDeck(variant)];
    orders.sort((a, b) => a.at - b.at).forEach(({ order }, i) => {
      dealt.set(order, { start: now + after * 1000 + DEAL[0] + ((DEAL[1] - DEAL[0]) * i) / (orders.length - 1), number: total - i });
    });
  }

  /** Whether some card is still being dealt. */
  const dealing = (): boolean => [...dealt.values()].some(({ start }) => performance.now() < start + FLIGHT);

  /** Puts the rails in place, and sends the cards in hands to theirs. */
  function settle({ state, seat: you, watching, shown, variant, metadata }: Game, drawn?: ReadonlySet<number>): void {
    if (table.layout.hands.length !== state.hands.length) return;
    /** While cards are dealt, those that were in place move with the table at once. */
    const moved = layout !== undefined && layout !== table.layout;
    const now = performance.now();
    layout = table.layout;
    shadows.count = rails.length * 2;
    const length = getCardsPerHand(metadata.options) * SPACING;
    state.hands.forEach((hand, player) => {
      const seat = seatFrom(you, player, state.hands.length);
      const space = handSpace(table.layout, seat);
      const rail = rails[seat]!;
      space.decompose(rail.position, rail.quaternion, rail.scale);
      const patch = (x: number, y: number, z: number, width: number, depth: number) =>
        space.clone().multiply(new Matrix4().makeScale(width, 1, depth).setPosition(x, y, z));
      // One on the table, and one on the rail.
      shadows.setMatrixAt(seat * 2, patch(0, 0.004, 0.03, length * 1.5, 0.55));
      shadows.setMatrixAt(seat * 2 + 1, patch(0, 0.128, 0.01, length * 1.3, 0.13));
      hand.forEach((order, index) => {
        const place = cardPlace(table.layout, seat, index, hand.length, order, !seat && !watching);
        const card = held.get(order)!;
        const { start = -Infinity, number = 0 } = dealt.get(order) ?? {};
        if (now < start) putOnPile(card, number, !seat && !watching);
        else if (moved && now >= start + FLIGHT) {
          flights.stop(card);
          return void place.decompose(card.position, card.quaternion, card.scale);
        }
        flights.send(card, place, { ...DRAWN, wait: drawn?.has(order) && !dealt.has(order) ? WAIT : Math.max(0, start - now) });
      });
    });
    shadows.instanceMatrix.needsUpdate = true;
    // Upright, and facing you.
    const size = new Vector3().setScalar(layout.card);
    for (const order of wrong) {
      const place = new Vector3().setFromMatrixPosition(onStack(layout, variant, shown[order]!.suitIndex, 1));
      place.y += layout.card * 0.75;
      flights.send(leaving.get(order)!, new Matrix4().compose(place, camera.quaternion, size), PLAYED);
    }
  }

  /** Moves the cards on, or puts them all in place. */
  function move(finish: boolean): void {
    if (finish) dealt.clear();
    if (!flights.update(finish) || !game || !layout) return;
    const { state, seat: you, watching, shown, variant } = game;
    lights.count = 0;
    state.hands.forEach((hand, player) => {
      const seat = seatFrom(you, player, state.hands.length);
      const space = handSpace(layout!, seat);
      const inwards = space.clone().invert();
      for (const order of hand) {
        const face = seat || watching ? shown[order] : undefined;
        if (!face) continue;
        // A card's own light spills onto the table, once it is close to its rail.
        const { x, y, z } = held.get(order)!.position.clone().applyMatrix4(inwards);
        const near = Math.max(0, 1 - Math.hypot(y - RAISED - CARD.height / 2, z));
        lights.setColorAt(lights.count, lightOf(variant, face.suitIndex).multiplyScalar(isPlayed(game!, face) ? near * DIMMED : near));
        lights.setMatrixAt(lights.count++, space.clone().multiply(new Matrix4().makeScale(CARD.width * 1.9, 1, 1.5).setPosition(x, 0.003, 0.5)));
      }
    });
    lights.instanceMatrix.needsUpdate = lights.instanceColor!.needsUpdate = true;
  }

  /** The cards that a clue has touched glow until they leave their hand. */
  function showClued(): void {
    if (!game) return glow.show([]);
    const { state, seat: you, watching } = game;
    const clued = (hand: readonly number[]) =>
      hand.filter((order) => (state.deck[order]?.numPositiveClues ?? 0) > 0).map((order) => held.get(order)!);
    const theirs = state.hands.filter((_, player) => player !== you || watching).flat();
    glow.show(clued(theirs), watching ? [] : clued(state.hands[you]!));
  }

  /** Where a card goes that was played or discarded. */
  function wayOut({ state, variant }: Game, order: number, card: Mesh): Matrix4 {
    const { playStacks, hole }: { playStacks: readonly (readonly number[])[]; hole: readonly number[] } = state;
    const suit = playStacks.findIndex((stack) => stack.includes(order));
    if (suit >= 0) return onStack(table.layout, variant, suit, playStacks[suit]!.indexOf(order) + 1);
    // Nobody is told whether these plays worked, so all go the same way.
    if (hole.includes(order)) return inHole(table.layout);
    // Up, and a little towards the upper left, where the page has the discards. On phones, that is still below the panels.
    const towards = new Vector3(-1.2, 0.8, 0.5).unproject(camera).sub(camera.position).setLength(6).add(camera.position);
    const place = card.position.clone().lerp(towards, 0.24);
    place.y += 1.5;
    return new Matrix4().compose(place, camera.quaternion, new Vector3().setScalar(table.layout.card * 0.9));
  }

  function seenAt({ position, scale }: Mesh): Seen {
    camera.updateMatrixWorld();
    const right = new Vector3(CARD.width * scale.x, 0, 0).applyQuaternion(camera.quaternion).add(position).project(camera);
    const middle = position.clone().project(camera);
    return { x: ((middle.x + 1) / 2) * picture.width, y: ((1 - middle.y) / 2) * picture.height, width: ((right.x - middle.x) / 2) * picture.width };
  }

  /** Sends a card that has left a hand to where it goes. */
  function letGo(order: number, card: Mesh, now: Game): void {
    const discarded = now.state.discardStacks.some((stack) => stack.some((each) => each === order));
    const land = () => {
      leaving.delete(order);
      const seen = seenAt(card);
      retire(card);
      landed?.(order, seen);
    };
    // Someone dropped it on the discards, so it is there already.
    if (discarded && order === carried) land();
    else flights.send(card, wayOut(now, order, card), discarded ? DISCARDED : PLAYED, land);
  }

  /** What is on the cards in hands. */
  function showFaces(): void {
    if (!game || !cards) return;
    const { state, seat: you, watching, shown } = game;
    state.hands.forEach((hand, player) => {
      const yours = player === you && !watching;
      const asHolder = !yours && hand.some((order) => order === empathized);
      for (const order of hand) {
        const [card, about] = [held.get(order)!, state.deck[order]];
        const face = yours ? undefined : shown[order];
        // What their holder can tell, as far as you know: they also see your cards, which can rule out more.
        const known = about && (yours ? knownOf(about) : asHolder ? knownOf({ ...about, possibleCards: about.possibleCardsForEmpathy }) : undefined);
        if (known) cards!.mark(card, known);
        else if (face) cards!.warn(card, face, isDangerous(game!, face), isPlayed(game!, face));
      }
    });
  }

  let picture = { width: 1, height: 1 };
  onFrame(({ viewport, still }) => {
    picture = viewport;
    const moved = game && table.layout !== layout;
    if (moved) settle(game!);
    move(still || (!!moved && !dealing()));
    showClued();
    return flights.moving || dealing();
  });
  const raycaster = new Raycaster();
  for (const layer of [UNREFLECTED, ON_SHEET]) raycaster.layers.enable(layer);

  return {
    show(now, after) {
      const next = now?.game;
      // Each start of a game has its own, also after coming back to one. Numbers repeat in other rooms.
      const another = next?.metadata !== game?.metadata;
      // What was due while there were no frames lands first, so that it can't pile up.
      if (!another) move(false);
      if (another) {
        clear();
        if (next) setUp(next);
      }
      game = next;
      if (!now || !next) return;
      const { state, seat: you, watching, shown, variant } = next;
      const inHand = new Set<number>(state.hands.flat());
      const yours = new Set<number>(watching ? [] : state.hands[you]);
      // In the order they were played, also when this shows several moves at once.
      const segment = (order: number): number => state.deck[order]?.segmentPlayed ?? state.deck[order]?.segmentDiscarded ?? 0;
      const gone = [...held].filter(([order]) => !inHand.has(order)).sort(([a], [b]) => segment(a) - segment(b));
      for (const [order, card] of gone) {
        held.delete(order);
        leaving.set(order, card);
        // The first that anyone sees of one of yours. In "Throw It in a Hole", it keeps its back.
        if (shown[order]) now.cards.show(card, shown[order]);
        // Nothing may show there either that a card was wrong.
        if (state.strikes.some((strike) => strike.order === order) && !state.hole.some((each) => each === order)) wrong.add(order);
        else letGo(order, card, next);
        if (order === carried) carried = undefined;
      }
      const drawn = new Set<number>();
      // In the order of the deck, so that the scene is the same whether you watched or came back.
      for (const order of [...inHand].sort((a, b) => a - b)) {
        if (held.has(order)) continue;
        // `shown` never has your own, but nothing here should depend on that.
        const card = now.cards.make(yours.has(order) ? undefined : shown[order]);
        putOnPile(card, getTotalCardsInDeck(variant) - order, yours.has(order));
        held.set(order, card);
        drawn.add(order);
        group.add(card);
      }
      cards = now.cards;
      showFaces();
      const fresh = after !== undefined;
      if (another && fresh) deal(next, after);
      settle(next, drawn);
      if (another && !fresh) move(true);
    },
    leaving,
    get moving() {
      return flights.moving;
    },
    discardWrong() {
      for (const order of wrong) letGo(order, leaving.get(order)!, game!);
      wrong.clear();
    },
    carry(order, place) {
      const card = held.get(order);
      if (!card || !game) return;
      flights.stop(card);
      dealt.delete(order);
      carried = place && order;
      if (place) place.decompose(card.position, card.quaternion, card.scale);
      else settle(game);
    },
    empathize(order) {
      if (order === empathized) return;
      empathized = order;
      showFaces();
    },
    skip: () => move(true),
    find: (order) => held.get(order),
    at(x, y) {
      // Cards can have moved since the last frame.
      for (const card of held.values()) card.updateWorldMatrix(true, false);
      raycaster.setFromCamera(new Vector2((x / picture.width) * 2 - 1, 1 - (y / picture.height) * 2), camera);
      const hit = raycaster.intersectObjects([...held.values()], false)[0]?.object;
      return [...held].find(([, card]) => card === hit)?.[0];
    },
  };
}
