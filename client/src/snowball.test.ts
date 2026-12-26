import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { showSnowball } from './snowball.ts';

/** As much of an element as the snowball's button and names need. */
class Fake {
  hidden = false;
  disabled = false;
  offsetLeft = 0;
  offsetTop = 4;
  offsetWidth = 20;
  offsetHeight = 36;
  open = true;
  textContent = '';
  className = '';
  children: Fake[] = [];
  readonly classes = new Set<string>();
  readonly classList = { add: (name: string) => this.classes.add(name), remove: (name: string) => this.classes.delete(name) };
  private readonly listeners: [string, (event: object) => void][] = [];
  append(...content: (Fake | string)[]): void {
    for (const each of content) typeof each === 'string' ? (this.textContent += each) : (this.children.push(each), (this.textContent += each.textContent));
  }
  replaceChildren(...content: Fake[]): void {
    this.children = content;
  }
  readonly style: Record<string, string> = {};
  setAttribute(): void {}
  addEventListener(type: string, listener: (event: object) => void): void {
    this.listeners.push([type, listener]);
  }
  say(type: string, event: object = {}): void {
    for (const [each, listener] of this.listeners) if (each === type) listener(event);
  }
  click(detail = 1): void {
    this.say('click', { detail });
  }
  contains = (other: unknown): boolean => this.children.includes(other as Fake);
  focus = (): void => void (page.activeElement = this);
}
const page: { activeElement: Fake | undefined; createElement: () => Fake } = { activeElement: undefined, createElement: () => new Fake() };
let press: (event: { key: string }) => void;

beforeEach(() => {
  page.activeElement = undefined;
  vi.useFakeTimers({ toFake: ['performance'] });
  vi.stubGlobal('document', page);
  vi.stubGlobal('addEventListener', (_: string, listener: typeof press) => (press = listener));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A game in the snow, with the player in seat 1. */
function open(players = ['Ana', 'Ben', 'Cleo', 'Dan']) {
  const [panel, row, canvas] = [new Fake(), new Fake(), new Fake()];
  // The other moves.
  row.append(...[0, 30, 60].map((offsetLeft) => Object.assign(new Fake(), { offsetLeft })));
  Object.assign(panel, { querySelector: () => row });
  const game = { number: 1, seat: 1, players };
  let view = { status: 'connected', game, room: { setting: 'snow' } } as unknown as View;
  let listener = () => {};
  const send = vi.fn((_: object) => view.status === 'connected');
  const people = { at: vi.fn((): number | undefined => undefined), highlight: vi.fn() };
  const [thrown, ducked] = [vi.fn(), vi.fn()];
  const { warn } = showSnowball({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send } as never, panel as never, canvas as never, people, thrown, ducked);
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listener();
  };
  const [button, targets, duck] = [row.children[3]!, panel.children[0]!, panel.children[1]!];
  button.offsetLeft = 90;
  const names = () => targets.children.map(({ textContent }) => textContent.replace(/[\u2068\u2069]/g, ''));
  const tap = (pointerType = 'touch') => {
    const event = { clientX: 5, clientY: 6, pointerType, stopImmediatePropagation: vi.fn() };
    canvas.say('click', event);
    return event.stopImmediatePropagation.mock.calls.length > 0;
  };
  return { warn, duck, ducked, panel, button, targets, names, canvas, send, people, thrown, change, game, tap };
}

test('the buttons are there in a game in the snow, and only for those who play', () => {
  const { button, duck, warn, change, game } = open();
  expect([button.hidden, duck.hidden]).toEqual([false, true]);
  expect(button.textContent).toBe('');
  for (const changes of [{ room: { setting: 'river' } }, { room: { setting: 'snow' }, game: undefined }, { game: { ...game, watching: true } }]) {
    change(changes);
    warn(true);
    expect([button.hidden, duck.hidden]).toEqual([true, true]);
  }
  change({ game });
  expect(button.hidden).toBe(false);
});

test('it asks for a player by name, clockwise, and throws at the picked one', () => {
  const { button, targets, names, panel, people, send } = open();
  expect(targets.hidden).toBe(true);
  button.click();
  expect(targets.hidden).toBe(false);
  expect(panel.classes.has('aiming')).toBe(true);
  expect(names()).toEqual(['Cleo', 'Dan', 'Ana', '×']);
  targets.children[1]!.say('pointerenter');
  expect(people.highlight).toHaveBeenLastCalledWith(3);
  targets.children[1]!.click();
  expect(send.mock.calls).toEqual([[{ type: 'snowball', to: 3 }]]);
  expect(people.highlight).toHaveBeenLastCalledWith(undefined);
  expect([targets.hidden, panel.classes.has('aiming')]).toEqual([true, false]);
});

test('a player can be picked in the picture, and nothing else there hears that click', () => {
  const { button, targets, people, send, tap } = open();
  expect(tap()).toBe(false);
  button.click();
  people.at.mockReturnValue(0);
  expect(tap()).toBe(true);
  expect(people.at).toHaveBeenLastCalledWith(5, 6, expect.any(Number));
  expect(send.mock.calls).toEqual([[{ type: 'snowball', to: 0 }]]);

  // On the player's own animal, or beside everyone, it only ends.
  for (const seat of [1, undefined]) {
    vi.advanceTimersByTime(2000);
    button.click();
    people.at.mockReturnValue(seat);
    expect(tap('mouse')).toBe(true);
    expect(targets.hidden).toBe(true);
  }
  expect(send).toHaveBeenCalledTimes(1);
});

test('it can be called off, and the keyboard finds its way in and back', () => {
  const { button, targets, panel, send, change, game } = open();
  button.click(0);
  expect(page.activeElement).toBe(targets.children[0]);
  press({ key: 'Escape' });
  expect(targets.hidden).toBe(true);
  expect(page.activeElement).toBe(button);
  const ways = [
    () => targets.children.at(-1)!.click(),
    () => {
      panel.open = false;
      panel.say('toggle');
    },
    () => change({ game: { ...game, number: 2 } }),
    () => change({ game: undefined }),
  ];
  for (const end of ways) {
    button.click();
    expect(targets.hidden).toBe(false);
    end();
    expect(targets.hidden).toBe(true);
  }
  expect(send).not.toHaveBeenCalled();
});

test('with only one other player it flies at once, at most once a second', () => {
  const { button, targets, send, change } = open(['Ana', 'Ben']);
  change({ status: 'reconnecting' });
  button.click();
  change({ status: 'connected' });
  send.mockClear();
  button.click(); // The one that was not sent doesn't count.
  button.click();
  expect(targets.hidden).toBe(true);
  expect(send.mock.calls).toEqual([[{ type: 'snowball', to: 0 }]]);
  vi.advanceTimersByTime(1000);
  button.click();
  expect(send).toHaveBeenCalledTimes(2);
});

test('everyone’s snowballs are shown once, as seen from the player’s place', () => {
  const { thrown, change } = open();
  const latest = { type: 'snowball', seat: 1, to: 0 };
  change({ latest });
  change({});
  expect(thrown.mock.calls).toEqual([[0, 3]]);
  change({ latest: { type: 'snowball', seat: 3, to: 1 } });
  expect(thrown).toHaveBeenLastCalledWith(2, 0);
  change({ latest: { type: 'snowball', seat: 0, to: 2 }, game: undefined });
  expect(thrown).toHaveBeenCalledTimes(2);
});

test('the duck is in the panel only while something comes at the player, over the last three moves', () => {
  const { duck, warn, send, panel } = open();
  warn(true);
  expect(duck.hidden).toBe(false);
  expect(duck.style).toEqual({ left: '30px', top: '4px', width: '80px', height: '36px' });
  duck.click();
  expect(send.mock.calls).toEqual([[{ type: 'duck' }]]);
  // It stays, so that a second tap doesn't reach the moves under it.
  warn(true);
  expect([duck.hidden, duck.disabled]).toEqual([false, true]);
  warn(false);
  expect([duck.hidden, panel.open]).toEqual([true, true]);
  warn(true);
  expect([duck.hidden, duck.disabled]).toEqual([false, false]);
  duck.click(); // Too soon after the last.
  expect(send).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  duck.click();
  expect(send).toHaveBeenCalledTimes(2);
});

test('a closed panel opens for the duck, and closes again', () => {
  const { duck, warn, panel } = open();
  panel.open = false;
  warn(true);
  expect([duck.hidden, panel.open]).toEqual([false, true]);
  warn(false);
  expect([duck.hidden, panel.open]).toEqual([true, false]);
});

test('while a player is being picked, the duck lies over all the names', () => {
  const { button, duck, warn, targets } = open();
  button.click();
  targets.children.forEach((each, i) => (each.offsetLeft = 10 + 25 * i));
  warn(true);
  expect(duck.style).toMatchObject({ left: '10px', width: '95px' });
});

test('everyone’s ducks are shown once, as seen from the player’s place', () => {
  const { ducked, change } = open();
  change({ latest: { type: 'duck', seat: 0 } });
  change({});
  expect(ducked.mock.calls).toEqual([[3]]);
});
