import { getCardsPerHand, type Variant } from '@hanabi-live/game';
import { Color, Matrix4, Mesh, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import type { Game } from '../connection';
import { suitLook } from '../suits';
import { CARD, type Cards, makeCards } from './cards';
import type { Layout } from './layout';
import { makePatches } from './patches';
import type { GameScene } from './scene';
import { TABLE_TOP } from './setting';
import { ON_TABLE, seededRandom, UNREFLECTED } from './shared';
import type { TableView } from './table-view';
import { hewnBeam } from './wood';

/** From the middle of one card to the next. */
const SPACING = 0.9;
/** How high cards stand in the rail, so that their bottom numbers show. */
const RAISED = 0.1;

export interface Hands {
  /**
   * Shows the hands of a game as they are now, or none, which frees the cards' pictures. Nothing gets a place until
   * the table is laid for as many players.
   */
  show(game?: Game): void;
  /** A card that is in a hand, by its order in the deck. */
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
 */
export function cardPlace(layout: Layout, seat: number, index: number, count: number, order: number): Matrix4 {
  const random = seededRandom(order);
  const jitter = (size: number): number => (random() * 2 - 1) * size;
  // Upright, but never quite in line, as cards stood by hand. Yours face away from you.
  const place = new Matrix4().makeRotationY((seat ? 0 : Math.PI) + jitter(0.05)).multiply(new Matrix4().makeRotationZ(jitter(0.007)));
  place.setPosition(offset(seat, index, count) + jitter(0.008), RAISED + CARD.height / 2, jitter(0.02));
  return handSpace(layout, seat).multiply(place);
}

/** The middle of a suit's colors. */
function lightOf(variant: Variant, suitIndex: number): Color {
  const { colors } = suitLook(variant, suitIndex);
  return colors.reduce((sum, color) => sum.add(new Color(color).multiplyScalar(1 / colors.length)), new Color(0));
}

/** Everyone's cards, standing in rails on the table. */
export function makeHands({ cards: group, camera, setting, onFrame }: GameScene, table: TableView): Hands {
  let game: Game | undefined;
  let cards: Cards | undefined;
  /** The cards in hands, by their order in the deck. */
  const held = new Map<number, Mesh>();
  let rails: Mesh[] = [];
  const [lights, shadows] = [makePatches(25, 'light'), makePatches(10, 'shadow')];
  lights.count = shadows.count = 0;
  group.add(lights, shadows);

  function clear(): void {
    group.remove(...rails, ...held.values());
    for (const { geometry } of rails) geometry.dispose();
    rails = [];
    held.clear();
    lights.count = shadows.count = 0;
  }

  /** Rails are as long as the hands that were dealt, also when hands get shorter at the end. */
  function setUp({ metadata, players }: Game): void {
    const end = new Vector3((getCardsPerHand(metadata.options) * SPACING) / 2 + 0.03, 0.06, 0);
    rails = players.map((_, seat) => {
      const rail = new Mesh(hewnBeam(new Vector3(-end.x, end.y, 0), end, [0.2, 0.12], 1, 20 + seat), setting.darkWood);
      rail.castShadow = rail.receiveShadow = true;
      rail.layers.set(UNREFLECTED);
      rail.layers.enable(ON_TABLE);
      return rail;
    });
    group.add(...rails);
  }

  /** Puts everything where it belongs, at once. */
  function settle({ state, seat: you, shown, variant, metadata }: Game): void {
    if (table.layout.hands.length !== state.hands.length) return;
    lights.count = 0;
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
        const card = held.get(order)!;
        cardPlace(table.layout, seat, index, hand.length, order).decompose(card.position, card.quaternion, card.scale);
        const face = seat ? shown[order] : undefined;
        if (!face) return;
        // A card's own light spills onto the table.
        lights.setColorAt(lights.count, lightOf(variant, face.suitIndex));
        lights.setMatrixAt(lights.count++, patch(offset(seat, index, hand.length), 0.003, 0.5, CARD.width * 1.9, 1.5));
      });
    });
    lights.instanceMatrix.needsUpdate = lights.instanceColor!.needsUpdate = shadows.instanceMatrix.needsUpdate = true;
  }

  let layout: Layout | undefined;
  let picture = { width: 1, height: 1 };
  onFrame(({ viewport }) => {
    picture = viewport;
    if (table.layout !== layout && game) settle(game);
    layout = table.layout;
  });
  const raycaster = new Raycaster();
  raycaster.layers.enable(UNREFLECTED);

  return {
    show(next) {
      if (next?.variant !== game?.variant) {
        cards?.dispose();
        cards = next && makeCards(next.variant);
      }
      // Each start of a game has its own, also after coming back to one. Numbers repeat in other rooms.
      if (next?.metadata !== game?.metadata) {
        clear();
        if (next) setUp(next);
      }
      game = next;
      if (!next) return;
      const { state, seat: you, shown } = next;
      const inHand = new Set<number>(state.hands.flat());
      const yours = new Set<number>(state.hands[you]);
      for (const [order, card] of held) {
        if (inHand.has(order)) continue;
        group.remove(card);
        held.delete(order);
      }
      // In the order of the deck, so that the scene is the same whether you watched or came back.
      for (const order of [...inHand].sort((a, b) => a - b)) {
        if (held.has(order)) continue;
        // `shown` never has your own, but nothing here should depend on that.
        const card = cards!.make(yours.has(order) ? undefined : shown[order]);
        held.set(order, card);
        group.add(card);
      }
      settle(next);
    },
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
