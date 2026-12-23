import { CanvasTexture, type Camera, Color, Mesh, MeshBasicMaterial, type Object3D, Raycaster, Sprite, SpriteNodeMaterial, SRGBColorSpace, Vector2 } from 'three/webgpu';
import { float, vec3 } from 'three/tsl';
import { type Card, LIGHT } from './cards';
import { ON_TABLE, time, UNREFLECTED } from './shared';
import { SUIT_NAMES, SUITS } from './suits';

/** Clockwise from you, which is also the order of turns. */
export const PLAYERS = ['You', 'Varun', 'Maya', 'Alexandria', 'Jo'];
/** Windows with room for only one open panel at a time. Matches look.html. */
export const CRAMPED = '(max-width: 780px), (max-height: 500px), (max-width: 1150px) and (orientation: landscape)';
const COUNTS = ['no', 'one', 'two', 'three', 'four', 'five'];

/** The parts of hanabi-live's StateClue that the panel needs. `list` holds the cards touched, by their order in the deck. */
export type Clue = { giver: number; target: number; list: readonly number[] } & ({ type: 'color'; color: number } | { type: 'rank'; rank: number });

/** Likewise for GameState. Hands run from oldest to newest, and discards are in the order the discards panel shows them. */
export interface Game {
  hands: number[][];
  playStacks: number[][];
  discardStacks: number[][];
  clues: Clue[];
  /** Clues left to give, at most 8. */
  clueTokens: number;
  /** How many turns have been taken. The players take them in order, starting with you. */
  turn: number;
  /** How many cards have been drawn from the deck. */
  drawn: number;
}

/** A clue as a player gives it. `value` is the number, or the suit's place in SUIT_NAMES. */
export interface ClueChoice {
  type: Clue['type'];
  target: number;
  value: number;
}

/** Works out what a clue touches: every matching card in the target's hand. */
export function makeClue(game: Game, deck: readonly Card[], giver: number, { type, target, value }: ClueChoice): Clue {
  const touches = (order: number) => (type === 'color' ? deck[order]![0] === SUIT_NAMES[value] : deck[order]![1] === value);
  const clue = { giver, target, list: game.hands[target]!.filter(touches) };
  return type === 'color' ? { ...clue, type, color: value } : { ...clue, type, rank: value };
}

/** What a player can do with their turn: give a clue, or play or discard one of their cards. */
export type Action = ClueChoice | { type: 'play' | 'discard'; order: number };

export const MOST_CLUES = 8;

/** The game after the current player's one action, or undefined if the rules don't allow it. */
export function takeTurn(game: Game, deck: readonly Card[], action: Action): Game | undefined {
  const player = game.turn % game.hands.length;
  const turn = game.turn + 1;
  if ('target' in action) {
    const clue = makeClue(game, deck, player, action);
    if (game.clueTokens === 0 || clue.target === player || clue.list.length === 0) return undefined;
    return { ...game, turn, clues: [...game.clues, clue], clueTokens: game.clueTokens - 1 };
  }
  const { type, order } = action;
  if (!game.hands[player]!.includes(order) || (type === 'discard' && game.clueTokens === MOST_CLUES)) return undefined;
  const [suit, rank] = deck[order]!;
  const index = SUIT_NAMES.indexOf(suit);
  const fits = type === 'play' && game.playStacks[index]!.length === rank - 1;
  const pile = fits ? 'playStacks' : 'discardStacks';
  const hand = game.hands[player]!.filter((other) => other !== order);
  if (game.drawn < deck.length) hand.push(game.drawn);
  const refund = type === 'discard' || (fits && rank === 5) ? 1 : 0;
  return {
    ...game,
    turn,
    hands: game.hands.with(player, hand),
    [pile]: game[pile].with(index, [...game[pile][index]!, order].sort((a, b) => deck[a]![1] - deck[b]![1])),
    clueTokens: Math.min(MOST_CLUES, game.clueTokens + refund),
    drawn: Math.min(deck.length, game.drawn + 1),
  };
}

type Turn = ['play' | 'discard', order: number] | ['clue', target: number, value: Card[number]];

/** Plays out a game from its deck. */
export function replay(deck: readonly Card[], turns: readonly Turn[], players = 4, handSize = 4): Game {
  const start: Game = {
    hands: Array.from({ length: players }, (_, player) => Array.from({ length: handSize }, (_, i) => player * handSize + i)),
    playStacks: SUIT_NAMES.map(() => []),
    discardStacks: SUIT_NAMES.map(() => []),
    clues: [],
    clueTokens: MOST_CLUES,
    turn: 0,
    drawn: players * handSize,
  };
  return turns.reduce((game, [type, which, value]) => {
    const action: Action =
      type !== 'clue' ? { type, order: which }
      : typeof value === 'number' ? { type: 'rank', target: which, value }
      : { type: 'color', target: which, value: SUIT_NAMES.indexOf(value) };
    const next = takeTurn(game, deck, action);
    if (!next) throw new Error(`Turn ${game.turn} breaks the rules`);
    return next;
  }, start);
}

/** A whole deck, in the order it is drawn. After TURNS it leads to the hands, stacks and discards of the look test. */
export const DECK = (
  'red 2,red 4,red 1,red 3,yellow 1,blue 1,green 1,blue 1,yellow 3,blue 4,green 2,purple 4,blue 5,red 4,purple 2,blue 2,green 1,' +
  'green 1,red 1,purple 1,yellow 1,purple 4,yellow 2,blue 1,purple 3,green 3,green 4,yellow 4,red 1,purple 1,red 2,blue 3,yellow 3,' +
  'yellow 5,green 4,blue 4,purple 1,blue 2,yellow 4,yellow 2,red 3,purple 3,' +
  'purple 2,yellow 1,purple 5,green 2,blue 3,red 5,green 5,green 3'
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

/** Such as "two 3s" or "no red cards". */
export function describeCards(clue: Clue): string {
  const count = clue.list.length;
  return `${COUNTS[count]} ${clue.type === 'color' ? `${SUIT_NAMES[clue.color]} card` : clue.rank}${count === 1 ? '' : 's'}`;
}

export function describe(clue: Clue): string {
  return `${PLAYERS[clue.giver]} told ${clue.target === 0 ? 'you' : PLAYERS[clue.target]}: ${describeCards(clue)}`;
}

/** A suit's symbol on its color. */
export function suitIcon(color: number): string {
  const suit = SUIT_NAMES[color]!;
  return `<svg viewBox="-75 -75 150 150" style="background: ${LIGHT[suit][0]}" aria-hidden="true"><path d="${SUITS[suit].symbol}"/></svg>`;
}

function makeRow(clue: Clue, index: number): HTMLLIElement {
  const row = document.createElement('li');
  const value = clue.type === 'color' ? suitIcon(clue.color) : `<b>${clue.rank}</b>`;
  row.innerHTML = `<button type="button"><small>${index + 1}</small><span class="player"></span>→<span class="player"></span>${value}<small>×${clue.list.length}</small></button>`;
  // Names come from other players, so they must never be read as HTML.
  row.querySelectorAll('.player').forEach((name, i) => (name.textContent = PLAYERS[i ? clue.target : clue.giver]!));
  row.firstElementChild!.setAttribute('aria-label', describe(clue));
  return row;
}

export interface ClueHistory {
  /** Shows the game as it is now. */
  update(game: Game): void;
  /** Points at a clue's cards when nothing else is pointed at, until the next call or for some milliseconds. */
  preview(clue: Clue | undefined, duration?: number): void;
  /** Shows one card's clues while nothing is hovered, or stops showing them. */
  look(order: number, on: boolean): void;
  /** Called as the mouse moves, with the card under it. */
  onHover: (event: MouseEvent, order?: number) => void;
  fold(folded: boolean): void;
}

/**
 * Lists the clues given. Hovering or focusing one points at the cards it touched, wherever they are now,
 * and hovering a card lists only the clues that touched it. By touch, a tap does the same until the next.
 *
 * Cards in the scene are found by name: "hand 0 2" is your third oldest card, and "stack 1" the second stack.
 */
export function showClues(panel: HTMLElement, discards: HTMLElement, cards: Object3D, pickCard: PickCard): ClueHistory {
  const toggle = panel.querySelector('button')!;
  const status = panel.querySelector('p')!;
  const list = panel.querySelector('ol')!;
  let faces = discards.querySelectorAll('canvas');
  let clues: Clue[] = [];
  let rows: HTMLLIElement[] = [];

  type Place = Object3D | Element | undefined;
  /** What to show for each thing on the page: a clue, or the order of a card. */
  const targets = new Map<Place, Clue | number>();
  const places = new Map<number, Place>();
  const place = (order: number, at: Place): void => {
    places.set(order, at);
    // The last card put on a stack is the one that shows.
    targets.set(at, order);
  };

  const pointer = makePointer();
  const mark = (at: Place, how: 'clued' | 'hovered'): void => {
    if (at instanceof Element) at.classList.add(how);
    else if (at) pointer.mark(at, how);
  };

  let hovered: Clue | number | undefined;
  /** Focused or tapped, so it stays when nothing is hovered. */
  let held: Clue | number | undefined;
  let previewed: Clue | undefined;
  let shown: Clue | number | undefined;
  let scroll = 0;
  function show(): void {
    const target = hovered ?? held ?? previewed;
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
      row.classList.toggle('pointing', clues[i] === target);
      row.hidden = isCard && !clues[i]!.list.includes(target);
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
    history.onHover(moved!, typeof target === 'number' ? target : undefined);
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
  // On narrow windows the panels go below the discards, however many rows they take.
  new ResizeObserver(() => document.documentElement.style.setProperty('--discards', `${discards.getBoundingClientRect().bottom}px`)).observe(discards);
  panel.hidden = false;
  fold(matchMedia(CRAMPED).matches);

  let previewing = 0;
  const history: ClueHistory = {
    update(game) {
      hovered = held = previewed = undefined;
      show();
      clues = game.clues;
      faces = discards.querySelectorAll('canvas');
      rows = clues.map(makeRow);
      list.replaceChildren(...rows);
      list.scrollTop = list.scrollHeight;
      targets.clear();
      places.clear();
      rows.forEach((row, i) => targets.set(row, clues[i]!));
      game.hands.forEach((hand, player) => hand.forEach((order, i) => place(order, cards.getObjectByName(`hand ${player} ${i}`))));
      game.playStacks.forEach((stack, i) => stack.forEach((order) => place(order, cards.getObjectByName(`stack ${i}`))));
      game.discardStacks.flat().forEach((order, i) => place(order, faces[i]));
      targets.delete(undefined);
    },
    preview(clue, duration) {
      clearTimeout(previewing);
      previewed = clue;
      show();
      if (duration) previewing = setTimeout(() => history.preview(undefined), duration);
    },
    look(order, on) {
      if (on) held = order;
      else if (held === order) held = undefined;
      show();
    },
    onHover() {},
    fold,
  };
  return history;
}
