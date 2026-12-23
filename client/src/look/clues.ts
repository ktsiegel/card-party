import { CanvasTexture, type Camera, Color, Mesh, MeshBasicMaterial, type Object3D, Raycaster, Sprite, SpriteNodeMaterial, SRGBColorSpace, Vector2 } from 'three/webgpu';
import { float, vec3 } from 'three/tsl';
import { type Card, LIGHT } from './cards';
import { ON_TABLE, time, UNREFLECTED } from './shared';
import { SUIT_NAMES, SUITS } from './suits';

/** Clockwise from you, which is also the order of turns. */
export const PLAYERS = ['You', 'Sam', 'Maya', 'Alexandria'];
const COUNTS = ['no', 'one', 'two', 'three', 'four', 'five'];

/** The parts of hanabi-live's StateClue that the panel needs. `list` holds the cards touched, by their order in the deck. */
export type Clue = { giver: number; target: number; list: readonly number[] } & ({ type: 'color'; color: number } | { type: 'rank'; rank: number });

/** Likewise for GameState. Hands run from oldest to newest, and discards are in the order the discards panel shows them. */
export interface Game {
  hands: number[][];
  playStacks: number[][];
  discardStacks: number[][];
  clues: Clue[];
}

type Turn = ['play' | 'discard', order: number] | ['clue', target: number, value: Card[number]];

/** Plays out a game from its deck. Clues touch every matching card in the target's hand at that time. */
export function replay(deck: readonly Card[], turns: readonly Turn[], players = 4, handSize = 4): Game {
  const game: Game = {
    hands: Array.from({ length: players }, (_, player) => Array.from({ length: handSize }, (_, i) => player * handSize + i)),
    playStacks: SUIT_NAMES.map(() => []),
    discardStacks: SUIT_NAMES.map(() => []),
    clues: [],
  };
  let next = players * handSize;
  turns.forEach(([action, which, value], turn) => {
    const giver = turn % players;
    if (action === 'clue') {
      const list = game.hands[which]!.filter((order) => deck[order]!.includes(value));
      const clue = { giver, target: which, list };
      game.clues.push(typeof value === 'number' ? { ...clue, type: 'rank', rank: value } : { ...clue, type: 'color', color: SUIT_NAMES.indexOf(value) });
      return;
    }
    const hand = game.hands[giver]!;
    hand.splice(hand.indexOf(which), 1);
    if (next < deck.length) hand.push(next++);
    game[action === 'play' ? 'playStacks' : 'discardStacks'][SUIT_NAMES.indexOf(deck[which]![0])]!.push(which);
  });
  for (const stack of game.discardStacks) stack.sort((a, b) => deck[a]![1] - deck[b]![1]);
  return game;
}

/** The cards drawn so far in a sample game that leads to the hands, stacks and discards on the page. */
export const DECK = (
  'red 2,red 4,red 1,red 3,yellow 1,blue 1,green 1,blue 1,yellow 3,blue 4,green 2,purple 4,blue 5,red 4,purple 2,blue 2,green 1,' +
  'green 1,red 1,purple 1,yellow 1,purple 4,yellow 2,blue 1,purple 3,green 3,green 4,yellow 4,red 1,purple 1,red 2,blue 3,yellow 3'
).split(',').map((card) => [card.split(' ')[0], Number(card.split(' ')[1])] as Card);

export const TURNS: Turn[] = [
  ['clue', 1, 1], ['play', 4], ['discard', 9], ['clue', 0, 'red'],
  ['play', 2], ['discard', 5], ['clue', 1, 'green'], ['discard', 13],
  ['play', 0], ['clue', 3, 'blue'], ['discard', 8], ['clue', 2, 2],
  ['discard', 18], ['play', 7], ['clue', 1, 'purple'], ['discard', 14],
  ['play', 3], ['play', 19], ['play', 22], ['play', 15],
  ['clue', 3, 1], ['play', 16], ['discard', 17], ['clue', 0, 4],
  ['discard', 23], ['clue', 2, 3], ['clue', 0, 'yellow'], ['clue', 1, 4],
];

export type PickCard = (event: MouseEvent) => Object3D | undefined;

/** Finds the card under the pointer. Cards in the scene are the named objects on the table. */
export function cardPicker(cards: Object3D, camera: Camera, canvas: HTMLCanvasElement): PickCard {
  const raycaster = new Raycaster();
  raycaster.layers.set(ON_TABLE);
  const point = new Vector2();
  return (event) => {
    if (event.target !== canvas) return undefined;
    point.set((event.clientX / canvas.clientWidth) * 2 - 1, 1 - (event.clientY / canvas.clientHeight) * 2);
    raycaster.setFromCamera(point, camera);
    const hit = raycaster.intersectObject(cards)[0]?.object;
    return hit?.name ? hit : undefined;
  };
}

/** An arrow that bobs along its card's height. Hollow ones mark cards that have left the hand. */
function arrowMaterial(up: boolean, hollow: boolean): SpriteNodeMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  if (up) context.setTransform(1, 0, 0, -1, 0, 128);
  const arrow = new Path2D('M 46,12 H 82 V 58 H 112 L 64,116 L 16,58 H 46 Z');
  context.lineJoin = 'round';
  context.lineWidth = 20;
  context.strokeStyle = '#1a0d04';
  context.stroke(arrow);
  context.lineWidth = 8;
  context.fillStyle = hollow ? '#1a0d04' : '#ffd23e';
  context.strokeStyle = '#ffd23e';
  context.fill(arrow);
  context.stroke(arrow);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const material = new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  material.positionNode = vec3(0, still ? 0 : time.mul(5).sin().mul(float(0.04)), 0);
  return material;
}

/** Points at cards in the scene. Its marks are attached to the cards, so they need no work each frame. */
function makePointer(): { clear(): void; mark(card: Object3D, how: 'clued' | 'hovered'): void } {
  const bright = new MeshBasicMaterial({ color: new Color('#ffc83d').multiplyScalar(1.8) });
  const soft = new MeshBasicMaterial({ color: '#ffffff' });
  const [down, up, hollow] = [arrowMaterial(false, false), arrowMaterial(true, false), arrowMaterial(true, true)];
  const marks: { outline: Mesh; arrow: Sprite }[] = [];
  let used = 0;
  return {
    clear() {
      for (const { outline, arrow } of marks) outline.removeFromParent(), arrow.removeFromParent();
      used = 0;
    },
    mark(card, how) {
      const { outline, arrow } = (marks[used++] ??= { outline: new Mesh(), arrow: new Sprite() });
      const clued = how === 'clued';
      const played = card.name.startsWith('stack');
      // A slightly larger copy of the card inside it, so that only its rim shows.
      outline.geometry = (card as Mesh).geometry;
      outline.material = clued && !played ? bright : soft;
      const rim = 0.09;
      outline.geometry.computeBoundingBox();
      const { x, y } = outline.geometry.boundingBox!.max;
      outline.scale.set(1 + rim / 2 / x, 1 + rim / 2 / y, 0.5);
      card.add(outline);
      if (clued) {
        // Arrows for your cards and the stacks come from below, where they cover no card's face.
        const below = played || card.name.startsWith('hand 0');
        arrow.material = played ? hollow : below ? up : down;
        arrow.scale.setScalar(0.42);
        arrow.position.y = (y + 0.3) * (below ? -1 : 1);
        card.add(arrow);
      }
      outline.layers.set(UNREFLECTED);
      arrow.layers.set(UNREFLECTED);
    },
  };
}

function describe(clue: Clue): string {
  const { giver, target, list } = clue;
  const many = list.length === 1 ? '' : 's';
  const what = clue.type === 'color' ? `${SUIT_NAMES[clue.color]} card${many}` : `${clue.rank}${many}`;
  return `${PLAYERS[giver]} told ${target === 0 ? 'you' : PLAYERS[target]}: ${COUNTS[list.length]} ${what}`;
}

function makeRow(clue: Clue, index: number): HTMLLIElement {
  const row = document.createElement('li');
  const suit = clue.type === 'color' ? SUIT_NAMES[clue.color]! : undefined;
  const value = suit ? `<svg viewBox="-75 -75 150 150" style="background: ${LIGHT[suit][0]}"><path d="${SUITS[suit].symbol}"/></svg>` : `<b>${(clue as { rank: number }).rank}</b>`;
  row.innerHTML = `<button type="button"><small>${index + 1}</small><span class="player"></span>→<span class="player"></span>${value}<small>×${clue.list.length}</small></button>`;
  // Names come from other players, so they must never be read as HTML.
  row.querySelectorAll('.player').forEach((name, i) => (name.textContent = PLAYERS[i ? clue.target : clue.giver]!));
  row.firstElementChild!.setAttribute('aria-label', describe(clue));
  return row;
}

/**
 * Lists the clues given. Hovering or focusing one points at the cards it touched, wherever they are now,
 * and hovering a card lists only the clues that touched it. By touch, a tap does the same until the next.
 *
 * Cards in the scene are found by name: "hand 0 2" is your third oldest card, and "stack 1" the second stack.
 */
export function showClues(panel: HTMLElement, discards: HTMLElement, game: Game, cards: Object3D, pickCard: PickCard): void {
  const toggle = panel.querySelector('button')!;
  const status = panel.querySelector('p')!;
  const list = panel.querySelector('ol')!;
  const rows = game.clues.map(makeRow);
  list.append(...rows);

  type Place = Object3D | Element | undefined;
  /** What to show for each thing on the page: a clue, or the order of a card. */
  const targets = new Map<Place, Clue | number>(rows.map((row, i) => [row, game.clues[i]!]));
  const places = new Map<number, Place>();
  const place = (order: number, at: Place): void => {
    places.set(order, at);
    // The last card put on a stack is the one that shows.
    targets.set(at, order);
  };
  game.hands.forEach((hand, player) => hand.forEach((order, i) => place(order, cards.getObjectByName(`hand ${player} ${i}`))));
  game.playStacks.forEach((stack, i) => stack.forEach((order) => place(order, cards.getObjectByName(`stack ${i}`))));
  const faces = discards.querySelectorAll('canvas');
  game.discardStacks.flat().forEach((order, i) => place(order, faces[i]));
  targets.delete(undefined);

  const pointer = makePointer();
  const mark = (at: Place, how: 'clued' | 'hovered'): void => {
    if (at instanceof Element) at.classList.add(how);
    else if (at) pointer.mark(at, how);
  };

  let hovered: Clue | number | undefined;
  /** Focused or tapped, so it stays when nothing is hovered. */
  let held: Clue | number | undefined;
  let shown: Clue | number | undefined;
  let scroll = 0;
  function show(): void {
    const target = hovered ?? held;
    if (target === shown) return;
    const wasCard = typeof shown === 'number';
    const isCard = typeof target === 'number';
    shown = target;

    pointer.clear();
    for (const face of faces) face.classList.remove('clued', 'hovered');
    if (isCard) mark(places.get(target), 'hovered');
    // Several of a clue's cards can be on the same stack by now.
    else if (target) for (const at of new Set(target.list.map((order) => places.get(order)))) mark(at, 'clued');

    if (isCard && !wasCard) {
      scroll = list.scrollTop;
      list.style.minHeight = `${list.offsetHeight}px`;
    }
    rows.forEach((row, i) => {
      row.classList.toggle('pointing', game.clues[i] === target);
      row.hidden = isCard && !game.clues[i]!.list.includes(target);
    });
    panel.classList.toggle('on-card', isCard);
    const count = rows.filter((row) => !row.hidden).length;
    status.textContent = !isCard ? '' : count === 0 ? 'No clues on this card yet' : `${count} clue${count === 1 ? '' : 's'} on this card`;
    if (wasCard && !isCard) {
      list.style.minHeight = '';
      list.scrollTop = scroll;
    }
  }

  const targetOf = (event: MouseEvent) => {
    const element = event.target as Element;
    return targets.get(element.closest('li') ?? pickCard(event) ?? element);
  };

  let moved: PointerEvent | undefined;
  let leaving = 0;
  function hover(): void {
    const target = targetOf(moved!);
    moved = undefined;
    clearTimeout(leaving);
    const leave = (): void => {
      hovered = target;
      show();
    };
    // Crossing the gap between two cards shouldn't flash the full list.
    if (target === undefined && typeof hovered === 'number') leaving = setTimeout(leave, 150);
    else leave();
  }
  const onMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    if (!moved) requestAnimationFrame(hover);
    moved = event;
  };
  addEventListener('pointermove', onMove);
  document.documentElement.addEventListener('pointerleave', onMove);

  let tapping = false;
  addEventListener('pointerdown', (event) => (tapping = event.pointerType !== 'mouse'), true);
  addEventListener('click', (event) => {
    // Pressing Enter also clicks, but focus is already pointing.
    if (!tapping || event.detail === 0) return;
    const target = targetOf(event);
    held = target === held ? undefined : target;
    show();
  });
  list.addEventListener('focusin', (event) => {
    const button = event.target as Element;
    if (!button.matches(':focus-visible')) return;
    held = targets.get(button.closest('li')!);
    show();
  });
  list.addEventListener('focusout', () => {
    held = undefined;
    show();
  });

  const fold = (folded: boolean): void => {
    panel.classList.toggle('folded', folded);
    toggle.setAttribute('aria-expanded', String(!folded));
    list.scrollTop = list.scrollHeight;
  };
  toggle.addEventListener('click', () => fold(!panel.classList.contains('folded')));
  // On narrow windows the panel goes below the discards, however many rows they take.
  new ResizeObserver(() => panel.style.setProperty('--discards', `${discards.getBoundingClientRect().bottom}px`)).observe(discards);
  panel.hidden = false;
  fold(matchMedia('(max-width: 600px)').matches);
}
