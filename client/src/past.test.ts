import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Game, View } from './connection.ts';
import { pastOf, showPast } from './past.ts';

/** The little of the DOM that this uses. */
class FakeElement {
  hidden = true; // As in index.html.
  disabled = false;
  textContent = '';
  scrollTop = 0;
  readonly scrollHeight = 500;
  readonly scrollIntoView = vi.fn();
  readonly listeners = new Map<string, (event: object) => void>();
  constructor(readonly children: FakeElement[] = []) {}
  closest = () => this;
  addEventListener(name: string, listener: (event: object) => void) {
    this.listeners.set(name, listener);
  }
  press() {
    this.listeners.get('click')!({});
  }
}

const state = (currentPlayerIndex: number) => ({ turn: { currentPlayerIndex } }) as unknown as Game['state'];
const live = { seat: 1, metadata: {}, state: state(1), shown: { 3: {} }, earlier: [0, 1, 2].map((player) => ({ state: state(player), shown: {} })) } as unknown as Game;

let keydown: (event: { key: string }) => void;
let modal: object | null;
beforeEach(() => {
  modal = null;
  vi.stubGlobal('addEventListener', (_: string, listener: typeof keydown) => (keydown = listener));
  vi.stubGlobal('document', { querySelector: () => modal });
});
afterEach(() => vi.unstubAllGlobals());

/** After 3 turns. */
function open() {
  const [note, back, on, leave] = Array.from({ length: 4 }, () => new FakeElement()) as [FakeElement, FakeElement, FakeElement, FakeElement];
  const bar = Object.assign(new FakeElement(), { querySelector: () => note, querySelectorAll: () => [back, on, leave] });
  const rows = [1, 2, 3].map(() => new FakeElement());
  const list = new FakeElement(rows);
  const turns = Object.assign(new FakeElement(), { querySelector: () => list });
  let game = live;
  let update = () => {};
  const look = vi.fn((turn?: number) => {
    game = turn !== undefined && turn < live.earlier.length ? pastOf(live, turn) : live;
    update();
  });
  const laid = { view: () => ({ status: 'connected', game }) as View, subscribe: (listener: () => void) => ((update = listener), () => {}) };
  showPast(laid, { view: () => ({ status: 'connected', game: live }) }, bar as never, turns as never, look);
  /** Returns whether the clue history sees the click too. */
  const click = (row: number) => {
    const stopPropagation = vi.fn();
    list.listeners.get('click')!({ target: rows[row - 1], stopPropagation });
    return !stopPropagation.mock.calls.length;
  };
  return { note, back, on, leave, bar, turns, rows, look, click, past: () => game.past };
}

test('the past is another game, with only what was known then', () => {
  const past = pastOf(live, 2);
  expect(past.metadata).not.toBe(live.metadata);
  expect(past.shown).toEqual({});
  expect(past.state).toBe(live.earlier[2]!.state);
});

test('a click on a turn looks back at it, and another one goes back to now', () => {
  const { bar, note, rows, turns, click, past } = open();
  expect(bar.hidden).toBe(true);
  expect(click(2)).toBe(false);
  expect([past(), bar.hidden, note.textContent]).toEqual([2, false, 'After turn 2 · It’s your turn now']);
  expect(rows[1]!.scrollIntoView).toHaveBeenCalled();
  click(1);
  expect(past()).toBe(1);
  click(1);
  expect([past(), bar.hidden, turns.scrollTop]).toEqual([undefined, true, 500]);
});

test('the last turn is now, so a click there only marks its cards', () => {
  const { click, past } = open();
  click(1);
  expect(click(3)).toBe(true);
  expect(past()).toBeUndefined();
});

test('steps from the deal to now', () => {
  const { note, back, on, leave, click, past } = open();
  click(1);
  back.press();
  expect([past(), back.disabled]).toEqual([0, true]);
  expect(note.textContent).toMatch(/^Before the first turn/);
  for (const turn of [1, 2, undefined]) {
    on.press();
    expect(past()).toBe(turn);
  }
  click(1);
  leave.press();
  expect(past()).toBeUndefined();
});

test('a press in the bar leaves the marks on the cards', () => {
  const stopPropagation = vi.fn();
  open().bar.listeners.get('click')!({ stopPropagation });
  expect(stopPropagation).toHaveBeenCalled();
});

test('Escape goes back to now, unless it closes a dialog', () => {
  const { click, past, look } = open();
  keydown({ key: 'Escape' });
  expect(look).not.toHaveBeenCalled();
  click(1);
  modal = {};
  keydown({ key: 'Escape' });
  expect(past()).toBe(1);
  modal = null;
  keydown({ key: 'Escape' });
  expect(past()).toBeUndefined();
});
