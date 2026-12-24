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
  const [button, no, yes, note] = [part(), part(), part(), part()];
  const dialog = {
    open: false,
    showModal: () => (dialog.open = true),
    close: () => (dialog.open = false),
    querySelector: (id: string) => ({ '#restart-no': no, '#restart-yes': yes })[id],
  };
  const game = (number: number, seat = 1) => ({ number, seat, players: ['<b>Ana</b>', 'Ben'] }) as unknown as NonNullable<View['game']>;
  let view: View = { status: 'connected' };
  let listener = () => {};
  const send = vi.fn(() => view.status === 'connected');
  const connection = { view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send };
  showRestart(connection as never, button as never, dialog as never, note as never);
  const change = (changes: Partial<View>) => {
    view = { ...view, ...changes };
    listener();
  };
  const latest = (message: object) => change({ latest: message as never });
  expect(button.hidden).toBe(true); // There is no game yet.
  change({ game: game(7) });
  expect(button.hidden).toBe(false);
  return { button, no, yes, note, dialog, game, send, change, latest };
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
