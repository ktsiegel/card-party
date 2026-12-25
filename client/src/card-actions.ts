// Play and Discard, in a popover below one of your cards. index.html has the elements, and style.css their style.

import { type CardOrder, isDiscardAllowed } from '@hanabi-live/game';
import { Vector3 } from 'three/webgpu';
import { type Connection, type Game, isYou, type View } from './connection.ts';
import { CARD } from './scene/cards.ts';
import type { Queue } from './queue.ts';
import type { Hands } from './scene/hands.ts';
import type { GameScene } from './scene/scene.ts';

/** How long the popover waits, in milliseconds, for a mouse that has left its card but may be on its way to a button. */
const [OFF_CARD, OVER_ANOTHER_CARD] = [220, 130];
/** A press this soon after the popover appears was meant for something else, such as the second tap of two. */
const TOO_SOON = 200;
/** How far from the middle of a card a finger can miss it, in CSS pixels. Makes small cards 44 pixels wide. */
const REACH = 22;

/** What dragging a card needs to know, and does. See card-drag.ts. */
export interface CardMoves {
  /** Your card at a point of the page, while you can play or discard, now or as your next move. A finger can miss it a little. */
  at(x: number, y: number, touch: boolean): CardOrder | undefined;
  /** You can still play or discard this card. */
  can(order: CardOrder): boolean;
  /** A move is on its way to the server. */
  readonly sending: boolean;
  /** Why you can't discard, or nothing if you can. */
  readonly refusal: string;
  /** Closes the popover. */
  close(): void;
  /** Sends the move, or queues it before your turn. Returns whether that worked. */
  send(type: 'play' | 'discard', order: CardOrder): boolean;
}

/**
 * On your turn, offers to play or discard the card that you hover, tap or focus. Each turn sends one move at most. Before
 * your turn, a click, a tap or the focus offers the same for `queue`.
 *
 * `keys` gets an unseen button for each of your cards, for keyboards and screen readers, also between your turns.
 * `menu` is the popover. More lines can go above its buttons.
 */
export function showCardActions(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  { camera, onFrame }: Pick<GameScene, 'camera' | 'onFrame'>,
  hands: Pick<Hands, 'find' | 'at'>,
  canvas: HTMLCanvasElement,
  keys: HTMLElement,
  menu: HTMLElement,
  queue: Pick<Queue, 'view' | 'subscribe' | 'add'>,
): CardMoves {
  const [play, discard] = menu.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  const reason = discard.querySelector('small')!;
  const note = menu.querySelector('p')!;

  let game: Game | undefined;
  /** You can choose a card now. */
  let open = false;
  /** It is your turn. Otherwise what you choose is queued. */
  let turn = false;
  /** Set from sending a move until the server answers. `latest` is from just before. */
  let sent: Pick<View, 'latest'> | undefined;
  /** The card that the popover is for, by its order in the deck, and its place in your hand. */
  let chosen: CardOrder | undefined;
  let slot = 0;
  let openedAt = 0;
  /** Clicked, tapped or focused, so it stays open when the mouse moves on. */
  let pinned = false;
  /** What stays free below the popover, in CSS pixels, for the home bar of a phone. */
  let spare = 0;
  /** Nothing has moved since your turn began. The mouse or the focus may already be on a card. */
  let untouched = false;
  let mouse: { x: number; y: number } | undefined;
  /** Where the mouse was a few pixels ago, and whether it has headed for the popover since. */
  let trail = { x: 0, y: 0 };
  let aiming = false;
  /** Where the mouse is about to move the popover. */
  let next: CardOrder | undefined;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const yours = (): readonly CardOrder[] => (game && !game.watching ? game.state.hands[game.seat]! : []);

  /** A point of a card, in its own space, on the page. */
  function onPage(order: number, x: number, y: number, z = 0): { x: number; y: number } | undefined {
    const point = hands.find(order)?.localToWorld(new Vector3(x, y, z)).project(camera);
    return point && { x: ((point.x + 1) / 2) * canvas.clientWidth, y: ((1 - point.y) / 2) * canvas.clientHeight };
  }

  /** Keeps the popover below its card, as the camera and the cards move. */
  function follow(): void {
    // Just in front of the rail. Your cards look away from you, along their +z.
    const below = onPage(chosen!, 0, -CARD.height / 2 - 0.1, -0.15);
    if (!below) return;
    // Your animal stands to the left of the first card.
    const least = onPage(yours()[0]!, CARD.width / 2, 0)?.x ?? 0;
    const left = Math.min(canvas.clientWidth - menu.offsetWidth - 2, Math.max(least, below.x - menu.offsetWidth / 2));
    const top = Math.min(canvas.clientHeight - menu.offsetHeight - spare, below.y + 8);
    menu.style.translate = `${left}px ${top}px`;
    menu.style.setProperty('--tip', `${below.x - left}px`);
  }

  /** Puts the buttons side by side if one above the other would cover the cards. */
  function fit(): void {
    menu.classList.remove('row');
    const bottom = onPage(chosen!, 0, -CARD.height / 2)?.y ?? 0;
    spare = parseFloat(getComputedStyle(menu).marginBottom) || 0;
    menu.classList.toggle('row', bottom + menu.offsetHeight + spare + 2 > canvas.clientHeight);
    follow();
  }

  function choose(order: CardOrder | undefined, pin = false): void {
    clearTimeout(waiting);
    waiting = undefined;
    // Someone using the keyboard stays at the same place in their hand.
    if (order === undefined && menu.querySelector(':focus-visible')) (keys.children[slot] as HTMLElement | undefined)?.focus();
    pinned = pin && order !== undefined;
    if (order === chosen) return;
    chosen = order;
    menu.hidden = order === undefined;
    if (order === undefined) return;
    slot = yours().indexOf(order);
    openedAt = performance.now();
    menu.setAttribute('aria-label', `Your card ${slot + 1}`);
    fit();
  }

  /** Your card at a point of the page. The popover counts as its card. */
  function cardAt(x: number, y: number, reach = 0): CardOrder | undefined {
    const element = document.elementFromPoint(x, y);
    if (menu.contains(element)) return chosen;
    if (element !== canvas) return undefined;
    const hit = hands.at(x, y);
    if (hit !== undefined) return yours().find((order) => order === hit);
    const away = (order: CardOrder): number => {
      const middle = onPage(order, 0, 0);
      return middle ? Math.hypot(middle.x - x, middle.y - y) : Infinity;
    };
    return yours().filter((order) => away(order) < reach).sort((a, b) => away(a) - away(b))[0];
  }

  /** Whether going on from `trail` in the same direction leads to the popover. */
  function headsForMenu({ x, y }: { x: number; y: number }): boolean {
    const { left, right, top } = menu.getBoundingClientRect();
    const down = y - trail.y;
    const end = x + ((x - trail.x) * (top - y)) / down;
    return down > 0 && y < top && end > left && end < right;
  }

  function hover(target: CardOrder | undefined): void {
    if (!open || !turn || pinned) return;
    if (chosen === undefined || target === chosen || (target !== undefined && !aiming)) return choose(target);
    // Heading for the popover starts the wait again with every move, so a slow mouse gets there too.
    if (waiting !== undefined && target === next && !aiming) return;
    clearTimeout(waiting);
    next = target;
    waiting = setTimeout(() => choose(target), target === undefined ? OFF_CARD : OVER_ANOTHER_CARD);
  }

  addEventListener('pointermove', ({ pointerType, clientX: x, clientY: y }) => {
    if (pointerType !== 'mouse') return;
    untouched = false;
    mouse = { x, y };
    // A single move is often one pixel straight across or down, which says little about the direction.
    if (Math.hypot(x - trail.x, y - trail.y) >= 8) {
      aiming = chosen !== undefined && headsForMenu(mouse);
      trail = mouse;
    }
    hover(cardAt(x, y));
  });
  document.documentElement.addEventListener('pointerleave', () => {
    mouse = undefined;
    hover(undefined);
  });

  // On an iPhone or iPad, a tap makes a click only on an element with a listener of its own.
  canvas.addEventListener('click', () => {});
  addEventListener('click', (event) => {
    const { target, clientX, clientY, pointerType } = event as PointerEvent;
    if (!open || menu.contains(target as Node) || keys.contains(target as Node)) return;
    untouched = false;
    const touch = pointerType !== 'mouse';
    const order = cardAt(clientX, clientY, touch ? REACH : 0);
    const again = touch && pinned && order === chosen;
    choose(again ? undefined : order, true);
  });

  // A press in the popover must not move the focus, as losing it closes the popover before the click.
  menu.addEventListener('mousedown', (event) => event.preventDefault());

  /** The card that a button in `keys` stands for. */
  const cardOf = (key: unknown): CardOrder | undefined => yours()[[...keys.children].indexOf(key as Element)];
  keys.addEventListener('focusin', ({ target }) => open && choose(cardOf(target), true));
  keys.addEventListener('click', ({ target }) => {
    if (!open) return;
    choose(cardOf(target), true);
    openedAt = performance.now();
    play.focus();
  });
  for (const part of [keys, menu]) {
    part.addEventListener('focusout', ({ relatedTarget }) => {
      const to = relatedTarget as Node | null;
      if (!keys.contains(to) && !menu.contains(to)) choose(undefined);
    });
  }
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      untouched = false;
      choose(undefined);
    }
    // Holding Enter on a card moves on to Play, and must not press it.
    if (event.key === 'Enter' && event.repeat && menu.contains(event.target as Node)) event.preventDefault();
  });

  function press(type: 'play' | 'discard'): void {
    if (!open || chosen === undefined || performance.now() - openedAt < TOO_SOON) return;
    send(type, chosen);
  }
  function send(type: 'play' | 'discard', order: CardOrder): boolean {
    if (!turn) {
      queue.add({ type, order });
      choose(undefined);
      return true;
    }
    const { latest } = connection.view();
    if (!connection.send({ type: 'move', game: game!.number, action: { type, order } })) return false;
    sent = { latest };
    update();
    return true;
  }
  play.addEventListener('click', () => press('play'));
  discard.addEventListener('click', () => discard.getAttribute('aria-disabled') === 'true' || press('discard'));

  function update(): void {
    const { status, game: now, latest } = connection.view();
    // An error can also be about something else. Then a second move can go out, and the server refuses it.
    if (now !== game || (latest?.type === 'error' && latest !== sent?.latest)) sent = undefined;
    const current = now?.state.turn.currentPlayerIndex;
    const leaves = queue.view()?.state;
    const nowOpen =
      !!now && !now.watching && now.past === undefined && status === 'connected' && !sent && typeof current === 'number' && leaves !== 'going' && leaves !== 'sent';
    const nowTurn = !!now && isYou(now, current ?? undefined);
    if (now === game && nowOpen === open && nowTurn === turn) return;
    // The others' moves don't close it while you choose your next one.
    const stays = open && !turn && nowOpen && now.number === game?.number && chosen !== undefined && now.state.hands[now.seat]!.includes(chosen);
    if (stays && nowTurn) openedAt = performance.now(); // A press now would no longer only queue it.
    game = now;
    [open, turn] = [nowOpen, nowTurn];
    untouched = open && turn && !stays;
    if (!stays) choose(undefined);
    menu.classList.toggle('next', !turn);
    while (keys.children.length > yours().length) keys.lastElementChild!.remove();
    while (keys.children.length < yours().length) {
      const key = document.createElement('button');
      key.type = 'button';
      key.textContent = `Your card ${keys.children.length + 1}`;
      keys.append(key);
    }
    if (!game) return;
    const { state, variant } = game;
    // Until your turn, someone can still give a clue.
    const allowed = !turn || isDiscardAllowed(state.clueTokens, variant);
    discard.setAttribute('aria-disabled', `${!allowed}`);
    reason.textContent = allowed ? '' : 'Clues are full';
    // Also in games such as "Orange-Ones", where it is a number that is orange.
    note.textContent = variant.hasInverted ? 'Swapped for orange cards' : '';
    if (stays) fit();
  }
  connection.subscribe(update);
  queue.subscribe(update);
  update();

  let picture: object | undefined;
  onFrame(({ viewport }) => {
    if (chosen !== undefined) {
      if (viewport === picture) follow();
      else fit();
    } else if (open && untouched) {
      const focused = cardOf(document.activeElement);
      if (focused !== undefined) choose(focused, true);
      else if (mouse) choose(cardAt(mouse.x, mouse.y));
    }
    picture = viewport;
  });

  return {
    at: (x, y, touch) => (open ? cardAt(x, y, touch ? REACH : 0) : undefined),
    can: (order) => open && yours().includes(order),
    get sending() {
      return !!sent;
    },
    get refusal() {
      return reason.textContent;
    },
    close() {
      untouched = false;
      choose(undefined);
    },
    send,
  };
}
