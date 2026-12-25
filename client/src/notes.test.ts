import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
// A rainbow game of 3, as the player in seat 1 saw it. See connection.test.ts.
import recorded from './connection.game.json';
import { type Connection, connect } from './connection.ts';
import { gameKey, makeNotes } from './notes.ts';

const moves = recorded.moves.map((move) => z.array(gameEventSchema).parse(move.events));
let socket: { onmessage(event: { data: string }): void };
let stored: Map<string, string>;
let connection: Connection;
const say = (message: object) => socket.onmessage({ data: JSON.stringify(message) });
/** The recorded game after some moves. `change` is for another deal. */
const start = (last: number, change = (events: object[]) => events) =>
  say({ type: 'gameStarted', game: 7, variant: variantRulesSchema.parse(recorded.rules), players: ['Ana', 'Ben', 'Cleo'], seat: 1, events: change(moves.slice(0, last + 1).flat()) });

/** Loads the page. */
function load() {
  connection = connect('wss://hanabi.test/socket');
  say({ type: 'hello', version: 1 });
  say({ type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
  return makeNotes(connection);
}

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('WebSocket', class {
    onmessage() {}
    constructor() {
      socket = this;
    }
    send() {}
    close() {}
  });
});

test('a game is recognized from its first move to its last', () => {
  load();
  start(0);
  const key = gameKey(connection.view().game!);
  expect(key).not.toContain('undefined'); // Never one of your own cards, which are shown later.
  for (const events of moves.slice(1)) {
    say({ type: 'gameEvents', events });
    expect(gameKey(connection.view().game!)).toBe(key);
  }
});

test('notes come back after a reload, and not in another game', () => {
  let notes = load();
  notes.write(5, 'no game yet');
  start(3);
  expect(notes.of(5)).toBe('');
  const changed = vi.fn();
  notes.subscribe(changed);
  notes.write(5, 'red or green');
  notes.write(6, 'not 5');
  notes.write(6, ' ');
  expect(changed).toHaveBeenCalledTimes(3);

  notes = load();
  start(20);
  expect([notes.of(5), notes.of(6)]).toEqual(['red or green', '']);

  // The same friends in the same seats, with one card dealt differently.
  start(0, (events) => events.map((event) => ('order' in event && event.order === 0 ? { ...event, identity: { suitIndex: 0, rank: 5 } } : event)));
  expect(notes.of(5)).toBe('');
  start(20);
  expect(notes.of(5)).toBe('red or green');
});

test.each(['nonsense', '{"game":1}'])('damaged notes are left out: %s', (text) => {
  stored.set('hanabi-notes', text);
  const notes = load();
  start(0);
  expect(notes.of(5)).toBe('');
  notes.write(5, 'red');
  expect(notes.of(5)).toBe('red');
});

test('without storage, notes last until a reload', () => {
  vi.stubGlobal('localStorage', undefined);
  const notes = load();
  start(0);
  notes.write(5, 'red');
  expect(notes.of(5)).toBe('red');
});
