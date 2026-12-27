import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { showHatPicker } from './hat-picker.ts';

/** Just enough of an element. */
class FakeElement {
  open = false;
  text = '';
  children: FakeElement[] = [];
  readonly style = { setProperty() {} };
  readonly attributes: Record<string, string> = {};
  readonly parts: Record<string, FakeElement> = {};
  click = () => {};
  append(...children: (FakeElement | string)[]) {
    for (const child of children) {
      if (typeof child === 'string') this.text += child;
      else this.children.push(child);
    }
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  getAttribute(name: string) {
    return this.attributes[name];
  }
  addEventListener(_: string, listener: () => void) {
    this.click = listener;
  }
  querySelector(selector: string) {
    return (this.parts[selector] ??= new FakeElement());
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
}
beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => new FakeElement() });
  vi.stubGlobal('location', { hash: '' });
});
afterEach(() => void vi.unstubAllGlobals());

const players = [{ name: 'Ana', avatar: 'fox' }, { name: 'Ben', avatar: 'bear', hat: 'earmuffs' }];
const inLobby = { game: undefined, room: { seat: 0, players, watchers: [] } };
const watched = (...watchers: object[]) => ({ game: { watching: true, seat: 0 }, room: { players, watchers, watcher: 0 } });

function start(first: object) {
  let view = { status: 'connected', ...first } as unknown as View;
  let listener = () => {};
  const send = vi.fn();
  const dialog = new FakeElement();
  const opener = new FakeElement();
  showHatPicker({ view: () => view, subscribe: (next: () => void) => ((listener = next), () => {}), send }, dialog as never, [new FakeElement(), opener] as never);
  const hats = dialog.querySelector('#hats').children;
  return {
    dialog, opener, send,
    change(next: object) {
      view = { ...view, ...next } as View;
      listener();
    },
    pick: (name: string) => hats.find(({ text }) => text === name)!.click(),
    pressed: () => hats.filter(({ attributes }) => attributes['aria-pressed'] === 'true').map(({ text }) => text),
  };
}

test('a hat can be picked in the lobby', () => {
  const { dialog, opener, send, change, pick, pressed } = start(inLobby);
  expect(dialog.open).toBe(false);
  opener.click();
  expect(dialog.open).toBe(true);
  expect(pressed()).toEqual(['None']);
  pick('Crown');
  expect(send).toHaveBeenLastCalledWith({ type: 'chooseHat', hat: 'crown' });
  change({ room: { ...inLobby.room, players: [{ ...players[0], hat: 'crown' }, players[1]] } });
  expect(pressed()).toEqual(['Crown']);
  pick('None');
  expect(send).toHaveBeenLastCalledWith({ type: 'chooseHat', hat: undefined });
  change({ status: 'connecting' });
  pick('Crown');
  expect(send).toHaveBeenCalledTimes(2);
  dialog.querySelector('#hat-close').click();
  expect(dialog.open).toBe(false);
});

test('someone who watches can pick one too, once they have an animal, but nobody who plays', () => {
  const { dialog, opener, send, change, pick, pressed } = start(watched({ name: 'Eve' }));
  opener.click();
  expect(dialog.open).toBe(false);
  change(watched({ name: 'Eve', avatar: 'dog', hat: 'bow' }));
  opener.click();
  expect(dialog.open).toBe(true);
  expect(pressed()).toEqual(['Hair bow']);
  pick('Crown');
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'chooseHat', hat: 'crown' });
  // She is dealt into the next game.
  change({ game: { watching: false, seat: 0 }, room: inLobby.room });
  expect(dialog.open).toBe(false);
  opener.click();
  expect(dialog.open).toBe(false);
});
