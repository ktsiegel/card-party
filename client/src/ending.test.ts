import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import perfect from './connection.game.json';
import { connect } from './connection.ts';
import { showEnding, strikesOf } from './ending.ts';
// Whole games from the Rust engine (server/examples/agreement_games.rs), as seat 1 was sent them:
// all events before the last move, and those of the last move.
import games from './ending.games.json';
import type { ServerMessage } from './messages.ts';

const all: Record<keyof typeof games | 'perfect', { players: number; rules: unknown; before: unknown[]; last: unknown[] }> = {
  ...games,
  perfect: {
    players: 3,
    rules: perfect.rules,
    before: perfect.moves.slice(0, -1).flatMap(({ events }): unknown[] => events),
    last: perfect.moves.at(-1)!.events,
  },
};
const events = z.array(gameEventSchema);
const start = ({ players, rules, before }: (typeof all)['deck'], last: unknown[] = []): ServerMessage => ({
  type: 'gameStarted',
  game: 1,
  variant: variantRulesSchema.parse(rules),
  players: ['Ana', 'Ben', 'Cleo', 'Dee', 'Eli'].slice(0, players),
  seat: 1,
  events: events.parse([...before, ...last]),
});
const move = (last: unknown[]): ServerMessage => ({ type: 'gameEvents', events: events.parse(last) });

let socket: { onmessage(event: { data: string }): void; onclose(): void };
const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
const enter = (code = 'H7KM2X') => say({ type: 'hello', version: 1 }, { type: 'joined', code, token: '0'.repeat(32) });

let focused: { id: string } | undefined;
/** The rules, while someone has them open. */
let reading: { addEventListener(name: string, listener: () => void): void } | undefined;

/** Shows the ending before the browser enters the room, or once it already has this game. */
function open(game?: ServerMessage) {
  const listeners = new Map<string, () => void>();
  const part = () => ({
    textContent: '',
    addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
  });
  const button = { hidden: true, focus: vi.fn(), addEventListener: (_: string, listener: () => void) => listeners.set('leave', listener) };
  const parts = { h2: part(), b: part(), span: part(), '#ending-note': part(), '#ending-close': part() };
  const dialog = {
    open: false,
    show: () => (dialog.open = true),
    close: () => (dialog.open = false),
    addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
    querySelector: (selector: keyof typeof parts) => parts[selector],
  };
  const connection = connect('wss://hanabi.test/socket');
  const show = () => showEnding(connection, dialog as never, button as never, () => connection.forgetSeat());
  if (game) {
    enter();
    say(game);
    show();
  } else {
    show();
    enter();
  }
  const { h2, b, span, '#ending-note': note } = parts;
  return {
    button,
    press: (name = 'click') => listeners.get(name)?.(),
    /** What it says, or undefined while it is hidden. */
    text: () => (dialog.open ? [h2.textContent, b.textContent + span.textContent, note.textContent] : undefined),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  reading = undefined;
  focused = undefined;
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {}, querySelector: () => reading, get activeElement() { return focused; } });
  vi.stubGlobal('WebSocket', class {
    onmessage() {}
    onclose() {}
    constructor() {
      socket = this;
    }
    send() {}
    close() {}
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const HIDDEN = 'This variant hides failed plays, so the exact score isn’t shown.';
test.each([
  ['perfect', ['A perfect score', '25 of 25', '']],
  ['deck', ['The deck ran out', '24 of 25', '']],
  // In the last round, but before everyone had a last turn.
  ['noPoints', ['No more points were possible', '29 of 30', '']],
  // 31 plays, of which two failed: not a perfect score, but seat 1 isn't told.
  ['hole', ['The deck ran out', 'Up to 30 of 30', HIDDEN]],
] as const)('%s: appears with the last move, and is the same after a reconnect', (name, expected) => {
  const { text } = open();
  expect(text()).toBeUndefined();
  say(start(all[name]));
  expect(text()).toBeUndefined();
  say(move(all[name].last));
  expect(text()).toEqual(expected);

  socket.onclose();
  expect(text()).toEqual(expected);
  vi.advanceTimersToNextTimer();
  enter();
  say(start(all[name], all[name].last));
  expect(text()).toEqual(expected);

  // The page was reloaded.
  const reloaded = open();
  say(start(all[name], all[name].last));
  expect(reloaded.text()).toEqual(expected);
});

test('counts only the strikes that the players know of', () => {
  const { view } = connect('wss://hanabi.test/socket');
  enter();
  const strikes = () => strikesOf(view().game!);
  say(start(all.strikes));
  expect(strikes()).toBe(2);
  say(move(all.strikes.last));
  expect(strikes()).toBe(3);
  // Two of these plays failed.
  say(start(all.hole, all.hole.last));
  expect(strikes()).toBe(0);
  say(start(all.hole, [{ type: 'gameOver', endCondition: 'strikeout', voters: [] }]));
  expect(strikes()).toBe(3);
});

test('shows a game that was already over', () => {
  const { text } = open(start(all.deck, all.deck.last));
  expect(text()).toEqual(['The deck ran out', '24 of 25', '']);
});

test('a new game clears it, and shows its own ending', () => {
  const { text } = open();
  say(start(all.noPoints, all.noPoints.last));
  expect(text()).toBeDefined();
  say(start(all.deck));
  expect(text()).toBeUndefined();
  say(move(all.deck.last));
  expect(text()).toEqual(['The deck ran out', '24 of 25', '']);
});

test.each(['click', 'cancel'])('%s closes it, also after a reconnect, but not the end of another game', (name) => {
  const { text, press } = open();
  const over = start(all.deck, all.deck.last);
  say(over);
  press(name);
  expect(text()).toBeUndefined();

  socket.onclose();
  vi.advanceTimersToNextTimer();
  enter();
  say(over);
  expect(text()).toBeUndefined();

  say({ ...over, game: 2 } as ServerMessage);
  expect(text()).toBeDefined();
  press(name);
  // The same number in another room.
  socket.onclose();
  vi.advanceTimersToNextTimer();
  enter('ABCDEF');
  say({ ...over, game: 2 } as ServerMessage);
  expect(text()).toBeDefined();
});

test('after the bomb has blown up, there is only a button to leave', () => {
  const { text, button, press } = open();
  say(start(all.strikes));
  expect(button.hidden).toBe(true);
  focused = { id: 'how' }; // The rules, which it replaces.
  say(move(all.strikes.last));
  expect([text(), button.hidden]).toEqual([undefined, false]);
  expect(button.focus).toHaveBeenCalledOnce();
  press('leave');
  expect([text(), button.hidden]).toEqual([undefined, true]);
});

test('names no cause for an ending that our server never sends', () => {
  const { text } = open();
  say(start(all.deck, [{ type: 'gameOver', endCondition: 'timeout', playerIndex: 0, voters: [] }]));
  expect(text()).toEqual(['The game ended early', '0 of 25', 'A game that ends early scores zero.']);
});

test('the end waits until the rules are closed, unless a new game has begun', () => {
  for (const again of [false, true]) {
    let close = () => {};
    reading = { addEventListener: (_, listener) => (close = listener) };
    const { text } = open();
    say(start(all.perfect));
    say(move(all.perfect.last));
    expect(text()).toBeUndefined();
    if (again) say(start(all.perfect));
    close();
    expect(text()?.[0]).toBe(again ? undefined : 'A perfect score');
  }
});
