import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { showRestart } from './restart.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Ben, in seat 1 of game 7, with the button on the page. */
function open() {
  const part = () => {
    let click = () => {};
    return { hidden: true, textContent: '', addEventListener: (_: string, listener: () => void) => (click = listener), press: () => click() };
  };
  const [button, again, no, yes, lobby, note, watchers] = [part(), part(), part(), part(), part(), part(), part()];
  const dialog = {
    open: false,
    showModal: () => (dialog.open = true),
    close: () => (dialog.open = false),
    querySelector: (id: string) => ({ '#restart-no': no, '#restart-yes': yes, '#restart-lobby': lobby, '#restart-watchers': watchers })[id],
  };
  const game = (number: number, seat = 1) => ({ number, seat, players: ['<b>Ana</b>', 'Ben'], state: { log: [{ type: 'gameOver' }] } }) as unknown as NonNullable<View['game']>;
  let view: View = { status: 'connected' };
  let listener = () => {};
  const send = vi.fn(() => view.status === 'connected');
  const connection = { view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send };
  showRestart(connection as never, button as never, again as never, dialog as never, note as never);
  const change = (changes: Partial<View>) => {
    view = { ...view, ...changes };
    listener();
  };
  const latest = (message: object) => change({ latest: message as never });
  expect(button.hidden).toBe(true); // There is no game yet.
  change({ game: game(7) });
  expect(button.hidden).toBe(false);
  return { button, again, no, yes, lobby, note, watchers, dialog, game, send, change, latest };
}

test('restarts only after a Yes', () => {
  const { button, no, yes, dialog, send } = open();
  button.press();
  expect(dialog.open).toBe(true);
  no.press();
  expect(dialog.open).toBe(false);
  button.press();
  expect(send).not.toHaveBeenCalled();
  yes.press();
  expect(dialog.open).toBe(false);
  expect(send.mock.calls).toEqual([[{ type: 'restart', game: 7 }]]);
});

test('plays again without asking, as the game is over', () => {
  const { again, dialog, note, send, latest } = open();
  again.press();
  expect([dialog.open, send.mock.calls]).toEqual([false, [[{ type: 'restart', game: 7 }]]]);
  latest({ type: 'error', code: 'any' });
  expect(note.textContent).toBe('The game couldn’t be restarted. Try again.');
});

test('says who restarted, by their seat in the old game, and for a few seconds', () => {
  const { note, game, change, latest } = open();
  latest({ type: 'restarted', seat: 0 });
  change({ game: game(8, 0), latest: { type: 'gameStarted' } as never });
  expect(note.textContent).toBe('<b>Ana</b> restarted the game');
  vi.advanceTimersByTime(5000);
  latest({ type: 'restarted', seat: 0 });
  expect(note.textContent).toBe('You restarted the game');
  vi.advanceTimersByTime(5000);
  expect(note.textContent).not.toBe('');
  vi.advanceTimersByTime(1000);
  expect(note.textContent).toBe('');
});

test('says who flipped the table, if the game wasn’t over', () => {
  const { note, game, change, latest } = open();
  change({ game: { ...game(7), state: { log: [{ type: 'play' }] } } as never });
  latest({ type: 'restarted', seat: 0 });
  expect(note.textContent).toBe('<b>Ana</b> flipped the table and restarted the game');
  latest({ type: 'restarted', seat: 1 });
  expect(note.textContent).toBe('You flipped the table and restarted the game');
});

test('says that whoever watches can then play, and gives them no button', () => {
  const { again, button, note, watchers, game, change, latest } = open();
  change({ room: { watchers: [] } as never });
  expect(watchers.hidden).toBe(true);
  change({ room: { watchers: [{ name: 'Dan' }] } as never });
  expect(watchers.hidden).toBe(false);
  expect(again.hidden).toBe(false);
  change({ game: { ...game(7, 0), watching: true } });
  expect([button.hidden, again.hidden]).toEqual([true, true]);
  latest({ type: 'restarted', seat: 0 });
  expect(note.textContent).toBe('<b>Ana</b> restarted the game');
});

test('takes everyone back to the lobby, and says who did', () => {
  const { button, lobby, note, dialog, game, send, change, latest } = open();
  button.press();
  lobby.press();
  expect([dialog.open, send.mock.calls]).toEqual([false, [[{ type: 'returnToLobby', game: 7 }]]]);
  latest({ type: 'error', code: 'any' });
  expect(note.textContent).toBe('Going back to the lobby didn’t work. Try again.');
  button.press();
  change({ game: undefined, latest: { type: 'returnedToLobby', seat: 0 } as never });
  expect([dialog.open, button.hidden, note.textContent]).toEqual([false, true, '<b>Ana</b> took everyone back to the lobby']);
  change({ game: game(8) });
  change({ game: undefined, latest: { type: 'returnedToLobby', seat: 1 } as never });
  expect(note.textContent).toBe('You took everyone back to the lobby');
});

test('someone else’s restart takes the question away, and so does losing the connection', () => {
  const { button, dialog, game, change } = open();
  button.press();
  change({ game: game(7) }); // A move in the same game.
  expect(dialog.open).toBe(true);
  change({ game: game(8) });
  expect(dialog.open).toBe(false);
  button.press();
  change({ status: 'connecting' });
  expect(dialog.open).toBe(false);
});

test('says why it didn’t work, but only about a restart', () => {
  const { button, yes, note, change, latest } = open();
  const error = (more = {}) => latest({ type: 'error', code: 'any', ...more });
  error();
  expect(note.textContent).toBe('');
  const restart = () => (button.press(), yes.press());
  restart();
  latest({ type: 'gameEvents' });
  latest({ type: 'dinged' });
  error({ retryAfterSeconds: 3 });
  expect(note.textContent).toBe('It’s too soon to restart. Try again in 3 seconds.');
  restart();
  error();
  expect(note.textContent).toBe('The game couldn’t be restarted. Try again.');
  restart();
  change({ status: 'connecting' });
  expect(note.textContent).toBe('The connection dropped, so the restart may not have worked.');
  restart();
  expect(note.textContent).toBe('You’re not connected right now. Try again in a moment.');
});
