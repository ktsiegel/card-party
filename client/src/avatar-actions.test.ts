import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { showAvatarActions } from './avatar-actions.ts';
import type { View } from './connection.ts';
import { avatarActionSchema } from './messages.ts';

interface Button {
  textContent: string;
  click(): void;
}
let buttons: Button[];
beforeEach(() => {
  buttons = [];
  vi.useFakeTimers({ toFake: ['performance', 'setInterval'] });
  vi.stubGlobal('document', {
    createElement: () => {
      const button = { textContent: '', click() {}, addEventListener: (_: string, listener: () => void) => (button.click = listener) };
      return button;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A game of 4, with the player in seat 2. */
function open() {
  const panel = { hidden: true, querySelector: () => ({ append: (...made: Button[]) => (buttons = made) }) };
  let view: View = { status: 'connected' };
  let listener = () => {};
  const send = vi.fn(() => view.status === 'connected');
  const act = vi.fn();
  showAvatarActions({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send } as never, panel as never, act);
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listener();
  };
  return { panel, send, act, change, game: { seat: 2, players: ['Ana', 'Ben', 'Cleo', 'Dan'] } };
}

test('there is a button for each action, while there is a game', () => {
  const { panel, change, game } = open();
  // One label has an invisible space to break at.
  expect(buttons.map(({ textContent }) => textContent.replace('\u200b', '').toLowerCase())).toEqual(avatarActionSchema.options);
  expect(panel.hidden).toBe(true);
  change({ game });
  expect(panel.hidden).toBe(false);
  change({ game: undefined });
  expect(panel.hidden).toBe(true);
  change({ game: { ...game, watching: true } });
  expect(panel.hidden).toBe(true);
});

test('quick taps send one action a second, and one that could not be sent does not count', () => {
  const { send, change, game } = open();
  change({ game, status: 'connecting' });
  buttons[0]!.click();
  change({ status: 'connected' });
  send.mockClear();
  for (let i = 0; i < 25; i++) {
    buttons[1]!.click();
    vi.advanceTimersByTime(100);
  }
  expect(send.mock.calls).toEqual(Array(3).fill([{ type: 'avatarAction', action: 'yay' }]));
});

test('everyone’s actions are played once, at their place clockwise from the player', () => {
  const { act, change, game } = open();
  change({ game });
  for (const seat of [2, 3, 0, 1]) {
    change({ latest: { type: 'avatarAction', seat, action: 'sob' } });
    change({ room: {} }); // Something else, with the same `latest`.
  }
  expect(act.mock.calls).toEqual([[0, 'sob'], [1, 'sob'], [2, 'sob'], [3, 'sob']]);
});

test('anyone named Varun or VKG swings a golf club every 2 minutes', () => {
  const { act, change, send } = open();
  vi.advanceTimersByTime(121_000);
  change({ game: { seat: 2, players: ['varun', 'Varuna', 'Cleo', 'VKG 2'] } });
  vi.advanceTimersByTime(118_000);
  expect(act).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2000);
  expect(act.mock.calls).toEqual([[2, 'golf'], [1, 'golf']]);
  expect(send).not.toHaveBeenCalled();
});
