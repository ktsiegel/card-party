import { getTotalCardsInDeck, type Variant } from '@hanabi-live/game';
import {
  CanvasTexture,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  type Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Sprite,
  SpriteNodeMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three/webgpu';
import { smoothstep, uv } from 'three/tsl';
import type { Game } from '../connection';
import { CARD, type Cards } from './cards';
import { makeHole } from './hole';
import type { Layout } from './layout';
import { TABLE_TOP } from './setting';
import { ON_TABLE, seededRandom, UNREFLECTED } from './shared';
import { hasSign, makeStackSign, stackOrder, type Stacks } from './stack-signs';

/** The stacks, with their signs if they have any, or the hole, and the draw pile of one game. */
export interface TablePieces {
  group: Group;
  /**
   * Draws everything anew. Call it whenever the game or the layout has changed. Cards in `leaving`, which are still on
   * their way from a hand, aren't on their stacks yet. So call it after `show` of the hands, and when a card has landed.
   */
  show(
    game: { state: Stacks & Pick<Game['state'], 'cardsRemainingInTheDeck' | 'hole'>; shown: Game['shown'] },
    layout: Layout,
    leaving?: Pick<ReadonlySet<number>, 'has'>,
  ): void;
  /** The top card of the stack that a played card is on, by the played card's order in the deck. */
  find(order: number): Mesh | undefined;
  /** Frees its graphics memory, but not that of `cards`. Take the group out of the scene first. */
  dispose(): void;
}

/** Played cards are larger than those in hand, because they lie flat. */
const PLAYED = 1.25;
/** From the middle of one stack to the next. */
const APART = 1.09;
/** How far apart cards lie in the draw pile. Any thicker, and a full pile covers a teammate's card. */
const PILED = 0.007;
/** The height of the digits on the pile. */
const DIGITS = 0.4;

const FLAT = new Matrix4().makeRotationX(-Math.PI / 2);

/** Something the size of a card, face up on the table. No two cards are quite in line. */
function lie(x: number, height: number, z: number, size: number, thickness = 1, seed?: number): Matrix4 {
  const random = seed === undefined ? () => 0.5 : seededRandom(seed);
  const jitter = (most: number): number => (random() * 2 - 1) * most * size;
  const position = new Vector3(x + jitter(0.012), TABLE_TOP + height, z + jitter(0.012));
  const turn = new Quaternion().setFromEuler(new Euler(0, jitter(0.025), 0));
  return new Matrix4().compose(position, turn, new Vector3(size, size, size)).multiply(FLAT).scale(new Vector3(1, 1, thickness));
}

/** Where a card of the draw pile lies in the scene. The lowest is number 1, and the next to be drawn is the number left. */
export const onPile = ({ card, pile }: Layout, number: number): Matrix4 =>
  lie(pile.x, (number - 0.5) * PILED * card, pile.z, card, PILED / CARD.thickness, number);

/** The middle of a stack, and the size of a card in the hand next to it. Six stacks are as wide as five, as the layouts leave no more room. */
function stackSpot({ card }: Layout, { suits }: Variant, suitIndex: number): { x: number; size: number } {
  const size = card * Math.min(1, (4 * APART + CARD.width * PLAYED) / ((suits.length - 1) * APART + CARD.width * PLAYED));
  return { x: (suitIndex - (suits.length - 1) / 2) * APART * size, size };
}

/** Where a played card lies in the scene. The first on its stack is number 1. */
export function onStack(layout: Layout, variant: Variant, suitIndex: number, number: number): Matrix4 {
  const { x, size } = stackSpot(layout, variant, suitIndex);
  const height = (number - 0.5) * CARD.thickness * PLAYED * size;
  return lie(x, height, layout.stacks, PLAYED * size, 1, 100 + suitIndex * 10 + number);
}

/** Light digits with a dark edge, that face the camera. Nothing hides them. */
function makeNumber(): { sprite: Sprite; write(text: string): void } {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [192, 160];
  const context = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false }));
  sprite.renderOrder = 1;
  sprite.layers.set(UNREFLECTED);
  let written = '';
  return {
    sprite,
    write(text) {
      if (text === written) return;
      written = text;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.font = '800 100px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineJoin = 'round';
      context.lineWidth = 17;
      context.strokeStyle = '#0a0d1c';
      context.fillStyle = '#fff3dc';
      context.strokeText(text, 96, 85);
      context.fillText(text, 96, 85);
      map.needsUpdate = true;
    },
  };
}

function setPlaces(mesh: InstancedMesh, places: Matrix4[]): void {
  places.forEach((place, i) => mesh.setMatrixAt(i, place));
  mesh.count = places.length;
  mesh.instanceMatrix.needsUpdate = true;
}

/** `cards` are the game's own, which the hands share. */
export function makeTablePieces(variant: Variant, cards: Cards): TablePieces {
  // "Throw It in a Hole" hides which stack a card went to, so there are none to show.
  const hole = variant.throwItInAHole ? { ...makeHole(), number: makeNumber() } : undefined;
  const suits = variant.throwItInAHole ? [] : variant.suits;
  const tops = suits.map(() => cards.make());
  const signs = suits.flatMap((_, suit) => (hasSign(variant, suit) ? [{ suit, ...makeStackSign(variant, suit) }] : []));

  // All cards that only show their back or their edge: the pile, and those under the top of a stack.
  const { geometry, material } = cards.make();
  const covered = new InstancedMesh(geometry, material, getTotalCardsInDeck(variant));
  covered.castShadow = covered.receiveShadow = true;
  covered.layers.set(UNREFLECTED);
  covered.layers.enable(ON_TABLE);

  // Marks a stack without cards, or the pile once it has run out.
  const outline = new RingGeometry(0.46, 0.5, 4, 1, Math.PI / 4).scale(CARD.width * Math.SQRT2, CARD.height * Math.SQRT2, 1);
  const pale = new MeshStandardNodeMaterial({ color: '#e2dccd', roughness: 0.7, emissive: '#e2dccd', emissiveIntensity: 0.2 });
  const empty = new InstancedMesh(outline, pale, suits.length + 1);

  // Darkens the wood round the rest, with a soft edge.
  const dark = new MeshBasicNodeMaterial({ color: '#000000', transparent: true, depthWrite: false });
  const out = uv().sub(0.5).abs();
  dark.opacityNode = smoothstep(0.48, 0.02, out.x).mul(smoothstep(0.42, 0.08, out.y));
  const shadows = new InstancedMesh(new PlaneGeometry(CARD.width * 2.1, CARD.height * 1.9), dark, suits.length + 1);

  for (const mesh of [empty, shadows]) mesh.layers.set(UNREFLECTED);
  // Their cards move, and Three.js would only work out once whether they are in view.
  for (const mesh of [covered, empty, shadows]) mesh.frustumCulled = false;

  const number = makeNumber();
  const group = new Group();
  group.add(...tops, ...signs.map((sign) => sign.group), covered, empty, shadows, number.sprite);
  if (hole) group.add(hole.mesh, hole.number.sprite);
  /** Writes how many cards are in a place. */
  const count = ({ sprite, write }: typeof number, cards: number, x: number, height: number, z: number, card: number): void => {
    write(`${cards}`);
    sprite.position.set(x, TABLE_TOP + height * card, z);
    // The digits are 72 of the picture's 160 pixels tall.
    sprite.scale.set((DIGITS * card * 192) / 72, (DIGITS * card * 160) / 72, 1);
  };
  let stacks: readonly (readonly number[])[] = [];
  return {
    group,
    show({ state, shown }, layout, leaving) {
      const { playStacks, cardsRemainingInTheDeck: left } = state;
      stacks = playStacks;
      const under = Array.from({ length: left }, (_, i) => onPile(layout, i + 1));
      const flat: Record<'empty' | 'used', Matrix4[]> = { empty: [], used: [] };
      const mark = (used: boolean, x: number, z: number, size: number) => flat[used ? 'used' : 'empty'].push(lie(x, 0.004, z, size));
      const { x, z } = layout.pile;
      mark(left > 0, x, z, layout.card);
      tops.forEach((top, suit) => {
        const stack = playStacks[suit]!.filter((order) => !leaving?.has(order));
        for (let i = 1; i < stack.length; i++) under.push(onStack(layout, variant, suit, i));
        onStack(layout, variant, suit, Math.max(1, stack.length)).decompose(top.position, top.quaternion, top.scale);
        mark(stack.length > 0, top.position.x, top.position.z, top.scale.x);
        top.visible = stack.length > 0;
        cards.show(top, shown[stack.at(-1)!]);
      });
      for (const { suit, group: sign, show } of signs) {
        const { x: middle, size } = stackSpot(layout, variant, suit);
        sign.position.set(middle, TABLE_TOP, layout.stacks);
        sign.scale.setScalar(size);
        // It changes once the card has landed.
        if (!playStacks[suit]!.some((order) => leaving?.has(order))) show(stackOrder(variant, state, shown, suit), layout.signs);
      }
      setPlaces(covered, under);
      setPlaces(empty, flat.empty);
      setPlaces(shadows, flat.used);
      count(number, left, x, left * PILED + 0.1, z, layout.card);
      hole?.place(layout);
      // How many were played, which everyone knows, and not how many of them worked.
      if (hole) count(hole.number, state.hole.filter((order) => !leaving?.has(order)).length, 0, 0.1, layout.stacks, layout.card);
    },
    find: (order) => tops[stacks.findIndex((stack) => stack.includes(order))],
    dispose() {
      for (const each of [...signs, ...(hole ? [hole] : [])]) each.dispose();
      for (const { material } of [number, ...(hole ? [hole.number] : [])].map(({ sprite }) => sprite)) {
        material.map!.dispose();
        material.dispose();
      }
      for (const part of [covered, empty, outline, pale, shadows, shadows.geometry, dark]) part.dispose();
    },
  };
}
