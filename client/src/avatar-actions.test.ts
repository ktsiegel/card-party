import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DANCES, showAvatarActions } from './avatar-actions.ts';
import type { View } from './connection.ts';
import { avatarActionSchema } from './messages.ts';

/** Just enough of an element, whose events go up to its parents. */
class Fake {
  hidden = false;
  text = '';
  children: Fake[] = [];
  attributes: Record<string, string> = {};
  listeners: Record<string, ((event: object) => void)[]> = {};
  parent?: Fake;
  focus = vi.fn();
  append(...content: (Fake | string)[]) {
    for (const each of content) {
      if (typeof each === 'string') this.text += each;
      else this.children.push(Object.assign(each, { parent: this }));
    }
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  addEventListener(type: string, listener: (event: object) => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  contains(other: Fake): boolean {
    return other === this || this.children.some((child) => child.contains(other));
  }
  fire(type: string, event: object = {}) {
    for (let at: Fake | undefined = this; at; at = at.parent) for (const listener of at.listeners[type] ?? []) listener({ target: this, stopPropagation() {}, ...event });
  }
  click() {
    this.fire('click');
  }
}
let made: Fake;
/** A press anywhere on the page. */
let press: (event: { target: Fake }) => void;
/** One for each action, and the one that opens the list of dances. */
let buttons: Fake[];
let dance: Fake;
let list: Fake;
beforeEach(() => {
  made = new Fake();
  vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'setTimeout'] });
  vi.stubGlobal('document', { createElement: () => new Fake() });
  vi.stubGlobal('addEventListener', (_: string, listener: typeof press) => (press = listener));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A game of 4, with the player in seat 2. */
function open() {
  const panel = { hidden: true, querySelector: () => made };
  let view: View = { status: 'connected' };
  let listener = () => {};
  const send = vi.fn(() => view.status === 'connected');
  const act = vi.fn();
  showAvatarActions({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send } as never, panel as never, act);
  const dances = made.children.at(-1)!;
  [dance, list] = dances.children as [Fake, Fake];
  buttons = [...made.children.slice(0, -1), ...list.children];
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listener();
  };
  return { panel, send, act, change, game: { seat: 2, players: ['Ana', 'Ben', 'Cleo', 'Dan'] } };
}

test('there is a button for each action, while there is a game', () => {
  const { panel, change, game } = open();
  // One label has an invisible space to break at.
  const labels = buttons.map(({ text }) => text.replace('\u200b', '').toLowerCase());
  expect(labels).toEqual([...avatarActionSchema.options.filter((action) => !DANCES.includes(action)), ...DANCES.slice(0, -1), 'the wave']);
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

test('the dances are in a list, which goes away once one is picked, or something else is pressed', () => {
  const { send, change, game } = open();
  change({ game });
  const shown = () => {
    expect(dance.attributes['aria-expanded']).toBe(`${!list.hidden}`);
    return !list.hidden;
  };
  expect(shown()).toBe(false);
  dance.click();
  expect(shown()).toBe(true);
  dance.click();
  expect(shown()).toBe(false);
  dance.click();
  press({ target: list.children[0]! });
  expect(shown()).toBe(true);
  vi.advanceTimersByTime(1000);
  list.children[1]!.click();
  expect(send).toHaveBeenCalledWith({ type: 'avatarAction', action: 'robot' });
  expect(shown()).toBe(false);
  dance.click();
  press({ target: made.children[0]! });
  expect(shown()).toBe(false);
  dance.click();
  list.children[0]!.fire('keydown', { key: 'Escape' });
  expect(shown()).toBe(false);
  expect(dance.focus).toHaveBeenCalled();
});

test('the wave goes round the table twice, clockwise from the player who starts it', () => {
  const { act, change, game } = open();
  change({ game });
  change({ latest: { type: 'avatarAction', seat: 1, action: 'cheer' } });
  expect(act.mock.calls).toEqual([[3, 'cheer']]);
  vi.advanceTimersByTime(700);
  expect(act.mock.calls).toEqual([[3, 'cheer'], [0, 'cheer'], [1, 'cheer']]);
  vi.advanceTimersByTime(10_000);
  expect(act.mock.calls.map(([place]) => place)).toEqual([3, 0, 1, 2, 3, 0, 1, 2]);
});
