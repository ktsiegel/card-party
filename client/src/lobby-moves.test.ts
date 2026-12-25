import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { showLobbyMoves } from './lobby-moves.ts';

/** A picture of an animal in the lobby, or a canvas over it. */
class FakeElement {
  [key: string]: unknown;
  clientWidth = 100;
  clientHeight = 150;
  width = 300;
  height = 150;
  parentElement: FakeElement | undefined;
  child: FakeElement | undefined;
  drawImage = vi.fn();
  clearRect() {}
  getContext = () => this;
  querySelector = () => this;
  append(child: FakeElement) {
    this.child = child;
    child.parentElement = this;
  }
  remove() {
    if (this.parentElement) this.parentElement.child = undefined;
    this.parentElement = undefined;
  }
}

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => new FakeElement() });
  vi.stubGlobal('devicePixelRatio', 3);
});
afterEach(() => void vi.unstubAllGlobals());

const player = (avatar: string, holdsSeat = true) => ({ name: avatar, avatar, holdsSeat, connected: true });

/** A lobby with a fox, a bear and an open place, seen by the fox. */
function open(changes: object = {}) {
  const pictures = [new FakeElement(), new FakeElement(), new FakeElement()];
  const preview = new FakeElement();
  const dialog = { open: false, querySelector: () => preview };
  const lobby = { hidden: false, querySelectorAll: () => pictures, querySelector: () => dialog };
  const room = { seat: 0, setting: 'nightLake', players: [player('fox'), player('bear'), player('cow', false)] };
  let view = { status: 'connected', room, ...changes } as unknown as View;
  let listener = () => {};
  let step = (_: object) => {};
  const portraits = { play: vi.fn(), draw: vi.fn() };
  const sounds = { play: vi.fn() };
  const connection = { view: () => view, subscribe: (next: () => void) => ((listener = next), () => {}) };
  showLobbyMoves(connection, { onFrame: (next: typeof step) => (step = next) } as never, portraits, { width: 2000, height: 1000 } as never, sounds, lobby as never);
  return {
    pictures, preview, dialog, lobby, portraits, sounds, room,
    change(next: object) {
      view = { ...view, ...next };
      listener();
    },
    act(seat: number, action: string) {
      this.change({ latest: { type: 'avatarAction', seat, action } });
    },
    run(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 20); i++) step({ seconds: 0, delta: 0.05, still: false });
    },
  };
}

test('an animal acts over its picture, with its sound, and the picture comes back', () => {
  const page = open();
  page.run(2);
  expect(page.pictures.map(({ child }) => child)).toEqual([undefined, undefined, undefined]);
  page.act(1, 'golf');
  page.run(1);
  expect(page.portraits.play.mock.calls).toEqual([['bear', 'golf']]);
  expect(page.sounds.play.mock.calls).toEqual([['golf']]);
  const canvas = page.pictures[1]!.child!;
  // At most two pixels for each of CSS, with the room for swinging arms.
  expect([canvas.width, canvas.height]).toEqual([350, 372]);
  expect(canvas.drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 350, 372, 0, 0, 350, 372);
  expect(page.pictures[0]!.child).toBeUndefined();
  page.run(4);
  expect(page.pictures[1]!.child).toBeUndefined();
  const { length } = page.portraits.draw.mock.calls;
  page.run(1);
  expect(page.portraits.draw).toHaveBeenCalledTimes(length); // At rest it costs nothing.
});

test('everyone is made ready in the scenery that shows, before anyone acts', () => {
  const page = open();
  page.run(2);
  const drawn = () => new Set(page.portraits.draw.mock.calls.map(([avatar, , floating]) => `${avatar} ${floating}`));
  expect(drawn()).toEqual(new Set(['fox false', 'bear false']));
  page.change({ room: { ...page.room, setting: 'river' } });
  page.run(2);
  expect(drawn()).toEqual(new Set(['fox false', 'bear false', 'fox true', 'bear true']));
  expect(page.portraits.play).not.toHaveBeenCalled();
});

test('a second move takes over from the first, on the same canvas', () => {
  const page = open();
  page.run(2);
  page.act(0, 'wave');
  page.run(1);
  const canvas = page.pictures[0]!.child;
  page.act(0, 'floss');
  page.run(4);
  expect(page.portraits.play.mock.calls).toEqual([['fox', 'wave'], ['fox', 'floss']]);
  expect(page.pictures[0]!.child).toBe(canvas);
});

test('each animal is angry in its own voice', () => {
  const page = open();
  page.run(2);
  page.act(0, 'angry');
  page.act(1, 'angry');
  page.run(1);
  expect(page.sounds.play.mock.calls).toEqual([['angry-fox'], ['angry-bear']]);
});

test('someone with a hat or a shirt is drawn once, and again when something about it changes', () => {
  const page = open();
  const dressed = { ...player('bear'), hat: 'crown' };
  page.change({ room: { ...page.room, players: [player('fox'), dressed] } });
  page.run(2);
  const canvas = page.pictures[1]!.child!;
  expect(page.pictures[0]!.child).toBeUndefined();
  expect(page.portraits.draw).toHaveBeenLastCalledWith('bear', { hat: 'crown' }, false, 'still', 350, 372);
  const draws = () => page.portraits.draw.mock.calls.length;
  const before = draws();
  page.run(1);
  expect(draws()).toBe(before);
  page.change({ room: { ...page.room, players: [player('fox'), { ...dressed, shirt: 'hoodie' }] } });
  page.run(1);
  expect(draws()).toBe(before + 1);
  // lobby.ts makes a new picture for each change.
  page.pictures[1] = new FakeElement();
  page.run(1);
  expect(page.pictures[1].child).toBe(canvas);
  // After an action it stands still again, in its clothes.
  page.act(1, 'yay');
  page.run(5);
  expect(page.pictures[1].child).toBe(canvas);
  expect(page.portraits.draw).toHaveBeenLastCalledWith('bear', { hat: 'crown', shirt: 'hoodie' }, false, 'still', 350, 372);
  page.change({ room: page.room });
  page.run(0.1);
  expect(page.pictures[1].child).toBeUndefined();
});

test('while you choose your clothes, your animal is there, on its feet', () => {
  const page = open();
  page.change({ room: { ...page.room, setting: 'river' } });
  page.dialog.open = true;
  page.run(2);
  expect(page.preview.child).toBeDefined();
  expect(page.portraits.draw).toHaveBeenLastCalledWith('fox', {}, false, expect.objectContaining({ delta: 0.05 }), 350, 372);
  page.dialog.open = false;
  page.run(1);
  expect(page.preview.child).toBeUndefined();
});

test('nothing moves for an open place, someone who left, or once there is a game', () => {
  const page = open();
  page.run(2);
  page.act(2, 'yay');
  page.run(1);
  expect(page.portraits.play).not.toHaveBeenCalled();
  page.act(1, 'yay');
  page.run(1);
  expect(page.pictures[1]!.child).toBeDefined();
  page.change({ room: { ...page.room, players: [player('fox')] } });
  page.run(0.1);
  expect(page.pictures[1]!.child).toBeUndefined();
  page.act(0, 'yay');
  page.run(1);
  expect(page.pictures[0]!.child).toBeDefined();
  page.lobby.hidden = true;
  page.change({ game: {} });
  page.run(0.1);
  expect(page.pictures[0]!.child).toBeUndefined();
  page.act(0, 'nope');
  page.run(1);
  expect(page.portraits.play).toHaveBeenCalledTimes(2);
});

test('if drawing fails, the pictures stay and the scene goes on', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const page = open();
  page.portraits.draw.mockImplementation(() => {
    throw new Error('No graphics');
  });
  page.run(1);
  page.act(0, 'yay');
  page.run(1);
  expect(page.pictures[0]!.child).toBeUndefined();
  expect(page.portraits.draw).toHaveBeenCalledOnce();
});
