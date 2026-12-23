import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import perfect from './connection.game.json';
import { connect } from './connection.ts';
import { showEnding } from './ending.ts';
// Whole games from the Rust engine (server/examples/agreement_games.rs), as seat 1 was sent them:
// all events before the last move, and those of the last move.
import games from './ending.games.json';
import type { ServerMessage } from './messages.ts';

const all: Record<keyof typeof games | 'perfect', { players: number; rules: unknown; before: unknown[]; last: unknown[] }> = {
  ...games,
  perfect: {
    players: 3,
    rules: perfect.rules,
    before: perfect.moves.slice(0, -1).flatMap(({ events }) => events),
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
const enter = () => say({ type: 'hello', version: 1 }, { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });

function open() {
  const part = () => ({ textContent: '', addEventListener: (_: string, listener: () => void) => (press = listener) });
  let press = () => {};
  const parts = { h2: part(), b: part(), span: part(), '#ending-note': part(), button: part() };
  const dialog = {
    open: false,
    show: () => (dialog.open = true),
    close: () => (dialog.open = false),
    querySelector: (selector: keyof typeof parts) => parts[selector],
  };
  const connection = connect('wss://hanabi.test/socket');
  showEnding(connection, dialog as never, () => connection.forgetSeat());
  enter();
  const { h2, b, span, '#ending-note': note } = parts;
  return {
    press: () => press(),
    /** What it says, or undefined while it is hidden. */
    text: () => (dialog.open ? [h2.textContent, b.textContent + span.textContent, note.textContent] : undefined),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('document', { hidden: false, removeEventListener() {} });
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
  // Five cards were played before the third strike.
  ['strikes', ['The bomb blew up', '0 of 25', 'Three strikes, so the score is zero.']],
  // In the last round, but before everyone had a last turn.
  ['noPoints', ['No more points were possible', '29 of 30', '']],
  // 30 plays, of which one failed. That isn't a perfect score, and seat 1 can't know.
  ['hole', ['No more points were possible', 'Up to 30 of 30', HIDDEN]],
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

test('a new game clears it, and shows its own ending', () => {
  const { text } = open();
  say(start(all.strikes, all.strikes.last));
  expect(text()).toBeDefined();
  say(start(all.deck));
  expect(text()).toBeUndefined();
  say(move(all.deck.last));
  expect(text()).toEqual(['The deck ran out', '24 of 25', '']);
});

test('the button leaves, which here gives up the seat', () => {
  const { text, press } = open();
  say(start(all.deck, all.deck.last));
  press();
  expect(text()).toBeUndefined();
});

test('names no cause for an ending that our server never sends', () => {
  const { text } = open();
  say(start(all.deck, [{ type: 'gameOver', endCondition: 'timeout', playerIndex: 0, voters: [] }]));
  expect(text()).toEqual(['The game ended early', '0 of 25', 'A game that ends early scores zero.']);
});
