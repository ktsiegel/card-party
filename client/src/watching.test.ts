import { expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { showWatching } from './watching.ts';

function open() {
  const note = { textContent: '' };
  let press = () => {};
  const button = { hidden: false, addEventListener: (_: string, listener: () => void) => (press = listener) };
  const box = { hidden: false, classList: { toggle: vi.fn() }, querySelector: (tag: string) => (tag === 'p' ? note : button) };
  let view: View = { status: 'connected' };
  let listener = () => {};
  const leave = vi.fn();
  showWatching({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}) }, box as never, leave);
  return {
    box, button, leave,
    press: () => press(),
    text: () => note.textContent.replace(/[\u2068\u2069]/g, ''),
    show(players: number, watching: boolean, ...watchers: string[]) {
      view = { ...view, game: { players: Array(players).fill('Ana'), watching } as never, room: { watchers } as never };
      listener();
    },
  };
}

test('the players see who is watching, and only then', () => {
  const { box, button, text, show } = open();
  expect(box.hidden).toBe(true);
  show(3, false);
  expect(box.hidden).toBe(true);
  show(3, false, '<b>Dan</b>');
  expect([box.hidden, button.hidden, text()]).toEqual([false, true, '<b>Dan</b> is watching']);
  show(3, false, 'Dan', 'Eve', 'Fay');
  expect(text()).toBe('Dan, Eve, and Fay are watching');
});

test('someone who watches learns when they can play, and can leave', () => {
  const { box, button, leave, press, text, show } = open();
  show(4, true, 'Dan');
  expect([box.hidden, button.hidden, text()]).toEqual([false, false, 'You’re watching. You can play in the next game.']);
  show(4, true, 'Dan', 'Eve');
  expect(text()).toBe('You’re watching. You can play once there’s a free seat.');
  press();
  expect(leave).toHaveBeenCalledOnce();
});
