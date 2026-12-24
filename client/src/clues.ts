// The clue history, over the picture: every clue given, and the clues of one card. index.html has its elements, and style.css its style.

import { getCardName, getClueName, type StateClue } from '@hanabi-live/game';
import type { Connection, Game } from './connection.ts';
import { clueIcon, element, player, sortedDiscards } from './panels.ts';
import type { Pointer } from './scene/pointer.ts';

/** Where the panel starts closed. style.css has the same windows. */
const SMALL = '(max-width: 780px), (max-height: 500px)';
/** How far from a card a finger may land, in CSS pixels. */
const REACH = 24;
/** Crossing the gap between two cards takes less than this, in milliseconds. */
const GAP = 150;

/** What someone points at: a card, by its order in the deck, or a clue, by its place in the history. */
interface Target {
  card?: number | undefined;
  clue?: number | undefined;
}

/**
 * Lists the clues of the current game. Pointing at a clue marks the cards it touched, wherever they are now, and pointing
 * at a card shows only its own clues. A click or a tap keeps that until the next, or until Escape.
 *
 * It listens to the whole page, but acts only on `canvas`, on clues and on discards. Call it after `showPanels`, which
 * draws the discards that this marks.
 */
export function showClues(
  connection: Pick<Connection, 'view' | 'subscribe'>,
  panel: HTMLElement,
  discards: HTMLElement,
  canvas: HTMLElement,
  pointer: Pointer,
): void {
  const all = panel.querySelector('details')!;
  const box = panel.querySelector<HTMLElement>('#card')!;
  const [list, ofCard] = panel.querySelectorAll('ol') as unknown as [HTMLOListElement, HTMLOListElement];
  const [back, next] = box.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  const choice = box.querySelector('select')!;
  const status = box.querySelector('p')!;
  let game: Game | undefined;
  /** Under the mouse, or a clue that has the keyboard's focus. */
  let hovered: Target | undefined;
  /** A clue can be held together with the card in whose list it is. */
  let held: Target = {};

  function show(): void {
    const clues = game?.state.clues ?? [];
    const card = hovered?.card ?? held.card;
    const clue = (hovered ?? held).clue;
    const [orders, how]: [readonly number[], 'clued' | 'picked'] =
      clue !== undefined ? [clues[clue]!.list, 'clued']
      : card !== undefined ? [[card], 'picked']
      : [[], 'clued'];
    pointer.look(orders, how);
    for (const face of discards.querySelectorAll('canvas')) {
      const marked = orders.includes(Number(face.dataset.order));
      for (const name of ['clued', 'picked'] as const) {
        face.classList.toggle(name, marked && name === how);
      }
    }
    clues.forEach(({ list: touched }, i) => {
      for (const row of [list.children[i]!, ofCard.children[i]!]) {
        row.firstElementChild!.setAttribute('aria-pressed', `${i === clue}`);
      }
      (ofCard.children[i] as HTMLElement).hidden = !(touched as readonly number[]).includes(card!);
    });
    box.classList.toggle('open', card !== undefined);
    choice.value = `${card ?? ''}`;
    const count = clues.filter(({ list: touched }) => (touched as readonly number[]).includes(card!)).length;
    status.textContent = card === undefined ? '' : `${count || 'No'} ${count === 1 ? 'clue' : 'clues'} on this card`;
  }

  function update(): void {
    const { game: now } = connection.view();
    if (now === game) {
      return;
    }
    const newGame = now?.metadata !== game?.metadata;
    game = now;
    panel.hidden = !now;
    // Someone reading older clues stays where they are.
    const atNewest = newGame || all.scrollHeight - all.scrollTop - all.clientHeight < 10;
    if (newGame) {
      list.replaceChildren();
      ofCard.replaceChildren();
      [hovered, held] = [undefined, {}];
    }
    if (now) {
      const names = cardNames(now);
      // Rows stay, so that they keep the keyboard's focus.
      now.state.clues.forEach((clue, i) => {
        for (const rows of [list, ofCard]) {
          const row = rows.children[i] ?? rows.appendChild(clueRow(clue, i, now));
          row.firstElementChild!.setAttribute('aria-label', describe(clue, now, names));
        }
      });
      const options = [...names].map(([order, name]) => {
        const option = element('option', name) as HTMLOptionElement;
        option.value = `${order}`;
        return option;
      });
      choice.replaceChildren(choice.firstElementChild!, ...options);
    }
    show();
    if (atNewest) {
      scrollToNewest();
    }
  }
  const scrollToNewest = () => {
    all.scrollTop = all.scrollHeight;
  };

  const targetOf = (event: PointerEvent | MouseEvent, reach: number): Target | undefined => {
    const { clue, order } = (event.target as Element).closest<HTMLElement>('[data-clue], [data-order]')?.dataset ?? {};
    if (clue ?? order) {
      return clue ? { clue: Number(clue) } : { card: Number(order) };
    }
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
  function hover(target: Target | undefined): void {
    clearTimeout(leaving);
    if (target?.card === hovered?.card && target?.clue === hovered?.clue) {
      return;
    }
    const change = () => {
      hovered = target;
      show();
    };
    // Otherwise the whole list would flash between two cards.
    if (!target && hovered?.card !== undefined) {
      leaving = setTimeout(change, GAP);
    } else {
      change();
    }
  }
  function hold(target: Target): void {
    clearTimeout(leaving);
    hovered = undefined;
    held = target;
    show();
  }

  addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') {
      hover(targetOf(event, 0));
    }
  });
  document.documentElement.addEventListener('pointerleave', () => hover(undefined));
  addEventListener('click', (event) => {
    const target = targetOf(event, (event as PointerEvent).pointerType === 'mouse' ? 0 : REACH);
    if (target?.clue !== undefined) {
      hold({ card: held.card, clue: target.clue === held.clue ? undefined : target.clue });
    } else if (target) {
      hold(target.card === held.card && held.clue === undefined ? {} : target);
    } else if (event.target === canvas) {
      hold({});
    }
  });
  addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') {
      hold({});
    }
  });
  panel.addEventListener('focusin', ({ target }) => {
    const { clue } = (target as HTMLElement).dataset;
    if (clue && (target as Element).matches(':focus-visible')) {
      hover({ clue: Number(clue) });
    }
  });
  panel.addEventListener('focusout', () => hover(undefined));

  choice.addEventListener('change', () => hold(choice.value ? { card: Number(choice.value) } : {}));
  const step = (by: number) => {
    // The first option is no card.
    const count = choice.options.length - 1;
    hold({ card: Number(choice.options[((choice.selectedIndex - 1 + by + count) % count) + 1]!.value) });
  };
  back.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));

  all.open = !matchMedia(SMALL).matches;
  all.addEventListener('toggle', scrollToNewest);
  connection.subscribe(update);
  update();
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
function describe(clue: StateClue, { players, seat, variant }: Game, names: ReadonlyMap<number, string>): string {
  const [giver, target] = [clue.giver, clue.target].map((who) => (who === seat ? 'you' : isolate(players[who]!)));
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
      const name = i === 0 ? `Your card ${place + 1}` : `${isolate(players[holder]!)}’s card ${place + 1}: ${face(order)}`;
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

/** Keeps a right-to-left name from reordering the text around it. */
const isolate = (name: string): string => `\u2068${name}\u2069`;
