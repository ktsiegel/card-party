// The clue history, over the picture: every clue given, and the clues of one card. The turns point at their cards here too. index.html has its elements, and style.css its style.

import { getCardName, getClueName, type StateClue } from '@hanabi-live/game';
import { type Connection, type Game, isYou } from './connection.ts';
import { element, isolate } from './element.ts';
import { clueIcon, player, sortedDiscards, watchEnd } from './panels.ts';
import type { Hands } from './scene/hands.ts';
import type { Pointer } from './scene/pointer.ts';

/** How far from a card a finger may land, in CSS pixels. */
const REACH = 24;
/** Crossing the gap between two cards takes less than this, in milliseconds. */
const GAP = 150;

/** What someone points at: a card, by its order in the deck, a clue, by its place in the history, or a turn, by its place in the log. */
interface Target {
  card?: number | undefined;
  clue?: number | undefined;
  turn?: number | undefined;
}

/**
 * Lists the clues of the current game. Pointing at a clue marks the cards it touched, wherever they are now. Pointing at
 * a turn marks the cards of its clue, or the one that was played or discarded. Pointing
 * at a card leaves only the clues that its hand got while it was there. Those that touched it stand out, but the others say
 * something about it too. A click or a tap keeps that until the next, or until Escape.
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
): void {
  const list = panel.querySelector('ol')!;
  const [back, next] = panel.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  const choice = panel.querySelector('select')!;
  const status = panel.querySelector('p')!;
  let game: Game | undefined;
  /** Under the mouse, or a clue or turn that has the keyboard's focus. */
  let hovered: Target | undefined;
  /** A clue or a turn can be held together with the card whose clues are listed. */
  let held: Target = {};
  /** The card whose clues are listed, and how the whole list was before. */
  let listed: number | undefined;
  let whole: { open: boolean; top: number; atNewest: boolean } = { open: false, top: 0, atNewest: false };
  const isAtNewest = watchEnd(panel);

  function show(): void {
    const clues = game?.state.clues ?? [];
    const card = hovered?.card ?? held.card;
    const { clue, turn } = hovered ?? held;
    const [orders, how]: [readonly number[], 'clued' | 'picked'] =
      clue !== undefined ? [clues[clue]!.list, 'clued']
      : turn !== undefined ? [turnCards(game!, turn), 'clued']
      : card !== undefined ? [[card], 'picked']
      : [[], 'clued'];
    pointer.look(orders, how);
    for (const face of discards.querySelectorAll('canvas')) {
      const marked = orders.includes(Number(face.dataset.order));
      for (const name of ['clued', 'picked'] as const) {
        face.classList.toggle(name, marked && name === how);
      }
    }

    for (const row of turns.querySelectorAll('button')) {
      row.setAttribute('aria-pressed', `${Number(row.dataset.turn) === turn}`);
    }

    // What is below the list stays where it is while someone passes over the cards.
    const [height, withTurns] = [panel.offsetHeight, panel.parentElement!.offsetHeight];
    if (card !== undefined && card !== listed) {
      if (listed === undefined) {
        whole = { open: panel.open, top: panel.scrollTop, atNewest: isAtNewest() };
      }
      panel.open = true;
    }
    let [touching, count] = [0, 0];
    clues.forEach(({ list: touched, negativeList: others }, i) => {
      const row = list.children[i] as HTMLElement;
      const touches = (touched as readonly number[]).includes(card!);
      row.classList.toggle('touches', touches);
      row.hidden = card !== undefined && !touches && !(others as readonly number[]).includes(card);
      row.firstElementChild!.setAttribute('aria-pressed', `${i === clue}`);
      touching += Number(touches);
      count += Number(!row.hidden);
    });
    list.classList.toggle('one', card !== undefined);
    if (card !== undefined && listed === undefined) {
      // In small windows it takes the place of the turns too.
      panel.style.minHeight = `${turns.offsetHeight ? height : withTurns}px`;
    }
    choice.value = `${card ?? ''}`;
    status.textContent =
      card === undefined ? ''
      : count ? `Clues that touched this card: ${touching} of ${count}`
      : 'No clues while this card was in hand';
    if (card !== listed) {
      if (card === undefined) {
        panel.open = whole.open;
        panel.style.minHeight = '';
      }
      panel.scrollTop = card !== undefined ? 0 : whole.atNewest ? panel.scrollHeight : whole.top;
      listed = card;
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
      [hovered, held] = [undefined, {}];
      show(); // While the clues of the last game are still there.
      list.replaceChildren();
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
      const options = [...names].map(([order, name]) => {
        const option = element('option', name) as HTMLOptionElement;
        option.value = `${order}`;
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
    if (listed === undefined) {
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
    return card === undefined ? undefined : { card };
  };

  let leaving: ReturnType<typeof setTimeout> | undefined;
  function change(nowHovered: Target | undefined, nowHeld = held): void {
    clearTimeout(leaving);
    leaving = undefined;
    [hovered, held] = [nowHovered, nowHeld];
    show();
  }
  function hover(target: Target | undefined): void {
    if (!target && hovered?.card !== undefined) {
      // Otherwise the whole list would flash between two cards.
      leaving ??= setTimeout(change, GAP, undefined);
    } else if (leaving !== undefined || target?.card !== hovered?.card || target?.clue !== hovered?.clue || target?.turn !== hovered?.turn) {
      change(target);
    }
  }
  const hold = (target: Target) => {
    change(undefined, target);
    discards.querySelector('.clued, .picked')?.scrollIntoView({ block: 'nearest' });
  };

  addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') {
      hover(targetOf(event, 0));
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
    const target = targetOf(event, (event as PointerEvent).pointerType === 'mouse' ? 0 : REACH);
    if (target?.clue !== undefined) {
      hold({ card: held.card, clue: target.clue === held.clue ? undefined : target.clue });
    } else if (target?.turn !== undefined) {
      hold({ card: held.card, turn: target.turn === held.turn ? undefined : target.turn });
    } else if (target) {
      hold(target.card === held.card && held.clue === undefined && held.turn === undefined ? {} : target);
    } else if (!panel.contains(event.target as Element)) {
      hold({}); // Also in the panel for giving a clue, whose cards the pointer shows only while nothing is looked up.
    } else if (listed !== undefined && (event.target as Element).closest('summary')) {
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

  // The first option is all cards.
  const pick = (value: string) => hold(value ? { card: Number(value) } : {});
  const step = (by: number) => {
    const { options, selectedIndex } = choice;
    pick(options[(selectedIndex + by + options.length) % options.length]!.value);
  };
  choice.addEventListener('change', () => pick(choice.value));
  back.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));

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
function cardNames(game: Game): Map<number, string> {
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
