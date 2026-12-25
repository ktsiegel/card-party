// The clue history, over the picture: every clue given, and those of one card or player. The turns point at their cards here too. index.html has its elements, and style.css its style.

import { getCardName, getClueName, type StateClue } from '@hanabi-live/game';
import type { CardNotes } from './card-notes.ts';
import { type Connection, type Game, isYou } from './connection.ts';
import { element, isolate } from './element.ts';
import { clueIcon, player, sortedDiscards, watchEnd } from './panels.ts';
import type { Hands } from './scene/hands.ts';
import type { Pointer } from './scene/pointer.ts';

/** How far from a card a finger may land, in CSS pixels. */
const REACH = 24;
/** Crossing the gap between two cards takes less than this, in milliseconds. */
const GAP = 150;

/**
 * What someone points at: a card, by its order in the deck, a player, by their seat, a clue, by its place in the history,
 * or a turn, by its place in the log.
 */
interface Target {
  card?: number | undefined;
  player?: number | undefined;
  clue?: number | undefined;
  turn?: number | undefined;
}

/** The players in the picture, by their seats. */
export interface People {
  /** Who is at a point of the page, in CSS pixels, or whose name is no further than `reach`. */
  at(x: number, y: number, reach: number): number | undefined;
  /** Makes the name of a player blue, or nobody's. */
  highlight(player: number | undefined): void;
  /** Shows how long it has been a player's turn so far, or nobody's. */
  time(player: number | undefined): void;
}

/** Before a player's seat, in the values of the options. Those of cards are only their order. */
const PLAYER = 'player ';

/**
 * Lists the clues of the current game. Pointing at a clue marks the cards it touched, wherever they are now. Pointing at
 * a turn marks the cards of its clue, or the one that was played or discarded. Pointing
 * at a card leaves only the clues that its hand got while it was there. Those that touched it stand out, but the others say
 * something about it too. Pointing at one of your own cards also shows its note.
 *
 * A click or a tap filters the clues until the next, or until Escape: on a card, to those that touched it, and on a
 * player, to those that they were given. Pointing at a player, or a tap, also shows the time of their turns. One of your own cards then also gets a button to write its note.
 *
 * Holding the mouse button or a finger down on a teammate's card shows what they know about their whole hand.
 *
 * It listens to the whole page, but acts only on `canvas`, on clues, on turns and on discards. Call it after `showPanels`,
 * which draws the discards and the turns that this marks.
 */
export function showClues(
  connection: Pick<Connection, 'view' | 'subscribe'>,
  panel: HTMLDetailsElement,
  turns: HTMLElement,
  discards: HTMLElement,
  canvas: HTMLElement,
  pointer: Pointer,
  empathize: Hands['empathize'],
  people: People,
  notes: CardNotes,
): void {
  const list = panel.querySelector('ol')!;
  const [back, next] = panel.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  const choice = panel.querySelector('select')!;
  const status = panel.querySelector('p')!;
  const clear = panel.querySelector<HTMLButtonElement>('.clear')!;
  let game: Game | undefined;
  /** Under the mouse, or a clue or turn that has the keyboard's focus. */
  let hovered: Target | undefined;
  /** A clue or a turn can be held together with the card or the player whose clues are listed. */
  let held: Target = {};
  /** The player under the mouse, by their seat. */
  let over: number | undefined;
  /** A card that was just let go. The mouse is still on it, which would list its clues again. */
  let dismissed: number | undefined;
  /** The option for the card or the player whose clues are listed, or '', and how the whole list was before. */
  let listed = '';
  let whole: { open: boolean; top: number; atNewest: boolean } = { open: false, top: 0, atNewest: false };
  const isAtNewest = watchEnd(panel);

  function show(): void {
    const clues = game?.state.clues ?? [];
    const card = hovered?.card ?? held.card;
    /** Clicked, so that only the clues that touched it are left. */
    const picked = card !== undefined && card === held.card;
    const target = card === undefined ? held.player : undefined;
    const option = target !== undefined ? `${PLAYER}${target}` : `${card ?? ''}`;
    const { clue, turn } = hovered ?? held;
    const [orders, how]: [readonly number[], 'clued' | 'picked'] =
      clue !== undefined ? [clues[clue]!.list, 'clued']
      : turn !== undefined ? [turnCards(game!, turn), 'clued']
      : card !== undefined ? [[card], 'picked']
      : [[], 'clued'];
    pointer.look(orders, how);
    notes.show(how === 'picked' ? card : undefined, card !== undefined && card === held.card);
    for (const face of discards.querySelectorAll('canvas')) {
      const marked = orders.includes(Number(face.dataset.order));
      for (const name of ['clued', 'picked'] as const) {
        face.classList.toggle(name, marked && name === how);
      }
    }

    for (const row of turns.querySelectorAll('button')) {
      row.setAttribute('aria-pressed', `${Number(row.dataset.turn) === (turn ?? (game?.past ? lastTurn(game) : undefined))}`);
    }

    // What is below the list stays where it is while someone passes over the cards.
    const [height, withTurns] = [panel.offsetHeight, panel.parentElement!.offsetHeight];
    people.highlight(held.player);
    people.time(over ?? held.player);
    clear.hidden = held.card === undefined && held.player === undefined;

    if (option && option !== listed) {
      if (!listed) {
        whole = { open: panel.open, top: panel.scrollTop, atNewest: isAtNewest() };
      }
      panel.open = true;
    }
    let [touching, count] = [0, 0];
    clues.forEach(({ list: touched, negativeList: others, target: receiver }, i) => {
      const row = list.children[i] as HTMLElement;
      const touches = (touched as readonly number[]).includes(card!);
      row.classList.toggle('touches', touches);
      row.hidden =
        target !== undefined ? receiver !== target
        : card !== undefined && !touches && (picked || !(others as readonly number[]).includes(card));
      row.firstElementChild!.setAttribute('aria-pressed', `${i === clue}`);
      touching += Number(touches);
      count += Number(!row.hidden);
    });
    list.classList.toggle('filtered', !!option);
    list.classList.toggle('one', card !== undefined && !picked);
    if (option && !listed) {
      // In small windows it takes the place of the turns too.
      panel.style.minHeight = `${turns.offsetHeight ? height : withTurns}px`;
    }
    choice.value = option;
    const name = target === undefined ? '' : isYou(game!, target) ? 'you' : isolate(game!.players[target]!);
    status.classList.toggle('player', target !== undefined);
    status.textContent =
      target !== undefined ? (count ? `Clues given to ${name}: ${count}` : `No clues given to ${name} yet`)
      : card === undefined ? ''
      : picked ? (count ? `Clues that touched this card: ${count}` : 'No clues have touched this card')
      : count ? `Clues that touched this card: ${touching} of ${count}`
      : 'No clues while this card was in hand';
    if (option !== listed) {
      if (!option) {
        panel.open = whole.open;
        panel.style.minHeight = '';
      }
      const toNewest = option ? target !== undefined : whole.atNewest;
      panel.scrollTop = toNewest ? panel.scrollHeight : option ? 0 : whole.top;
      listed = option;
    }
  }

  function update(): void {
    const { game: now } = connection.view();
    if (now === game) {
      return;
    }
    const newGame = now?.metadata !== game?.metadata;
    // Someone reading older clues stays where they are.
    const atNewest = isAtNewest();
    if (newGame) {
      [hovered, held, over, dismissed] = [undefined, {}, undefined, undefined];
      show(); // While the clues of the last game are still there.
      list.replaceChildren();
      // Someone who looks back at a turn sees its cards marked.
      if (now?.past) held = { turn: lastTurn(now) };
    }
    game = now;
    panel.hidden = !now;
    if (now) {
      const names = cardNames(now);
      // Rows stay, so that they keep the keyboard's focus.
      now.state.clues.forEach((clue, i) => {
        const row = list.children[i] ?? list.appendChild(clueRow(clue, i, now));
        row.firstElementChild!.setAttribute('aria-label', describe(clue, now, names));
      });
      const seats = now.players.map((_, i) => (now.seat + i) % now.players.length);
      const options = [
        ...seats.map((seat) => [`${PLAYER}${seat}`, `Clues to ${isYou(now, seat) ? 'you' : isolate(now.players[seat]!)}`] as const),
        ...[...names].map(([order, name]) => [`${order}`, name] as const),
      ].map(([value, name]) => {
        const option = element('option', name) as HTMLOptionElement;
        option.value = value;
        return option;
      });
      choice.replaceChildren(choice.firstElementChild!, ...options);
    }
    show();
    if (newGame || atNewest) {
      scrollToNewest();
    }
  }
  const scrollToNewest = () => {
    if (!listed || listed.startsWith(PLAYER)) {
      panel.scrollTop = panel.scrollHeight;
    }
  };

  const targetOf = (event: PointerEvent | MouseEvent, reach: number): Target | undefined => {
    const { clue, turn, order } = (event.target as Element).closest<HTMLElement>('[data-clue], [data-turn], [data-order]')?.dataset ?? {};
    if (clue) return { clue: Number(clue) };
    if (turn) return { turn: Number(turn) };
    if (order) return { card: Number(order) };
    if (event.target !== canvas || !game) {
      return undefined;
    }
    // Of a stack, only the last card can be seen.
    const { hands, playStacks } = game.state;
    const seen = [...hands.flat(), ...playStacks.flatMap((stack) => stack.at(-1) ?? [])];
    const card = pointer.at(seen, event.clientX, event.clientY, reach);
    if (card !== undefined) return { card };
    const player = people.at(event.clientX, event.clientY, reach);
    return player === undefined ? undefined : { player };
  };

  let leaving: ReturnType<typeof setTimeout> | undefined;
  function change(nowHovered: Target | undefined, nowHeld = held): void {
    clearTimeout(leaving);
    leaving = undefined;
    [hovered, held] = [nowHovered, nowHeld];
    show();
  }
  function hover(under: Target | undefined): void {
    if (under?.player !== over) {
      over = under?.player;
      people.time(over ?? held.player);
    }
    if (dismissed !== undefined && under?.card !== dismissed) {
      dismissed = undefined;
      show();
    }
    // Only a click does more with a player.
    const target = under?.player !== undefined || (under && under.card === dismissed && dismissed !== undefined) ? undefined : under;
    if (!target && hovered?.card !== undefined) {
      // Otherwise the whole list would flash between two cards.
      leaving ??= setTimeout(change, GAP, undefined);
    } else if (leaving !== undefined || target?.card !== hovered?.card || target?.clue !== hovered?.clue || target?.turn !== hovered?.turn) {
      change(target);
    }
  }
  const filter = (): Target => ({ card: held.card, player: held.player });
  const hold = (target: Target) => {
    change(undefined, target);
    discards.querySelector('.clued, .picked')?.scrollIntoView({ block: 'nearest' });
  };

  addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') {
      const target = targetOf(event, 0);
      if (canvas.style.cursor !== 'grab') { // A card that can be dragged, see card-drag.ts.
        canvas.style.cursor = event.target === canvas && target ? 'pointer' : '';
      }
      hover(target);
    }
  });
  document.documentElement.addEventListener('pointerleave', () => hover(undefined));
  addEventListener('pointerdown', (event) => {
    // A second finger is there to zoom.
    const pressed = event.isPrimary && event.button === 0;
    empathize(pressed ? targetOf(event, event.pointerType === 'mouse' ? 0 : REACH)?.card : undefined);
  });
  // The last is for a button that is let go in another window.
  for (const end of ['pointerup', 'pointercancel', 'blur']) addEventListener(end, () => empathize());
  // On an iPhone or iPad, a tap makes a click only on an element with a listener of its own.
  for (const tapped of [canvas, discards]) {
    tapped.addEventListener('click', () => {});
  }
  addEventListener('click', (event) => {
    const mouse = (event as PointerEvent).pointerType === 'mouse';
    const target = targetOf(event, mouse ? 0 : REACH);
    if (target?.clue !== undefined) {
      hold({ ...filter(), clue: target.clue === held.clue ? undefined : target.clue });
    } else if (target?.turn !== undefined) {
      hold({ ...filter(), turn: target.turn === held.turn ? undefined : target.turn });
    } else if (target) {
      const again = target.card === held.card && target.player === held.player && held.clue === undefined && held.turn === undefined;
      hold(again ? {} : target);
      if (again) {
        dismissed = target.card;
        if (mouse) notes.show(dismissed, false); // The mouse is still on it.
      }
    } else if (!panel.contains(event.target as Element)) {
      hold({}); // Also in the panel for giving a clue, whose cards the pointer shows only while nothing is looked up.
    } else if (listed && (event.target as Element).closest('summary')) {
      event.preventDefault(); // Back to the whole list, as it was.
      hold({});
    }
  });
  addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') {
      hold({});
    }
  });
  for (const rows of [panel, turns]) {
    rows.addEventListener('focusin', ({ target }) => {
      const { clue, turn } = (target as HTMLElement).dataset;
      if ((clue ?? turn) && (target as Element).matches(':focus-visible')) {
        hover(clue ? { clue: Number(clue) } : { turn: Number(turn) });
      }
    });
    rows.addEventListener('focusout', () => {
      // A clue also loses the focus when the mouse is on a card that it isn't listed for.
      if (hovered?.clue !== undefined || hovered?.turn !== undefined) {
        hover(undefined);
      }
    });
  }

  // The first option is all clues.
  const pick = (value: string) =>
    hold(value.startsWith(PLAYER) ? { player: Number(value.slice(PLAYER.length)) } : value ? { card: Number(value) } : {});
  const step = (by: number) => {
    const { options, selectedIndex } = choice;
    pick(options[(selectedIndex + by + options.length) % options.length]!.value);
  };
  choice.addEventListener('change', () => pick(choice.value));
  back.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  clear.addEventListener('click', () => hold({}));

  panel.addEventListener('toggle', scrollToNewest);
  connection.subscribe(update);
  update();
}

/** The cards that a clue touched, or the one that was played or discarded. */
function turnCards({ state }: Game, turn: number): readonly number[] {
  const entry = state.log[turn];
  if (entry?.type === 'clue') return entry.action.orders;
  return entry?.type === 'play' || entry?.type === 'discard' ? [entry.action.order] : [];
}

/** The latest turn, by its place in the log, which also has the end of the game. */
const lastTurn = ({ state }: Game): number => state.log.findLastIndex(({ type }) => type === 'clue' || type === 'play' || type === 'discard');

function clueRow(clue: StateClue, index: number, game: Game): HTMLElement {
  const button = element(
    'button',
    element('small', `${index + 1}`),
    player(clue.giver, game, 'You'),
    '→',
    player(clue.target, game, 'You'),
    clueIcon(clue, game),
    element('small', `×${clue.list.length}`),
  );
  button.setAttribute('type', 'button');
  button.dataset.clue = `${index}`;
  return element('li', button);
}

/** Such as "Ana told you Red, 2 cards: Your card 1, Discarded: Red 3". */
function describe(clue: StateClue, game: Game, names: ReadonlyMap<number, string>): string {
  const { players, variant } = game;
  const [giver, target] = [clue.giver, clue.target].map((who) => (isYou(game, who) ? 'you' : isolate(players[who]!)));
  const cards = clue.list.map((order) => names.get(order));
  const count = `${cards.length || 'no'} ${cards.length === 1 ? 'card' : 'cards'}`;
  return `${giver === 'you' ? 'You' : giver} told ${target} ${getClueName(clue, variant)}, ${count}${cards.length ? ': ' : ''}${cards.join(', ')}`;
}

/** Every card that isn't in the draw pile, from left to right in each hand as you see it. Unseen cards have no more than a place. */
export function cardNames(game: Game): Map<number, string> {
  const { state, seat, players, shown, variant } = game;
  const face = (order: number) => shown[order] && getCardName(shown[order].suitIndex, shown[order].rank, variant);
  const names = new Map<number, string>();
  players.forEach((_, i) => {
    const holder = (seat + i) % players.length;
    const hand: readonly number[] = state.hands[holder]!;
    // The newest card is on its holder's right.
    (i === 0 ? hand : hand.toReversed()).forEach((order, place) => {
      const name = isYou(game, holder) ? `Your card ${place + 1}` : `${isolate(players[holder]!)}’s card ${place + 1}: ${face(order)}`;
      names.set(order, name);
    });
  });
  for (const order of state.playStacks.flat()) {
    names.set(order, `Played: ${face(order)}`);
  }
  // "Throw It in a Hole" doesn't say whether a play failed, nor which card of your own it was.
  for (const order of state.hole) {
    names.set(order, `In the hole: ${face(order) ?? 'unknown'}`);
  }
  for (const order of sortedDiscards(game).flat()) {
    names.set(order, `Discarded: ${face(order)}`);
  }
  return names;
}
