import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DANCES, LIFTS, showAvatarActions } from './avatar-actions.ts';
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
/** One for each action, and the ones that open the lists of dances and of lifts. */
let buttons: Fake[];
let dance: Fake;
let list: Fake;
let [dances, lifts]: Fake[] = [];
beforeEach(() => {
  made = new Fake();
  vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'setTimeout'] });
  vi.stubGlobal('document', { createElement: () => new Fake() });
  const listeners: (typeof press)[] = [];
  press = (event) => listeners.forEach((listener) => listener(event));
  vi.stubGlobal('addEventListener', (_: string, listener: typeof press) => listeners.push(listener));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A game of 4, with the player in seat 2. */
function open() {
  const panel = { hidden: true, querySelector: () => made };
  let view: View = { status: 'connected' };
  const listeners: (() => void)[] = [];
  const send = vi.fn(() => view.status === 'connected');
  const act = vi.fn();
  showAvatarActions({ view: () => view, subscribe: (listener: () => void) => (listeners.push(listener), () => {}), send } as never, panel as never, act);
  [dances, lifts] = made.children.slice(-2) as [Fake, Fake];
  [dance, list] = dances.children as [Fake, Fake];
  buttons = [...made.children.slice(0, -2), ...list.children, ...lifts.children[1]!.children];
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listeners.forEach((listener) => listener());
  };
  return { panel, send, act, change, game: { seat: 2, players: ['Ana', 'Ben', 'Cleo', 'Dan'] } };
}

test('there is a button for each action, while there is a game', () => {
  const { panel, change, game } = open();
  // One label has an invisible space to break at.
  const labels = buttons.map(({ text }) => text.replace('\u200b', '').toLowerCase());
  const plain = avatarActionSchema.options.filter((action) => !DANCES.includes(action) && !LIFTS.includes(action));
  expect(labels).toEqual([...plain, ...DANCES.map((dance) => (dance === 'gangnam' ? 'gangnam style' : dance)), 'alternating curls', 'backward lunge', 'shoulder press', 'deadlift', 'sumo squat', 'flex']);
  expect(panel.hidden).toBe(true);
  change({ game });
  expect(panel.hidden).toBe(false);
  change({ game: undefined });
  expect(panel.hidden).toBe(true);
  // Someone who watches first needs an animal.
  const watchers = [{ name: 'Dan', avatar: 'fox' }, { name: 'Eve' }];
  change({ game: { ...game, watching: true }, room: { watchers, watcher: 1 } });
  expect(panel.hidden).toBe(true);
  change({ room: { watchers, watcher: 0 } });
  expect(panel.hidden).toBe(false);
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

test('those who watch have their places after the players’', () => {
  const { act, change, game } = open();
  const watchers = [{ name: 'Dan' }, { name: 'Eve', avatar: 'dog' }, { name: 'Fay', avatar: 'cow' }];
  change({ game, room: { watchers } });
  for (const name of ['Fay', 'Eve', 'Dan']) change({ latest: { type: 'watcherAction', name, action: 'yay' } });
  expect(act.mock.calls).toEqual([[5, 'yay'], [4, 'yay']]); // Dan has no animal yet.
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
  expect(send).toHaveBeenCalledWith({ type: 'avatarAction', action: 'gangnam' });
  expect(shown()).toBe(false);
  dance.click();
  press({ target: made.children[0]! });
  expect(shown()).toBe(false);
  dance.click();
  list.children[0]!.fire('keydown', { key: 'Escape' });
  expect(shown()).toBe(false);
  expect(dance.focus).toHaveBeenCalled();
});

test('in the gym, the lifts take the place of the dances', () => {
  const { send, change, game } = open();
  change({ game, room: { setting: 'river' } });
  expect([dances!.hidden, lifts!.hidden]).toEqual([false, true]);
  dance.click();
  change({ room: { setting: 'gym' } });
  expect([dances!.hidden, lifts!.hidden]).toEqual([true, false]);
  const [lift, choices] = lifts!.children as [Fake, Fake];
  expect(lift.text).toBe('Lift');
  expect(choices.hidden).toBe(true);
  lift.click();
  expect(choices.hidden).toBe(false);
  vi.advanceTimersByTime(1000);
  choices.children[4]!.click();
  expect(send).toHaveBeenCalledWith({ type: 'avatarAction', action: 'squat' });
  expect(choices.hidden).toBe(true);
  // The dances don't come back open.
  change({ room: { setting: 'river' } });
  expect([dances!.hidden, lifts!.hidden, list.hidden]).toEqual([false, true, true]);
});
