import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { AGAIN, followName, PATIENCE, showDing } from './ding.ts';

let page: { hidden: boolean; title: string; addEventListener(type: string, listener: () => void): void };
let turnTo: (hidden: boolean) => void;
beforeEach(() => {
  vi.useFakeTimers();
  page = {
    hidden: false,
    title: 'Untitled Card Party',
    addEventListener: (_, listener) => {
      turnTo = (hidden) => {
        page.hidden = hidden;
        listener();
      };
    },
  };
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', {}); // An iPhone can't vibrate.
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A game of 3 with the player in seat 1, while it's Ana's turn. */
function open() {
  const attributes = new Map<string, string>();
  const note = { textContent: '' };
  let dismiss = () => {};
  const cross = { hidden: true, addEventListener: (_: string, listener: () => void) => (dismiss = listener) };
  const box = { you: false, classList: { toggle: (_: string, on: boolean) => (box.you = on) }, querySelector: (tag: string) => (tag === 'p' ? note : cross) };
  let click: (event: object) => void = () => {};
  const clean = (text: string) => text.replace(/[\u2068\u2069]/g, '');
  const button = { hidden: true, title: '', setAttribute: (name: string, value: string) => attributes.set(name, value), addEventListener: (_: string, listener: (event: object) => void) => (click = listener) };
  const game = (current: number | null, turnNum = 0, more = {}) => ({ number: 1, seat: 1, players: ['Ana', 'Ben', 'Cleo'], state: { turn: { currentPlayerIndex: current, turnNum } }, ...more });
  let view = { status: 'connected', game: game(0) } as unknown as View;
  let listener = () => {};
  const send = vi.fn();
  const sounds = { play: vi.fn(), call: vi.fn() };
  showDing({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send } as never, button as never, box as never, sounds);
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listener();
  };
  const ding = (seat: number, to: number) => change({ latest: { type: 'dinged', seat, to } });
  return { button, label: () => clean(attributes.get('aria-label')!), box, cross, dismiss: () => dismiss(), send, sounds, game, change, ding, click: () => click({ stopPropagation() {} }), off: () => attributes.get('aria-disabled') === 'true', text: () => clean(note.textContent) };
}

test('the button is there on the turns of the others, while they are here', () => {
  const { button, change, game } = open();
  const shown = (changes: object) => {
    change(changes);
    vi.advanceTimersByTime(PATIENCE);
    return !button.hidden;
  };
  expect(shown({})).toBe(true);
  expect(shown({ game: game(1) })).toBe(false); // Yours.
  expect(shown({ game: game(2) })).toBe(true);
  expect(shown({ room: { players: [{ name: 'Cleo', connected: false }] } })).toBe(false);
  expect(shown({ room: undefined })).toBe(true);
  expect(shown({ game: game(2, 0, { watching: true }) })).toBe(false);
  expect(shown({ game: game(null) })).toBe(false); // Over.
  expect(shown({ game: undefined })).toBe(false);
});

test('the button comes only after a wait, which starts again with each turn', () => {
  const { button, change, game, click, send } = open();
  vi.advanceTimersByTime(PATIENCE - 1);
  change({ room: { players: [] } }); // Something else, in the same turn.
  click();
  expect([button.hidden, send.mock.calls]).toEqual([true, []]);
  vi.advanceTimersByTime(1);
  expect(button.hidden).toBe(false);
  change({ game: game(2, 1) });
  expect(button.hidden).toBe(true);
  vi.advanceTimersByTime(PATIENCE - 1);
  expect(button.hidden).toBe(true);
  vi.advanceTimersByTime(1);
  expect(button.hidden).toBe(false);
});

test('it dings whoever’s turn it is, and then rests for everyone', () => {
  const { button, click, send, ding, label, sounds, text, off, change, game } = open();
  vi.advanceTimersByTime(PATIENCE);
  click();
  expect(send.mock.calls).toEqual([[{ type: 'ding', to: 0 }]]);
  ding(2, 0); // Cleo was faster.
  expect([text(), label(), off(), button.hidden]).toEqual(['Cleo dinged Ana', 'Dinged Ana', true, false]);
  change({ room: { players: [] } }); // Something else, with the same `latest`.
  expect([sounds.play.mock.calls, sounds.call.mock.calls]).toEqual([[['ding']], []]);
  vi.advanceTimersByTime(AGAIN - 1);
  click();
  expect([label(), off(), send.mock.calls.length]).toEqual(['Dinged Ana', true, 1]);
  vi.advanceTimersByTime(1);
  expect([label(), off()]).toEqual(['Ding Ana', false]);
  click();
  ding(1, 0);
  // Also in the next turn, however long that lasts.
  change({ game: game(2, 1) });
  expect([text(), button.hidden]).toEqual(['', true]);
  vi.advanceTimersByTime(AGAIN - 1);
  click();
  expect([button.hidden, send.mock.calls.length]).toEqual([true, 2]);
  vi.advanceTimersByTime(1);
  expect([button.hidden, label(), off()]).toEqual([false, 'Ding Cleo', false]);
  click();
  expect(send).toHaveBeenLastCalledWith({ type: 'ding', to: 2 });
});

test('you are told that it’s your turn, until you dismiss it or play', () => {
  const { ding, change, game, box, cross, dismiss, sounds, text } = open();
  change({ game: game(1, 1) });
  ding(0, 1);
  expect([text(), box.you, cross.hidden]).toEqual(['Ana dinged you. It’s your turn!', true, false]);
  expect([sounds.play.mock.calls, sounds.call.mock.calls]).toEqual([[], [['ding']]]);
  vi.advanceTimersByTime(60_000);
  expect(text()).not.toBe('');
  dismiss();
  expect([text(), cross.hidden]).toEqual(['', true]);
  ding(2, 1);
  expect(text()).not.toBe('');
  change({ game: game(2, 2) });
  expect([text(), cross.hidden]).toEqual(['', true]);
  ding(0, 2); // Someone else, without the button, and only for a moment.
  expect([box.you, cross.hidden]).toEqual([false, true]);
  vi.advanceTimersByTime(3000);
  expect(text()).toBe('');
});

test('in a hidden tab, the title calls you until you are back', () => {
  const { ding, change, game, text } = open();
  change({ game: game(1, 1) });
  turnTo(true);
  ding(0, 1);
  vi.advanceTimersByTime(60_000);
  expect(page.title).toBe('🔔 Your turn! Untitled Card Party');
  turnTo(false);
  expect([page.title, text()]).toEqual(['Untitled Card Party', 'Ana dinged you. It’s your turn!']);
});

test('the bell stays beside the name of whoever’s turn it is', () => {
  let frame = () => {};
  const bell = { hidden: false, offsetWidth: 30, style: { visibility: '', translate: '' } };
  let [seat, place]: [number | undefined, { x: number; y: number } | undefined] = [2, { x: 100, y: 50 }];
  const beside = vi.fn(() => place);
  followName(bell as never, { onFrame: (step: () => void) => (frame = step) } as never, { beside }, () => seat);
  frame();
  expect([beside.mock.lastCall, bell.style.translate, bell.style.visibility]).toEqual([[2, 30], 'calc(100px - 50%) calc(50px - 50%)', '']);
  place = undefined; // Zoomed in on something else.
  frame();
  expect(bell.style.visibility).toBe('hidden');
  [seat, place] = [undefined, { x: 1, y: 1 }]; // Looking back.
  frame();
  expect(bell.style.visibility).toBe('hidden');
});
