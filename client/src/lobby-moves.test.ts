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
  putImageData = vi.fn();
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
  vi.stubGlobal('location', { hash: '' });
});
afterEach(() => void vi.unstubAllGlobals());

const player = (avatar: string, holdsSeat = true) => ({ name: avatar, avatar, holdsSeat, connected: true });

/** A lobby with a fox, a bear and an open place, seen by the fox. */
function open(changes: object = {}) {
  const pictures = [new FakeElement(), new FakeElement(), new FakeElement()];
  const preview = new FakeElement();
  const dialog = { open: false, querySelector: () => preview };
  const lobby = { hidden: false, querySelectorAll: () => pictures };
  const room = { seat: 0, setting: 'nightLake', players: [player('fox'), player('bear'), player('cow', false)] };
  let view = { status: 'connected', room, ...changes } as unknown as View;
  let listener = () => {};
  let step = (_: object) => {};
  /** The size of what was drawn last, as its picture. */
  let last = {};
  const portraits = {
    play: vi.fn(),
    draw: vi.fn((avatar: string, _hat: unknown, _floating: boolean, _frame: unknown, width: number, height: number) => void (last = { avatar, width, height })),
    take: vi.fn(async () => last),
  };
  const sounds = { play: vi.fn() };
  const setting: { groove?: () => object } = {};
  const connection = { view: () => view, subscribe: (next: () => void) => ((listener = next), () => {}) };
  showLobbyMoves(connection, { onFrame: (next: typeof step) => (step = next), setting } as never, portraits as never, sounds, lobby as never, dialog as never);
  return {
    pictures, preview, dialog, lobby, portraits, sounds, room, setting,
    change(next: object) {
      view = { ...view, ...next };
      listener();
    },
    act(seat: number, action: string) {
      this.change({ latest: { type: 'avatarAction', seat, action } });
    },
    async run(seconds: number, still = false) {
      for (let i = 0; i < Math.round(seconds * 20); i++) {
        step({ seconds: 0, delta: 0.05, still });
        await new Promise((resolve) => setTimeout(resolve));
      }
    },
  };
}

test('an animal acts over its picture, with its sound, and the picture comes back', async () => {
  const page = open();
  await page.run(2);
  expect(page.pictures.map(({ child }) => child)).toEqual([undefined, undefined, undefined]);
  page.act(1, 'golf');
  await page.run(1);
  expect(page.portraits.play.mock.calls).toEqual([['bear', 'golf']]);
  expect(page.sounds.play.mock.calls).toEqual([['golf']]);
  const canvas = page.pictures[1]!.child!;
  // At most two pixels for each of CSS, with the room for swinging arms.
  expect([canvas.width, canvas.height]).toEqual([350, 372]);
  expect(canvas.putImageData).toHaveBeenLastCalledWith({ avatar: 'bear', width: 350, height: 372 }, 0, 0);
  expect(page.pictures[0]!.child).toBeUndefined();
  await page.run(6);
  expect(page.pictures[1]!.child).toBeUndefined();
  const { length } = page.portraits.draw.mock.calls;
  await page.run(1);
  expect(page.portraits.draw).toHaveBeenCalledTimes(length); // At rest it costs nothing.
});

test('someone who watches a game sees their animal while they pick its hat, and nobody is drawn otherwise', async () => {
  const eve = { name: 'Eve', avatar: 'dog', hat: 'crown' };
  const page = open({ game: { watching: true }, room: { setting: 'river', players: [player('fox')], watchers: [eve], watcher: 0 } });
  await page.run(1);
  expect(page.portraits.draw).not.toHaveBeenCalled();
  page.dialog.open = true;
  await page.run(2);
  expect(page.portraits.draw.mock.lastCall!.slice(0, 3)).toEqual(['dog', 'crown', false]);
  expect(page.preview.child).toBeDefined();
  page.dialog.open = false;
  await page.run(0.1);
  expect(page.preview.child).toBeUndefined();
});

test('everyone is made ready in the scenery that shows, before anyone acts', async () => {
  const page = open();
  await page.run(2);
  const drawn = () => new Set(page.portraits.draw.mock.calls.map(([avatar, , floating]) => `${avatar} ${floating}`));
  expect(drawn()).toEqual(new Set(['fox false', 'bear false']));
  page.change({ room: { ...page.room, setting: 'river' } });
  await page.run(2);
  expect(drawn()).toEqual(new Set(['fox false', 'bear false', 'fox true', 'bear true']));
  expect(page.portraits.play).not.toHaveBeenCalled();
});

test('a second move takes over from the first, on the same canvas', async () => {
  const page = open();
  await page.run(2);
  page.act(0, 'wave');
  await page.run(1);
  const canvas = page.pictures[0]!.child;
  page.act(0, 'floss');
  await page.run(4);
  expect(page.portraits.play.mock.calls).toEqual([['fox', 'wave'], ['fox', 'floss']]);
  expect(page.pictures[0]!.child).toBe(canvas);
});

test('each animal is angry in its own voice', async () => {
  const page = open();
  await page.run(2);
  page.act(0, 'angry');
  page.act(1, 'angry');
  await page.run(1);
  expect(page.sounds.play.mock.calls).toEqual([['angry-fox'], ['angry-bear']]);
});

test('someone with a hat is drawn once, and again when something about it changes', async () => {
  const page = open();
  const dressed = { ...player('bear'), hat: 'crown' };
  page.change({ room: { ...page.room, players: [player('fox'), dressed] } });
  await page.run(2);
  const canvas = page.pictures[1]!.child!;
  expect(page.pictures[0]!.child).toBeUndefined();
  expect(page.portraits.draw).toHaveBeenLastCalledWith('bear', 'crown', false, 'still', 350, 372, undefined);
  const draws = () => page.portraits.draw.mock.calls.length;
  const before = draws();
  await page.run(1);
  expect(draws()).toBe(before);
  page.change({ room: { ...page.room, players: [player('fox'), { ...dressed, hat: 'duck' }] } });
  await page.run(1);
  expect(draws()).toBe(before + 1);
  // lobby.ts makes a new picture for each change.
  page.pictures[1] = new FakeElement();
  await page.run(1);
  expect(page.pictures[1].child).toBe(canvas);
  // After an action it stands still again, in its hat.
  page.act(1, 'yay');
  await page.run(7);
  expect(page.pictures[1].child).toBe(canvas);
  expect(page.portraits.draw).toHaveBeenLastCalledWith('bear', 'duck', false, 'still', 350, 372, undefined);
  page.change({ room: page.room });
  await page.run(0.1);
  expect(page.pictures[1].child).toBeUndefined();
});

test('while you choose a hat, your animal is there, on its feet', async () => {
  const page = open();
  page.change({ room: { ...page.room, setting: 'river' } });
  page.dialog.open = true;
  await page.run(2);
  expect(page.preview.child).toBeDefined();
  expect(page.portraits.draw).toHaveBeenLastCalledWith('fox', undefined, false, expect.objectContaining({ delta: 0.05 }), 350, 372, undefined);
  page.dialog.open = false;
  await page.run(1);
  expect(page.preview.child).toBeUndefined();
});

test('nothing moves for an open place, someone who left, or once there is a game', async () => {
  const page = open();
  await page.run(2);
  page.act(2, 'yay');
  await page.run(1);
  expect(page.portraits.play).not.toHaveBeenCalled();
  page.act(1, 'yay');
  await page.run(1);
  expect(page.pictures[1]!.child).toBeDefined();
  page.change({ room: { ...page.room, players: [player('fox')] } });
  await page.run(0.1);
  expect(page.pictures[1]!.child).toBeUndefined();
  page.act(0, 'yay');
  await page.run(1);
  expect(page.pictures[0]!.child).toBeDefined();
  page.lobby.hidden = true;
  page.change({ game: {} });
  await page.run(0.1);
  expect(page.pictures[0]!.child).toBeUndefined();
  page.act(0, 'nope');
  await page.run(1);
  expect(page.portraits.play).toHaveBeenCalledTimes(2);
});

test('at the rave everyone dances, also after a move, until another scenery is picked', async () => {
  const page = open();
  const groove = { beats: 3, cheer: 0 };
  page.setting.groove = () => groove;
  await page.run(2);
  expect(page.pictures.map(({ child }) => !!child)).toEqual([true, true, false]);
  const dancing = (avatar: string) => [avatar, undefined, false, expect.objectContaining({ delta: 0.05 }), 350, 372, groove];
  expect(page.portraits.draw.mock.calls.slice(-2)).toEqual([dancing('fox'), dancing('bear')]);
  page.act(1, 'twerk');
  await page.run(8);
  expect(page.portraits.play.mock.calls).toEqual([['bear', 'twerk']]);
  expect(page.portraits.draw.mock.calls.slice(-2)).toEqual([dancing('fox'), dancing('bear')]);
  delete page.setting.groove;
  await page.run(0.1);
  expect(page.pictures.map(({ child }) => child)).toEqual([undefined, undefined, undefined]);
});

test('nobody dances for someone who prefers reduced motion', async () => {
  const page = open();
  page.setting.groove = () => ({ beats: 3, cheer: 0 });
  await page.run(2, true);
  expect(page.pictures.map(({ child }) => child)).toEqual([undefined, undefined, undefined]);
});

test('on a slow device, a dance drops frames instead of falling behind', async () => {
  const page = open();
  await page.run(2);
  page.portraits.take.mockImplementation(() => new Promise(() => {}));
  page.portraits.draw.mockClear();
  page.setting.groove = () => ({ beats: 3, cheer: 0 });
  await page.run(2);
  expect(page.portraits.draw).toHaveBeenCalledTimes(4);
});

test('if drawing fails, the pictures stay and the scene goes on', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const page = open();
  page.portraits.draw.mockImplementation(() => {
    throw new Error('No graphics');
  });
  await page.run(1);
  page.act(0, 'yay');
  await page.run(1);
  expect(page.pictures[0]!.child).toBeUndefined();
  expect(page.portraits.draw).toHaveBeenCalledOnce();
});

test('each animal stays itself while others move, however late the drawings come', async () => {
  const page = open();
  await page.run(2);
  const waiting: (() => void)[] = [];
  const { take } = page.portraits;
  const now = take.getMockImplementation()!;
  take.mockImplementation(async () => {
    const image = await now();
    await new Promise<void>((resolve) => waiting.push(resolve));
    return image;
  });
  page.act(0, 'wave');
  page.act(1, 'floss');
  await page.run(0.5);
  expect(page.pictures[0]!.child).toBeUndefined();
  // The newest first, so that the older ones are too late.
  for (const resolve of waiting.reverse()) {
    resolve();
    await new Promise((resolve) => setTimeout(resolve));
  }
  const seen = page.pictures.map(({ child }) => child?.putImageData as ReturnType<typeof vi.fn> | undefined);
  expect(seen[0]!.mock.calls).toEqual([[expect.objectContaining({ avatar: 'fox' }), 0, 0]]);
  expect(seen[1]!.mock.calls).toEqual([[expect.objectContaining({ avatar: 'bear' }), 0, 0]]);
  // Nor does one come back that has left by then.
  await page.run(0.05);
  page.change({ room: { ...page.room, players: [player('fox')] } });
  await page.run(0.05);
  for (const resolve of waiting.splice(0)) resolve();
  await page.run(0.05);
  expect(page.pictures[1]!.child).toBeUndefined();
});

test('if a drawing never comes, the pictures stay', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const page = open();
  await page.run(2);
  page.portraits.take.mockRejectedValue(new Error('No graphics'));
  page.act(0, 'yay');
  await page.run(1);
  expect(page.pictures[0]!.child).toBeUndefined();
  expect(page.portraits.take).toHaveBeenCalledOnce();
});
