// The discards, the list of turns and the clues left, over the picture. index.html has their elements, and style.css their style.

import { getCardName, getClueName, getRankName, getUnadjustedClueTokens, type LogEntry, MAX_CLUES } from '@hanabi-live/game';
import { drawCard } from './card-face.ts';
import type { Connection, Game } from './connection.ts';
import { suitLook } from './suits.ts';

/** Their width in CSS pixels, in the biggest windows. */
const CARD_WIDTH = 36;
/** With more discards than this, the cards of a suit overlap. */
const MANY = 10;
const SVG = 'http://www.w3.org/2000/svg';

/** Keeps the panels showing the current game. They are hidden while there is none. */
export function showPanels(connection: Pick<Connection, 'view' | 'subscribe'>, discards: HTMLElement, turns: HTMLDetailsElement, clues: HTMLElement): void {
  const list = turns.querySelector('ol')!;
  let shown: Game | undefined;
  const isAtNewest = watchEnd(turns);
  const scrollToNewest = () => {
    turns.scrollTop = turns.scrollHeight;
  };
  const update = () => {
    const { game } = connection.view();
    if (game === shown) {
      return;
    }
    // Someone reading older turns stays where they are.
    const atNewest = isAtNewest();
    discards.hidden = turns.hidden = clues.hidden = !game;
    if (game && game.state.discardStacks !== shown?.state.discardStacks) {
      showDiscards(discards, game);
    }
    if (game && game.state.log !== shown?.state.log) {
      list.replaceChildren(...game.state.log.flatMap((entry) => turnRow(entry, game) ?? []));
    }
    if (game && game.state.clueTokens !== shown?.state.clueTokens) {
      showCluesLeft(clues, game);
    }
    if (atNewest) {
      scrollToNewest();
    }
    shown = game;
  };
  turns.addEventListener('toggle', scrollToNewest);
  connection.subscribe(update);
  update();
}

/** Answers whether a list is at its end, or was before the window changed its height. */
export function watchEnd(list: HTMLElement): () => boolean {
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < 10;
  let last = true;
  // A lower window moves the end, but scrolls nothing.
  list.addEventListener('scroll', () => (last = atEnd()));
  return () => last || atEnd();
}

/** By suit, and in each suit by rank. */
export function sortedDiscards({ state, shown }: Game): number[][] {
  return state.discardStacks.map((stack) => stack.toSorted((a, b) => shown[a]!.rank - shown[b]!.rank));
}

/** All that were discarded, and the wrong cards that were played. The rules keep those in "Throw It in a Hole" apart. */
export function showDiscards(panel: HTMLElement, game: Game): void {
  const { shown, variant } = game;
  const pixels = Math.round(CARD_WIDTH * Math.max(1, devicePixelRatio));
  const names: string[] = [];
  const groups = sortedDiscards(game).flatMap((orders) => {
    if (orders.length === 0) {
      return [];
    }
    const faces = orders.map((order) => {
      const card = shown[order]!;
      names.push(getCardName(card.suitIndex, card.rank, variant));
      const face = drawCard(variant, card, pixels);
      face.dataset.order = `${order}`; // For the clue history.
      return face;
    });
    return [element('span', ...faces)];
  });
  panel.setAttribute('aria-label', `Discards: ${names.join(', ') || 'none'}`);
  panel.classList.toggle('many', names.length > MANY);
  panel.querySelector('div')!.replaceChildren(...groups);
}

/** A number, over one small lantern for each clue the team can have. */
function showCluesLeft(panel: HTMLElement, { state, variant }: Game): void {
  // "Clue Starved" has half clues, and the state counts those.
  const left = getUnadjustedClueTokens(state.clueTokens, variant);
  const noun = left === 1 ? 'clue' : 'clues';
  const lanterns = Array.from({ length: MAX_CLUES }, (_, i) => {
    const lantern = element('i');
    lantern.className = left >= i + 1 ? 'lit' : left > i ? 'half' : '';
    return lantern;
  });
  panel.setAttribute('aria-label', `${left} of ${MAX_CLUES} clues left`);
  panel.replaceChildren(element('b', `${left}`), ` ${noun} left`, element('div', ...lanterns));
}

/** Undefined for log entries that aren't a turn, such as the end of the game. */
function turnRow(entry: LogEntry, game: Game): HTMLElement | undefined {
  if (entry.type !== 'clue' && entry.type !== 'play' && entry.type !== 'discard') {
    return undefined;
  }
  const { action, turn } = entry;
  const row = (what: (Node | string)[], ...which: Node[]) =>
    element(
      'li',
      element('small', `${turn}`),
      player(action.playerIndex, game, 'You'),
      element('span', ...what),
      element('span', ...which),
    );

  if (action.type === 'clue') {
    const count = element('small', `×${action.orders.length}`);
    return row(['told ', player(action.receiverIndex, game, 'you')], clueIcon(action.clue, game), count);
  }
  const did = { play: 'played', discard: 'discarded', misplay: 'failed to play' }[action.type];
  const card = game.shown[action.order];
  // In "Throw It in a Hole", you aren't told which card you played.
  const icons = card ? [suitIcon(card.suitIndex, game), element('b', getRankName(card.rank))] : [element('b', '?')];
  return row([did], ...icons);
}

/** Their name, or `you` if it's your seat. `bdi` keeps a right-to-left name from reordering the rest of the line. */
export function player(seat: number, { players, seat: yours }: Game, you: string): HTMLElement {
  return element('bdi', seat === yours ? you : players[seat]!);
}

/** The symbol of the clue's color, or its name if there is none. */
export function clueIcon(clue: Extract<LogEntry, { type: 'clue' }>['action']['clue'], game: Game): Element {
  const { clueColors, suits } = game.variant;
  const color = clue.type === 'color' ? clueColors[clue.color] : undefined;
  // The symbol of the only suit with just this color. Some variants have none, or several.
  const matches = suits.flatMap(({ clueColors: [first, second] }, i) =>
    color && first?.name === color.name && !second ? i : [],
  );
  return matches.length === 1 ? suitIcon(matches[0]!, game) : element('b', getClueName(clue, game.variant));
}

/** A suit's symbols on its color. */
function suitIcon(suitIndex: number, { variant }: Game): Element {
  const { symbols, colors } = suitLook(variant, suitIndex);
  const icon = document.createElementNS(SVG, 'svg');
  icon.setAttribute('viewBox', `-75 -75 ${150 * symbols.length} 150`);
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', variant.suits[suitIndex]!.displayName);
  icon.style.background = colors.length > 1 ? `linear-gradient(${colors.join()})` : colors[0]!;
  symbols.forEach((symbol, i) => {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', symbol);
    path.setAttribute('transform', `translate(${150 * i})`);
    icon.append(path);
  });
  return icon;
}

/** Strings become text, never HTML: some are names that other people typed. */
export function element(tag: string, ...content: (Node | string)[]): HTMLElement {
  const made = document.createElement(tag);
  made.append(...content);
  return made;
}
