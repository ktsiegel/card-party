// The discards, the list of turns and the clues left, over the picture. index.html has their elements, and style.css their style.

import { CardStatus, getCardName, getClueName, getRankName, getUnadjustedClueTokens, type KnownCardIdentity, type LogEntry, MAX_CLUES } from '@hanabi-live/game';
import { dim, drawCard } from './card-face.ts';
import { type Connection, type Game, isYou, type View } from './connection.ts';
import { element } from './element.ts';
import type { Seen } from './scene/hands.ts';
import { discardWidth } from './scene/table-view.ts';
import { onViewingAngle } from './viewing-angle.ts';
import { suitLook, suitOfColor } from './suits.ts';

/** How far rows of discards overlap, in widths of a card. The most still shows the numbers. */
const ROWS = [0.55, 0.75, 0.95];
/** How long a discard stays over the table, so that everyone sees what it is, and then flies to its place, in milliseconds. */
const [HELD, FLYING] = [350, 550];
/** How large it grows as it lands there, and how long it takes to be back, in milliseconds. */
const [GROWN, GROWING] = [1.2, 450];
const SVG = 'http://www.w3.org/2000/svg';

/**
 * The discards that are gray, by their order: losing one more like it would do no harm. The others are bright, as a
 * single copy is left and still needed, or the last one was lost while it was.
 */
export function safeDiscards({ state, shown, earlier }: Game): number[] {
  const discards = state.discardStacks.flat();
  const isLast = (status: Game['state']['cardStatus'], { suitIndex, rank }: KnownCardIdentity) => status[suitIndex]?.[rank] === CardStatus.Critical;
  const states = [...earlier.map((then) => then.state), state];
  const lost = discards.map((order) => shown[order]!).filter((card, i) => {
    const after = states.findIndex(({ discardStacks }) => discardStacks.some((stack) => stack.includes(discards[i]!)));
    return after > 0 && isLast(states[after - 1]!.cardStatus, card);
  });
  return discards.filter((order) => {
    const card = shown[order]!;
    return !isLast(state.cardStatus, card) && !lost.some(({ suitIndex, rank }) => suitIndex === card.suitIndex && rank === card.rank);
  });
}

/** Keeps the discards and the clues left showing the current game. They are hidden while there is none. `seen` has where discards come from, by their order. */
export function showPanels(connection: Pick<Connection, 'view' | 'subscribe'>, discards: HTMLElement, clues: HTMLElement, seen: ReadonlyMap<number, Seen>): void {
  const coming = new Map<number, HTMLElement>();
  let shown: Game | undefined;
  const update = () => {
    const { game } = connection.view();
    if (game === shown) {
      return;
    }
    discards.hidden = clues.hidden = !game;
    if (game?.metadata !== shown?.metadata) {
      for (const copy of coming.values()) copy.remove();
      coming.clear();
    }
    const moved = game?.state.discardStacks !== shown?.state.discardStacks;
    // A play can make a discard safe too.
    if (game && (moved || safeDiscards(game).join() !== safeDiscards(shown!).join())) {
      showDiscards(discards, game, coming);
      // Not those that were there before this browser came to the game.
      if (moved && game.metadata === shown?.metadata) {
        const before = shown.state.discardStacks.flat();
        for (const order of game.state.discardStacks.flat()) if (!before.includes(order)) flyDiscard(discards, game, order, seen.get(order), coming);
      }
    }
    if (game && game.state.clueTokens !== shown?.state.clueTokens) {
      showCluesLeft(clues, game);
    }
    shown = game;
  };
  const fit = () => {
    if (shown) fitDiscards(discards, shown);
  };
  addEventListener('resize', fit);
  onViewingAngle(() => {
    if (shown) showDiscards(discards, shown, coming);
  });
  // On phones, their room depends on the panel for giving a clue.
  const sizes = new ResizeObserver(fit);
  for (const element of [discards, discards.parentElement!]) sizes.observe(element);
  connection.subscribe(update);
  update();
}

/** Keeps the list of turns showing the current game. It is hidden while there is none. */
export function showTurns(connection: Pick<Connection, 'view' | 'subscribe'>, turns: HTMLDetailsElement): void {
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
    turns.hidden = !game;
    if (game && game.state.log !== shown?.state.log) {
      const rows = game.state.log.flatMap((entry, i) => turnRow(entry, i, game) ?? []);
      // The rows of earlier turns stay, so that they keep the keyboard's focus.
      const kept = game.metadata === shown?.metadata ? list.children.length : 0;
      if (kept) list.append(...rows.slice(kept));
      else list.replaceChildren(...rows);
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

/** Keeps a list that is at its end there while its height changes. Answers whether it is, or was before that. */
export function watchEnd(list: HTMLElement): () => boolean {
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < 10;
  let last = true;
  // A lower list moves the end, but scrolls nothing.
  list.addEventListener('scroll', () => {
    // A list that is hidden, as behind the other tab, forgets where it was.
    if (list.clientHeight) last = atEnd();
  });
  new ResizeObserver(() => {
    if (last) list.scrollTop = list.scrollHeight;
  }).observe(list);
  return () => last || atEnd();
}

/** By suit, and in each suit by rank. */
export function sortedDiscards({ state, shown }: Game): number[][] {
  return state.discardStacks.map((stack) => stack.toSorted((a, b) => shown[a]!.rank - shown[b]!.rank));
}

/**
 * All that were discarded, and the wrong cards that were played, with the newest highlighted and the safe ones gray. The
 * rules keep failed plays in "Throw It in a Hole" apart. Those that are still `coming` have an empty place.
 */
export function showDiscards(panel: HTMLElement, game: Game, coming: ReadonlyMap<number, unknown> = new Map()): void {
  const { shown, state, variant } = game;
  const pixels = Math.round(discardWidth(innerWidth, innerHeight, game.players.length) * Math.max(1, devicePixelRatio));
  const names: string[] = [];
  const sorted = sortedDiscards(game);
  const all = sorted.flat();
  const newest = state.log
    .flatMap((entry) => ((entry.type === 'play' || entry.type === 'discard') && all.includes(entry.action.order) ? entry.action.order : []))
    .at(-1);
  const safe = safeDiscards(game);
  const groups = sorted.flatMap((orders) => {
    if (orders.length === 0) {
      return [];
    }
    const faces = orders.map((order) => {
      const card = shown[order]!;
      const notes = [...(order === newest ? ['newest'] : []), ...(safe.includes(order) ? ['safe'] : [])].join(', ');
      names.push(`${getCardName(card.suitIndex, card.rank, variant)}${notes && ` (${notes})`}`);
      const picture = drawCard(variant, card, pixels);
      const face = safe.includes(order) ? dim(picture, true) : picture;
      face.dataset.order = `${order}`; // For the clue history.
      face.classList.toggle('safe', safe.includes(order));
      face.classList.toggle('newest', order === newest);
      face.classList.toggle('coming', coming.has(order));
      return face;
    });
    return [element('span', ...faces)];
  });
  panel.setAttribute('aria-label', `Discards: ${names.join(', ') || 'none'}`);
  panel.querySelector('div')!.replaceChildren(...groups);
  fitDiscards(panel, game);
}

/** How long discards take from the picture to their place, in seconds. */
export const landingTime = (): number => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : (HELD + FLYING) / 1000);

/**
 * A card flies from where it was last seen in the picture to its place in the discards, and grows a little as it lands.
 * It is a copy over the whole page, as the card itself couldn't leave the panel, which scrolls. `coming` has the copies
 * that are on their way.
 */
function flyDiscard(panel: HTMLElement, game: Game, order: number, seen: Seen | undefined, coming: Map<number, HTMLElement>): void {
  const find = () => Array.from(panel.querySelectorAll('canvas')).find((each) => each.dataset.order === `${order}`);
  const face = find();
  if (!face || !seen || !landingTime()) return;
  const { left, top, width, height } = face.getBoundingClientRect();
  const inSight = (y: number) => {
    const sight = panel.getBoundingClientRect();
    return y >= sight.top && y <= sight.bottom;
  };
  if (!inSight(top)) return; // Scrolled away.
  const card = game.shown[order]!;
  const copy = drawCard(game.variant, card, Math.round(Math.max(seen.width, width * GROWN) * Math.max(1, devicePixelRatio)));
  copy.className = 'landing';
  copy.ariaHidden = 'true';
  Object.assign(copy.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` });
  coming.set(order, copy);
  face.classList.add('coming');
  document.body.append(copy);
  const start = { transform: `translate(${seen.x - left - width / 2}px, ${seen.y - top - height / 2}px) scale(${seen.width / width})` };
  copy.animate([start, { ...start, offset: HELD / (HELD + FLYING), easing: 'ease-in-out' }, { transform: 'none' }], HELD + FLYING).onfinish = () => {
    coming.delete(order);
    // Others may have landed meanwhile, and moved it.
    const place = find();
    place?.classList.remove('coming');
    const now = place?.getBoundingClientRect();
    if (!now || !inSight(now.top)) return copy.remove();
    Object.assign(copy.style, { left: `${now.left}px`, top: `${now.top}px`, width: `${now.width}px` });
    copy.classList.toggle('landed', place!.classList.contains('newest'));
    const small = { transform: 'none', easing: 'ease-in-out' };
    // It fades, as the one below it can be gray.
    copy.animate([{ ...small, opacity: 1 }, { ...small, opacity: 1, transform: `scale(${GROWN})` }, { ...small, opacity: 0 }], GROWING).onfinish = () => copy.remove();
  };
}

/** They look as big as your own cards on the table. Where they wouldn't all fit, they overlap, and rows overlap no more than they must. */
function fitDiscards(panel: HTMLElement, { players }: Game): void {
  panel.style.setProperty('--card', `${discardWidth(innerWidth, innerHeight, players.length)}px`);
  panel.classList.remove('many');
  for (const rows of ROWS) {
    if (panel.scrollHeight <= panel.clientHeight) break;
    panel.classList.add('many');
    panel.style.setProperty('--rows', `${rows}`);
  }
  panel.querySelector('.newest')?.scrollIntoView({ block: 'nearest' });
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

/** Whether someone played a card that no clue had touched. Everyone sees which cards are touched, so this gives nothing away, not even with hidden clues. */
export const isBlindPlay = (entry: LogEntry): boolean => entry.type === 'play' && !entry.touched;

/** A button, as the clue history points at the cards of a turn. Undefined for log entries that aren't one, such as the end of the game. */
function turnRow(entry: LogEntry, index: number, game: Game): HTMLElement | undefined {
  if (entry.type !== 'clue' && entry.type !== 'play' && entry.type !== 'discard') {
    return undefined;
  }
  const { action, turn } = entry;
  const row = (what: (Node | string)[], ...which: Node[]) => {
    const button = element(
      'button',
      element('small', `${turn}`),
      player(action.playerIndex, game, 'You'),
      element('span', ...what),
      element('span', ...which),
    );
    button.setAttribute('type', 'button');
    button.title = 'Look back at the table after this turn';
    button.dataset.turn = `${index}`; // For the clue history.
    return element('li', button);
  };

  if (action.type === 'clue') {
    const count = element('small', `×${action.orders.length}`);
    return row(['told ', player(action.receiverIndex, game, 'you')], clueIcon(action.clue, game), count);
  }
  const did = { play: 'played', discard: 'discarded', misplay: 'failed to play' }[action.type];
  const card = game.shown[action.order];
  // In "Throw It in a Hole", you aren't told which card you played.
  return row(isBlindPlay(entry) ? [element('span', did), element('em', '(blind)')] : [did], card ? cardIcon(card, game) : element('b', '?'));
}

/** Their name, or `you` if it's your seat. `bdi` keeps a right-to-left name from reordering the rest of the line. */
export function player(seat: number, game: Game, you: string): HTMLElement {
  return element('bdi', isYou(game, seat) ? you : game.players[seat]!);
}

/** Whether a player has no connection now. By name, as the room can have the seats of the next game already. */
export const isAway = (name: string, room: View['room']): boolean => room?.players.find((each) => each.name === name)?.connected === false;

/** The symbol of the clue's color, or its name if there is none. */
export function clueIcon(clue: Extract<LogEntry, { type: 'clue' }>['action']['clue'], game: Game): Element {
  const color = clue.type === 'color' ? game.variant.clueColors[clue.color] : undefined;
  const suit = color && suitOfColor(game.variant, color);
  return suit !== undefined ? suitIcon(suit, game) : element('b', getClueName(clue, game.variant));
}

/** A suit's symbols on its color. */
function suitIcon(suitIndex: number, { variant }: Game): Element {
  const { symbols, colors } = suitLook(variant, suitIndex);
  const paths = symbols.map((symbol, i) => symbolAt(symbol, 150 * i));
  return icon(variant.suits[suitIndex]!.displayName, colors, 150 * symbols.length, ...paths);
}

/** A card's number on its suit's color. Of two suits with the same colors, it also has the sun or the moon that tells them apart. */
function cardIcon({ suitIndex, rank }: KnownCardIdentity, { variant }: Game): Element {
  const { symbols, colors, twin } = suitLook(variant, suitIndex);
  const number = document.createElementNS(SVG, 'text');
  const name = getRankName(rank);
  const wide = name.length > 1 ? 420 : 150; // "START", in "Up or Down".
  number.setAttribute('x', `${wide / 2 - 75}`);
  number.setAttribute('y', '47');
  number.append(name);
  const marks = twin ? [symbolAt(symbols.at(-1)!, wide - 20)] : [];
  return icon(getCardName(suitIndex, rank, variant), colors, wide + 130 * marks.length, number, ...marks);
}

function symbolAt(symbol: string, x: number): Element {
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', symbol);
  path.setAttribute('transform', `translate(${x})`);
  return path;
}

function icon(name: string, colors: readonly string[], width: number, ...shapes: Element[]): Element {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `-75 -75 ${width} 150`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', name);
  svg.style.background = colors.length > 1 ? `linear-gradient(${colors.join()})` : colors[0]!;
  svg.append(...shapes);
  return svg;
}
