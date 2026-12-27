import { afterEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { avatarSchema } from './messages.ts';
import { onlookersOf, showChooser, showWatching } from './watching.ts';

afterEach(() => void vi.unstubAllGlobals());

function open() {
  const note = { textContent: '' };
  let press = () => {};
  const button = { hidden: false, addEventListener: (_: string, listener: () => void) => (press = listener) };
  const customize = { hidden: false };
  const box = { hidden: false, classList: { toggle: vi.fn() }, querySelector: (tag: string) => (tag === 'p' ? note : tag === '.exit' ? button : customize) };
  let view: View = { status: 'connected' };
  let listener = () => {};
  const leave = vi.fn();
  showWatching({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}) }, box as never, leave);
  return {
    box, button, customize, leave,
    press: () => press(),
    text: () => note.textContent.replace(/[\u2068\u2069]/g, ''),
    dress(avatar: string) {
      view = { ...view, room: { watchers: [{ name: 'Dan', avatar }], watcher: 0 } as never };
      listener();
    },
    show(players: number, watching: boolean, ...watchers: string[]) {
      view = { ...view, game: { players: Array(players).fill('Ana'), watching } as never, room: { watchers: watchers.map((name) => ({ name })) } as never };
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
  const { box, button, customize, leave, press, text, show, dress } = open();
  show(4, true, 'Dan');
  expect([box.hidden, button.hidden, text()]).toEqual([false, false, 'Watching until the next game.']);
  expect(customize.hidden).toBe(true);
  show(4, true, 'Dan', 'Eve');
  expect(text()).toBe('Watching until a seat is free.');
  dress('fox');
  expect(customize.hidden).toBe(false);
  press();
  expect(leave).toHaveBeenCalledOnce();
});

test('those with an animal are in the picture, and whoever looks is the first', () => {
  const watchers = [{ name: 'Dan', avatar: 'fox' }, { name: 'Eve' }, { name: 'Fay', avatar: 'cow', hat: 'cap' }];
  const names = (watcher?: number) => onlookersOf({ watchers, watcher } as never).map(({ name }) => name);
  expect(names()).toEqual(['Dan', 'Fay']);
  expect(names(1)).toEqual(['Dan', 'Fay']);
  expect(names(2)).toEqual(['Fay', 'Dan']);
  expect(onlookersOf(undefined)).toEqual([]);
});

/** Just enough of an element. */
class Fake {
  textContent = '';
  open = false;
  style = { setProperty() {} };
  attributes: Record<string, string> = {};
  listeners: Record<string, (event: object) => void> = {};
  children: Fake[] = [];
  parts: Record<string, Fake> = {};
  append(...all: Fake[]) {
    this.children.push(...all);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  getAttribute(name: string) {
    return this.attributes[name];
  }
  addEventListener(type: string, listener: (event: object) => void) {
    this.listeners[type] = listener;
  }
  querySelector(selector: string) {
    return (this.parts[selector] ??= new Fake());
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.listeners['close']!({});
  }
  click() {
    this.listeners['click']!({});
  }
}

test('someone who watches picks an animal that nobody has, and is asked until they have one', () => {
  vi.stubGlobal('document', { createElement: () => new Fake() });
  const dialog = new Fake();
  const [send, leave] = [vi.fn(), vi.fn()];
  let view: View = { status: 'connected' };
  let listener = () => {};
  showChooser({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send }, dialog as never, leave);
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listener();
  };
  const room = (avatar?: string) => ({
    players: [{ name: 'Ana', avatar: 'fox' }, { name: 'Ben', avatar: 'cow' }],
    watchers: [{ name: 'Dan', avatar: 'bear' }, { name: 'Eve', avatar }],
    watcher: 1,
  });
  const problem = dialog.querySelector('[role=alert]');
  expect(dialog.open).toBe(false);
  change({ game: { watching: false }, room: { ...room(), watcher: undefined } });
  expect(dialog.open).toBe(false);
  change({ game: { watching: true }, room: room() });
  expect(dialog.open).toBe(true);

  const buttons = dialog.querySelector('div').children;
  const button = (animal: string) => buttons[avatarSchema.options.indexOf(animal as never)]!;
  expect(avatarSchema.options.filter((animal) => button(animal).attributes['aria-disabled'] === 'true').sort()).toEqual(['bear', 'cow', 'fox']);
  button('bear').click();
  expect(send).not.toHaveBeenCalled();
  button('dog').click();
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'chooseAvatar', avatar: 'dog' });
  // Someone was faster.
  change({ latest: { type: 'error', code: 'avatarTaken' } });
  expect(problem.textContent).toMatch('Pick another');
  dialog.close(); // As by a second Escape.
  expect(dialog.open).toBe(true);
  dialog.querySelector(':scope > button').click();
  expect(leave).toHaveBeenCalledOnce();
  change({ room: room('sheep') });
  expect(dialog.open).toBe(false);
});
