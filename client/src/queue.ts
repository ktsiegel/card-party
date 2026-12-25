// Your next move, chosen before it is your turn. Only this browser knows of it: it sends the move once your turn comes,
// unless something happened meanwhile that could change your mind. index.html has the elements, and style.css their style.

import { type CardOrder, getClueCost, isDiscardAllowed } from '@hanabi-live/game';
import { Vector3 } from 'three/webgpu';
import { type Connection, type Game, isYou, type View } from './connection.ts';
import { strikesOf } from './ending.ts';
import { isolate } from './element.ts';
import { type Choice, cluesFor } from './giving.ts';
import type { ClientMessage } from './messages.ts';
import { clueIcon, player } from './panels.ts';
import { CARD } from './scene/cards.ts';
import type { Hands } from './scene/hands.ts';
import type { GameScene } from './scene/scene.ts';

export type Move = Extract<ClientMessage, { type: 'move' }>['action'];

/** How long everyone sees the last move, in milliseconds, before yours goes out. You can still cancel it. */
export const PAUSE = 2000;

export interface Queued {
  readonly action: Move;
  /** `going` is on your turn, in the last seconds in which you can cancel. `sent` waits for the server. */
  readonly state: 'waiting' | 'going' | 'sent' | 'stopped';
  /** Why it stopped. */
  readonly reason?: Reason | undefined;
}

interface Reason {
  readonly text: string;
  /** The rules don't allow the move now. */
  readonly impossible?: boolean;
}

export interface Queue {
  view(): Queued | undefined;
  subscribe(listener: () => void): () => void;
  /** Takes the place of the one before. */
  add(action: Move): void;
  cancel(): void;
  /** You still want a move that has stopped. On your turn it goes out at once. */
  confirm(): void;
  /** For every frame. The pause starts once the last move has come to rest. */
  tick(): void;
}

/** Also after a reconnect, which brings the same game as a new object. */
const isSame = (a: Game | undefined, b: Game | undefined): boolean => !!a && a.number === b?.number;
const choiceOf = (game: Game, { receiverIndex, clue }: Extract<Move, { type: 'clue' }>): Choice | undefined =>
  cluesFor(game, receiverIndex).find((choice) => JSON.stringify(choice.clue) === JSON.stringify(clue));
const isYourTurn = (game: Game | undefined): boolean => !!game && isYou(game, game.state.turn.currentPlayerIndex ?? undefined);

/** Why a move that you chose in the game `then` shouldn't go out by itself any more, as the game is `now`. */
export function whyStopped(action: Move, then: Game, now: Game): Reason | undefined {
  const { state, players, seat, variant, shown } = now;
  const news = state.log.slice(then.state.log.length);
  const name = (who: number) => isolate(players[who]!);
  const clueTo = (who: number) => news.findLast((entry) => entry.type === 'clue' && entry.action.receiverIndex === who);

  if (isYourTurn(now)) {
    if (action.type === 'discard' && !isDiscardAllowed(state.clueTokens, variant)) return { text: 'The clues are full, so you can’t discard.', impossible: true };
    if (action.type === 'clue') {
      if (state.clueTokens < getClueCost(variant)) return { text: 'There are no clues left.', impossible: true };
      if (!choiceOf(now, action)?.allowed) return { text: `Your clue doesn’t match ${name(action.receiverIndex)}’s cards any more.`, impossible: true };
    }
  }
  const toYou = clueTo(seat);
  if (toYou?.type === 'clue') return { text: `${name(toYou.action.playerIndex)} gave you a clue.` };
  if (strikesOf(now) > strikesOf(then)) {
    const wrong = news.findLast((entry) => entry.type === 'play' && entry.action.type === 'misplay');
    return { text: wrong?.type === 'play' ? `${name(wrong.action.playerIndex)} played a wrong card.` : 'Someone played a wrong card.' };
  }
  if (action.type !== 'clue') return undefined;

  const { receiverIndex } = action;
  if (state.hands[receiverIndex]!.join() !== then.state.hands[receiverIndex]!.join()) return { text: `${name(receiverIndex)}’s cards have changed.` };
  const other = clueTo(receiverIndex);
  if (other?.type === 'clue') return { text: `${name(other.action.playerIndex)} gave ${name(receiverIndex)} a clue.` };
  const touched = choiceOf(then, action)?.touched ?? [];
  const twin = news.findLast((entry) => {
    const played = entry.type === 'play' ? shown[entry.action.order] : undefined;
    return played && touched.some((order) => shown[order]?.suitIndex === played.suitIndex && shown[order]?.rank === played.rank);
  });
  if (twin?.type === 'play') return { text: `${name(twin.action.playerIndex)} played a card that you were pointing at.` };
  return undefined;
}

/**
 * Holds your next move, and sends it with `send` when it is due. `busy` says that the last move is still on its way, or
 * that you look at something else than the current table. A hidden tab draws no frames, so there it doesn't count.
 */
export function makeQueue(
  connection: Pick<Connection, 'view' | 'subscribe'>,
  send: (message: Extract<ClientMessage, { type: 'move' }>) => boolean,
  busy: () => boolean,
): Queue {
  const listeners = new Set<() => void>();
  let queued: Queued | undefined;
  /** The game when you chose the move, or when you last said that you still want it. */
  let since: Game | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** It was your turn at the last look, and which one. */
  let turn: number | undefined;
  let handled: View['latest'];

  function show(next: Queued | undefined): void {
    if (next?.state !== 'going') {
      clearTimeout(timer);
      timer = undefined;
    }
    if (JSON.stringify(next) === JSON.stringify(queued)) return;
    queued = next;
    for (const listener of listeners) listener();
  }

  function go(): void {
    timer = undefined;
    // Otherwise the pause starts again.
    if (queued?.state === 'going' && (document.hidden || !busy())) sendNow(queued.action);
  }

  function sendNow(action: Move): void {
    if (send({ type: 'move', game: connection.view().game!.number, action })) show({ action, state: 'sent' });
  }

  function tick(): void {
    if (queued?.state === 'going' && timer === undefined && (document.hidden || !busy())) timer = setTimeout(go, PAUSE);
  }

  function update(): void {
    const { status, game, latest } = connection.view();
    const refused = latest !== handled && latest?.type === 'error';
    handled = latest;
    const last = turn;
    turn = isYourTurn(game) ? game!.state.turn.turnNum : undefined;
    if (!queued) return;
    const over = typeof game?.state.turn.currentPlayerIndex !== 'number';
    // You have made a move, this one or another.
    const moved = last !== undefined && last !== game?.state.turn.turnNum;
    // Whether a move that was sent has arrived, only the server knows.
    const unsure = queued.state === 'sent' && (refused || status !== 'connected');
    if (!isSame(since, game) || over || moved || unsure) return show(undefined);
    if (queued.state === 'sent') return;
    const { action } = queued;
    const reason = whyStopped(action, since!, game!);
    show({ action, state: reason ? 'stopped' : turn !== undefined && status === 'connected' ? 'going' : 'waiting', reason });
    // A hidden tab has no frames to wait for.
    if (document.hidden) tick();
  }

  function add(action: Move): void {
    since = connection.view().game;
    if (!since || since.watching) return;
    show({ action, state: 'waiting' });
    update();
  }

  document.addEventListener('visibilitychange', tick);
  connection.subscribe(update);
  return {
    view: () => queued,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add,
    cancel: () => show(undefined),
    confirm() {
      if (queued?.state !== 'stopped' || queued.reason?.impossible) return;
      if (turn === undefined) add(queued.action);
      else sendNow(queued.action);
    },
    tick,
  };
}

const VERBS = {
  play: ['play', 'Playing', 'Play it'],
  discard: ['discard', 'Discarding', 'Discard it'],
  clue: ['give', 'Giving', 'Give it'],
} as const;

/** Says in `box` what you have queued, with a way to take it back, and marks a queued card with `tag`. */
export function showQueue(
  queue: Queue,
  connection: Pick<Connection, 'view'>,
  { camera, onFrame }: Pick<GameScene, 'camera' | 'onFrame'>,
  hands: Pick<Hands, 'find'>,
  canvas: HTMLElement,
  box: HTMLElement,
  tag: HTMLElement,
): void {
  const text = box.querySelector('span')!;
  const [yes, no] = box.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  let order: CardOrder | undefined;

  /** Such as "card 2", or a clue and who gets it. */
  function what(action: Move, game: Game): (Node | string)[] {
    if (action.type !== 'clue') return [`card ${(game.state.hands[game.seat] as readonly number[]).indexOf(action.order) + 1}`];
    // In "Duck", say, you know which clue it is.
    const plain = { ...game, variant: { ...game.variant, duck: false, cowAndPig: false } };
    return [player(action.receiverIndex, game, ''), ' ', clueIcon(action.clue, plain)];
  }

  function draw(): void {
    const queued = queue.view();
    const { game } = connection.view();
    box.hidden = !queued || !game;
    order = queued && queued.action.type !== 'clue' ? queued.action.order : undefined;
    if (!queued || !game) return follow();
    const { action, state, reason } = queued;
    const [verb, doing, now] = VERBS[action.type];
    if (state === 'stopped') text.replaceChildren(`${reason!.text} `, ...(reason!.impossible ? [] : [`Still ${verb} `, ...what(action, game), '?']));
    else if (state === 'waiting') text.replaceChildren(`Next: ${verb} `, ...what(action, game));
    else text.replaceChildren(`${doing} `, ...what(action, game), '…');
    yes.hidden = state !== 'stopped' || !!reason!.impossible;
    yes.textContent = isYourTurn(game) ? now : 'Keep it';
    no.hidden = state === 'sent';
    no.textContent = state === 'going' ? 'Cancel' : '×';
    no.setAttribute('aria-label', state === 'going' ? 'Cancel' : 'Cancel your next move');
    tag.textContent = state === 'stopped' ? `${now.slice(0, -3)}?` : `Next: ${now.slice(0, -3).toLowerCase()}`;
    follow();
  }

  /** Keeps the tag at the foot of its card, as the camera and the cards move. */
  function follow(): void {
    const card = order === undefined ? undefined : hands.find(order);
    tag.hidden = !card;
    if (!card) return;
    const { x, y } = card.localToWorld(new Vector3(0, -CARD.height / 2, 0)).project(camera);
    tag.style.translate = `calc(${((x + 1) / 2) * canvas.clientWidth}px - 50%) ${((1 - y) / 2) * canvas.clientHeight}px`;
  }

  // Or the table under a button that goes away would take the click.
  box.addEventListener('click', (event) => event.stopPropagation());
  yes.addEventListener('click', () => queue.confirm());
  no.addEventListener('click', () => queue.cancel());
  queue.subscribe(draw);
  draw();
  onFrame(follow);
}
