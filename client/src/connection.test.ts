import { cardOrderSchema, gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
// A rainbow game of 3 from the Rust engine (server/examples/agreement_games.rs, seed 785): what the
// player in seat 1 was sent for the deal and each move, and the engine's own state after it.
import recorded from './connection.game.json';
import { connect, isYou } from './connection.ts';
import type { ClientMessage, ServerMessage } from './messages.ts';

const variant = variantRulesSchema.parse(recorded.rules);
const moves = recorded.moves.map(({ events, state }) => ({
  events: z.array(gameEventSchema).parse(events),
  state,
}));
const SEAT = 1;
const TOKEN = '0123456789abcdef0123456789abcdef';
const URL = 'wss://hanabi.test/socket';
const joined: ServerMessage = { type: 'joined', code: 'H7KM2X', token: TOKEN };
const room: ServerMessage = {
  type: 'room',
  seat: SEAT,
  players: ['Ana', 'Ben', 'Cleo'].map((name) => ({ name, avatar: 'fox' as const, connected: true, holdsSeat: true })),
  watchers: [],
  host: 0,
  variant: variant.variant.recipe,
  setting: 'nightLake',
};
/** What the server sends to start a game, or to bring back one after this many moves. */
const gameAfter = (count: number): ServerMessage => ({
  type: 'gameStarted',
  game: 7,
  variant,
  players: ['Ana', 'Ben', 'Cleo'],
  seat: SEAT,
  events: moves.slice(0, count + 1).flatMap(({ events }) => events),
});
const eventsOf = (move: number): ServerMessage => ({
  type: 'gameEvents',
  events: moves[move]!.events,
});

/** The server's end of a connection. */
class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }

  readyState = 0;
  onmessage?: (event: { data: unknown }) => void;
  onclose?: () => void;
  readonly received: ClientMessage[] = [];

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string): void {
    this.received.push(JSON.parse(text));
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
  say(...messages: (ServerMessage | object)[]): void {
    this.readyState = FakeSocket.OPEN;
    for (const message of messages) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  }
}
const hello: ServerMessage = { type: 'hello', version: 1 };

/** Opens the page and joins the room, with a game after this many moves. */
function join(movesMade = 0) {
  const connection = connect(URL);
  FakeSocket.last.say(hello);
  connection.send({ type: 'joinRoom', code: 'H7KM2X', name: 'Ben' });
  FakeSocket.last.say(joined, room, gameAfter(movesMade));
  return connection;
}
/** How long until the page connects again, in milliseconds. */
function waitForRetry(): number {
  const [count, start] = [FakeSocket.all.length, Date.now()];
  vi.advanceTimersToNextTimer();
  expect(FakeSocket.all).toHaveLength(count + 1);
  return Date.now() - start;
}

/** Lets time pass on a connection that works. */
function stayAlive(milliseconds: number): void {
  for (let left = milliseconds; left > 0; left -= 10_000) {
    vi.advanceTimersByTime(Math.min(left, 10_000));
    FakeSocket.last.say({ type: 'alive' });
  }
}

const stored = new Map<string, string>();
let page: EventTarget & { hidden: boolean };
const logged = ['log', 'warn', 'error'] as const;
beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  stored.clear();
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  logged.forEach((method) => vi.spyOn(console, method).mockImplementation(() => {}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Compares the view with the engine's state after a move. */
function expectGameAfter(move: number, { game }: ReturnType<ReturnType<typeof connect>['view']>) {
  const { state, shown } = game!;
  const engine = moves[move]!.state;
  const sorted = (stacks: readonly (readonly number[])[]) => stacks.flat().toSorted((a, b) => a - b);
  expect({
    currentPlayer: state.turn.currentPlayerIndex ?? null,
    score: state.score,
    clueTokens: state.clueTokens,
    strikes: state.strikes.length,
    cardsLeft: state.cardsRemainingInTheDeck,
    hands: state.hands,
    played: sorted(state.playStacks),
    discarded: sorted(state.discardStacks),
  }).toEqual({
    currentPlayer: engine.currentPlayer,
    score: engine.score,
    clueTokens: engine.clueTokens,
    strikes: engine.strikes,
    cardsLeft: engine.cardsLeft,
    hands: engine.hands,
    played: engine.played,
    discarded: sorted([engine.discarded, engine.misplayed]),
  });

  // Every card is shown but the ones in your own hand.
  const hidden = state.deck.map(({ order }) => order).filter((order) => !shown[order]);
  expect(hidden).toEqual(engine.hands[SEAT]);

  const clues = moves.slice(0, move + 1).flatMap(({ events }) =>
    events.flatMap((event) =>
      event.type === 'clue'
        ? [{ ...event.clue, giver: event.playerIndex, target: event.receiverIndex, list: event.orders }]
        : [],
    ),
  );
  expect(state.clues).toMatchObject(clues);
}

test('someone who joins during a game watches it, until they are dealt a hand', () => {
  const { seat: _, ...watched } = gameAfter(3) as Extract<ServerMessage, { type: 'gameStarted' }>;
  const { seat: __, ...around } = room as Extract<ServerMessage, { type: 'room' }>;
  const connection = join();
  FakeSocket.last.say(watched, { ...around, watchers: [{ name: 'Dan', avatar: 'fox' }] });
  const you = () => [0, 1, 2].filter((seat) => isYou(connection.view().game!, seat));
  expect(connection.view()).toMatchObject({ game: { watching: true, seat: 0 }, room: { watchers: [{ name: 'Dan', avatar: 'fox' }] } });
  for (let move = 4; move < moves.length; move++) FakeSocket.last.say(eventsOf(move));
  expect(connection.view().game!.state).toMatchObject({ score: 25, strikes: { length: 1 } });
  expect(you()).toEqual([]);
  FakeSocket.last.say({ type: 'restarted', seat: 0 }, room, gameAfter(0));
  expect(connection.view().game).toMatchObject({ watching: false, seat: SEAT });
  expect(you()).toEqual([SEAT]);
});

test('follows a full game', () => {
  const connection = join();
  const listener = vi.fn();
  connection.subscribe(listener);
  expect(FakeSocket.last.received).toEqual([{ type: 'joinRoom', code: 'H7KM2X', name: 'Ben' }]);
  expect(connection.view()).toMatchObject({ status: 'connected', code: 'H7KM2X', room });
  expect(connection.view().game).toMatchObject({
    number: 7,
    seat: SEAT,
    metadata: { ourPlayerIndex: SEAT },
  });
  expectGameAfter(0, connection.view());

  let deduced = 0;
  for (let move = 1; move < moves.length; move++) {
    FakeSocket.last.say(eventsOf(move));
    expect(connection.view().latest).toEqual(eventsOf(move));
    expect(listener).toHaveBeenCalledTimes(move);
    expectGameAfter(move, connection.view());
    const { hands, deck } = connection.view().game!.state;
    const own = hands[SEAT]!.map((order) => deck[order]!);
    deduced += own.filter(({ suitIndex, rank }) => suitIndex !== undefined && rank).length;
  }
  expect(connection.view().game!.state).toMatchObject({ score: 25, strikes: { length: 1 } });
  // The rules did work out some of your cards, so the check of `shown` means something.
  expect(deduced).toBeGreaterThan(0);

  // A restart begins again from nothing.
  FakeSocket.last.say({ type: 'restarted', seat: 2 });
  expect(connection.view().latest).toEqual({ type: 'restarted', seat: 2 });
  FakeSocket.last.say(gameAfter(0));
  expectGameAfter(0, connection.view());
});

test('accepts plays that the variant keeps secret', () => {
  const connection = connect(URL);
  const secret = { ...variant, variant: { ...variant.variant, throwItInAHole: true } };
  const play = { type: 'play', playerIndex: 0, order: 0 };
  FakeSocket.last.say(hello, joined, { ...gameAfter(0), variant: secret });
  FakeSocket.last.say({ type: 'gameEvents', events: [play] });
  expect(connection.view().status).toBe('connected');
  expect(connection.view().game!.state).toMatchObject({ hole: [0] });
});

test('returns to the same seat and game after a dropped connection', () => {
  const connection = join(19);
  FakeSocket.last.say(eventsOf(20));
  const before = connection.view().game;

  const dropped = FakeSocket.last;
  dropped.close();
  expect(connection.view()).toMatchObject({ status: 'connecting', room, game: before });
  waitForRetry();
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([{ type: 'reconnect', token: TOKEN }]);
  // Not until the seat is back.
  expect(connection.send({ type: 'restart', game: 7 })).toBe(false);
  expect(FakeSocket.last.received).toHaveLength(1);

  // The others made 2 moves in the meantime.
  FakeSocket.last.say(joined, room, gameAfter(22));
  expect(connection.view()).toMatchObject({ status: 'connected', latest: { type: 'gameStarted' } });
  expectGameAfter(22, connection.view());
  dropped.say(eventsOf(23)); // A late message from the old connection.
  expectGameAfter(22, connection.view());
  FakeSocket.last.say(eventsOf(23));
  expectGameAfter(23, connection.view());
  expect(connection.send({ type: 'restart', game: 7 })).toBe(true);
});

test('goes back to the lobby with the others, also if that happened while it was away', () => {
  const connection = join(3);
  const back: ServerMessage = { type: 'returnedToLobby', seat: 0 };
  FakeSocket.last.say(back);
  expect(connection.view()).toMatchObject({ code: 'H7KM2X', room, game: undefined, latest: back });

  FakeSocket.last.say(room, gameAfter(3));
  FakeSocket.last.close();
  expect(connection.view().game).toBeDefined();
  waitForRetry();
  FakeSocket.last.say(hello, joined, room);
  expect([connection.view().status, connection.view().game]).toEqual(['connected', undefined]);
});

test('someone who is removed has no seat, but stays connected', () => {
  const connection = join();
  FakeSocket.last.say({ type: 'returnedToLobby', seat: 0 }, room, { type: 'error', code: 'removed' });
  const { status, code, room: left } = connection.view();
  expect([status, code, left, stored.size]).toEqual(['connected', undefined, undefined, 0]);
  expect(connection.send({ type: 'joinRoom', code: 'H7KM2X', name: 'Ben' })).toBe(true);
});

test('a rejected move changes nothing but the latest event', () => {
  const connection = join();
  const { game } = connection.view();
  const action = { type: 'play', order: cardOrderSchema.parse(5) } as const;
  const move = { type: 'move', game: 7, action } as const;
  for (const code of ['notYourTurn', 'illegalMove', 'serverError'] as const) {
    expect(connection.send(move)).toBe(true);
    expect(FakeSocket.last.received.at(-1)).toEqual(move);
    FakeSocket.last.say({ type: 'error', code });
    expect(connection.view()).toMatchObject({ status: 'connected', latest: { type: 'error', code } });
    expect(connection.view().game).toBe(game);
  }
  FakeSocket.last.say(eventsOf(1));
  expectGameAfter(1, connection.view());
});

test('other messages update only their part of the view', () => {
  const connection = join();
  const { game, latest } = connection.view();
  const changed = { ...room, host: 2 };
  FakeSocket.last.say(changed);
  expect(connection.view().room).toEqual(changed);
  expect(connection.view().latest).toBe(latest);
  const nope: ServerMessage = { type: 'avatarAction', seat: 0, action: 'nope' };
  FakeSocket.last.say(nope);
  expect(connection.view().latest).toEqual(nope);
  expect(connection.view().game).toBe(game);
});

test('a listener that fails does not stop the others', () => {
  const connection = join();
  const listener = vi.fn();
  connection.subscribe(() => {
    throw new Error('A broken screen');
  });
  connection.subscribe(listener);
  FakeSocket.last.say(eventsOf(1));
  expect(listener).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledOnce();
  expectGameAfter(1, connection.view());
});

test('waits longer after each failure, with some randomness', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(1);
  join();
  const waits = () =>
    Array.from({ length: 6 }, () => {
      FakeSocket.last.close();
      return waitForRetry();
    });
  expect(waits()).toEqual([1000, 2000, 4000, 8000, 15_000, 15_000]);
  FakeSocket.last.say(hello); // Reaching the server isn't enough: it may fail to load the game.
  FakeSocket.last.close();
  expect(waitForRetry()).toBe(15_000);
  FakeSocket.last.say(hello, joined);
  stayAlive(29_000); // Nor is getting the seat back, if it doesn't last.
  FakeSocket.last.close();
  expect(waitForRetry()).toBe(15_000);
  FakeSocket.last.say(hello, joined);
  stayAlive(30_000);
  random.mockReturnValue(0);
  expect(waits()).toEqual([500, 1000, 2000, 4000, 7500, 7500]);
});

test('reconnects when the server goes silent, but not before', () => {
  const connection = join();
  const listener = vi.fn();
  connection.subscribe(listener);
  const { game } = connection.view();
  stayAlive(300_000);
  vi.advanceTimersByTime(24_000);
  expect(listener).not.toHaveBeenCalled();
  expect(FakeSocket.all).toHaveLength(1);

  const silent = FakeSocket.last;
  vi.advanceTimersByTime(1000);
  expect(connection.view()).toMatchObject({ status: 'connecting', game });
  expect(silent.readyState).toBe(3);
  waitForRetry();
  // The same when the server can't even be reached.
  vi.advanceTimersByTime(25_000);
  expect(FakeSocket.last.readyState).toBe(3);
  waitForRetry();
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([{ type: 'reconnect', token: TOKEN }]);
});

test('a move that gets no answer reconnects within seconds, and other messages do not', () => {
  const connection = join();
  connection.send({ type: 'avatarAction', action: 'wave' });
  vi.advanceTimersByTime(6000);
  expect(connection.view().status).toBe('connected');
  const restart = { type: 'restart', game: 7 } as const;
  connection.send(restart);
  vi.advanceTimersByTime(4000);
  FakeSocket.last.say(eventsOf(1));
  vi.advanceTimersByTime(20_000);
  expect(connection.view().status).toBe('connected');
  FakeSocket.last.say({ type: 'alive' });
  connection.send(restart);
  vi.advanceTimersByTime(5000);
  expect(connection.view().status).toBe('connecting');
});

test('a page that slept checks its connection as soon as it is seen', () => {
  const connection = join();
  const see = () => page.dispatchEvent(new Event('visibilitychange'));
  const sleep = () => vi.setSystemTime(Date.now() + 60_000); // Its timers stop.
  vi.advanceTimersByTime(3000);
  see();
  vi.advanceTimersByTime(3000);
  expect(connection.view().status).toBe('connected'); // Too short to doubt it.
  sleep();
  see();
  FakeSocket.last.say({ type: 'alive' }); // It came in the meantime.
  vi.advanceTimersByTime(3000);
  expect(connection.view().status).toBe('connected');
  sleep();
  see();
  vi.advanceTimersByTime(2000);
  expect(connection.view().status).toBe('connecting');
});

test('a hidden tab whose connection dies reconnects once, when it is seen', () => {
  join();
  page.hidden = true;
  stayAlive(600_000);
  expect(FakeSocket.all).toHaveLength(1);
  vi.advanceTimersByTime(600_000);
  expect(FakeSocket.all).toHaveLength(1);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(FakeSocket.all).toHaveLength(2);
});

test('waits as long as the server asks when it refuses a reconnect', () => {
  const connection = join();
  FakeSocket.last.close();
  waitForRetry();
  FakeSocket.last.say(hello, { type: 'error', code: 'tooManyAttempts', retryAfterSeconds: 60 });
  expect(connection.view().status).toBe('connecting');
  expect(FakeSocket.last.readyState).toBe(3);
  expect(waitForRetry()).toBeGreaterThanOrEqual(60_000);
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([{ type: 'reconnect', token: TOKEN }]);
});

test('a reload returns to the seat, and gives it up when it no longer exists', () => {
  join();
  const connection = connect(URL);
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([{ type: 'reconnect', token: TOKEN }]);
  FakeSocket.last.say(joined, room, gameAfter(3));
  expectGameAfter(3, connection.view());

  FakeSocket.last.close();
  waitForRetry();
  FakeSocket.last.say(hello, { type: 'error', code: 'seatNotFound' });
  expect(connection.view()).toEqual({
    status: 'connected',
    latest: { type: 'error', code: 'seatNotFound' },
  });
  FakeSocket.last.close();
  waitForRetry();
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([]);
  expect(connection.view().status).toBe('connected'); // Free to join another room.
  expect(stored.size).toBe(0);
});

test('a stored token that the server cannot read is dropped', () => {
  stored.set('hanabi-seat-token', 'damaged');
  const connection = connect(URL);
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([]);
  expect(connection.view().status).toBe('connected');

  stored.set('hanabi-seat-token', TOKEN);
  const refused = connect(URL);
  FakeSocket.last.say(hello, { type: 'error', code: 'invalidMessage' });
  expect(refused.view().status).toBe('connected');
  expect(stored.size).toBe(0);
  // Later, it's only an error.
  FakeSocket.last.say(joined, room, { type: 'error', code: 'invalidMessage' });
  expect(refused.view()).toMatchObject({ code: 'H7KM2X', room });
  expect(stored.size).toBe(1);
});

test('a newer seat from another tab survives when this one is gone', () => {
  join();
  const newer = 'f'.repeat(32);
  stored.set('hanabi-seat-token', newer);
  FakeSocket.last.say({ type: 'error', code: 'seatNotFound' });
  expect([...stored.values()]).toEqual([newer]);
});

test('forgets the seat when asked, also between retries', () => {
  const connection = join();
  FakeSocket.last.close();
  connection.forgetSeat();
  expect(connection.view()).toEqual({ status: 'connecting' });
  expect(stored.size).toBe(0);
  expect(FakeSocket.all).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(1); // The retry is cancelled. This one waits for a message.
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([]);
  expect(connection.view()).toEqual({ status: 'connected' });
});

test('tells the server when it gives up the seat, but keeps the seat of another tab', () => {
  const connection = join();
  const [seat] = FakeSocket.all;
  stored.set('hanabi-seat-token', 'f'.repeat(32));
  connection.forgetSeat();
  expect(seat!.received.at(-1)).toEqual({ type: 'leaveRoom' });
  expect(stored.get('hanabi-seat-token')).toBe('f'.repeat(32));
});

test('a page opened in a hidden tab leaves the seat alone until it is seen', () => {
  page.hidden = true;
  connect(URL);
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.all).toHaveLength(0);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(FakeSocket.all).toHaveLength(1);
});

test('a hidden tab waits until it is seen before it reconnects', () => {
  const connection = join();
  FakeSocket.last.close();
  page.hidden = true;
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.all).toHaveLength(1);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(FakeSocket.all).toHaveLength(2);

  // Forgetting the seat while it waits must not connect twice.
  FakeSocket.last.close();
  page.hidden = true;
  vi.advanceTimersByTime(60_000);
  connection.forgetSeat();
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(FakeSocket.all).toHaveLength(3);
});

test('keeps the seat in memory when storage is full or blocked', () => {
  const fail = () => {
    throw new Error('Storage is blocked');
  };
  vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail });
  const connection = join();
  expectGameAfter(0, connection.view());
  FakeSocket.last.close();
  waitForRetry();
  FakeSocket.last.say(hello);
  expect(FakeSocket.last.received).toEqual([{ type: 'reconnect', token: TOKEN }]);
  FakeSocket.last.say({ type: 'error', code: 'seatNotFound' });
  expect(connection.view().status).toBe('connected');
});

test.each([
  ['https:', 'wss://hanabi.test/socket'],
  ['http:', 'ws://hanabi.test/socket'],
])('connects to the server that sent the page, over %s', (protocol, address) => {
  vi.stubGlobal('location', { protocol, host: 'hanabi.test' });
  connect();
  expect(FakeSocket.last.url).toBe(address);
});

test('stops when the seat was opened elsewhere', () => {
  const connection = join();
  FakeSocket.last.say({ type: 'error', code: 'openedElsewhere' });
  expect(connection.view().status).toBe('openedElsewhere');
  expect(FakeSocket.last.readyState).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
  expect(connection.send({ type: 'restart', game: 7 })).toBe(false);
});

test.each([
  ['a hello of another version', [{ type: 'hello', version: 2 }]],
  ['an unknown message', [hello, { type: 'surprise' }]],
  ['events without a game', [hello, eventsOf(1)]],
  ['events that skip a card', [hello, joined, gameAfter(0), eventsOf(20), eventsOf(30)]],
])('stops and asks for a reload after %s', (_, messages) => {
  const connection = connect(URL);
  FakeSocket.last.say(...messages);
  expect(connection.view().status).toBe('outdated');
  expect(FakeSocket.last.readyState).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
});

test('forgets the old game in a new room', () => {
  const connection = join(3);
  FakeSocket.last.say({ ...joined, code: 'ABCDEF' });
  expect(connection.view()).toMatchObject({ code: 'ABCDEF', room: undefined, game: undefined });
});

test('keeps the token out of the view, the address and the console', () => {
  const connection = join();
  FakeSocket.last.close();
  waitForRetry();
  FakeSocket.last.say(hello, joined, eventsOf(30)); // Fails, and logs why.
  expect(console.error).toHaveBeenCalled();
  const calls = logged.flatMap((method) => vi.mocked(console[method]).mock.calls);
  expect(calls.map(String).join() + JSON.stringify(connection.view())).not.toContain(TOKEN);
  expect(new Set(FakeSocket.all.map(({ url }) => url))).toEqual(new Set([URL]));
});

test('keeps what this browser knew after each turn, and no more', () => {
  const { earlier } = join(moves.length - 1).view().game!;
  expect(earlier).toHaveLength(moves.length - 1);
  earlier.forEach((then, turns) => {
    const { state, shown } = join(turns).view().game!;
    expect(then).toEqual({ state, shown });
    // Your own cards are as unknown as they were.
    for (const order of then.state.hands[1]!) expect(then.shown[order]).toBeUndefined();
  });
});
