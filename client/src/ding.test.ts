import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { AGAIN, showDing } from './ding.ts';

let page: { hidden: boolean; title: string; addEventListener(type: string, listener: () => void): void };
let turnTo: (hidden: boolean) => void;
beforeEach(() => {
  vi.useFakeTimers();
  page = {
    hidden: false,
    title: 'Hanabi',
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
  const [label, note] = [{ textContent: '' }, { textContent: '', you: false, classList: { toggle: (_: string, on: boolean) => (note.you = on), contains: () => note.you } }];
  let click = () => {};
  const button = { hidden: true, querySelector: () => label, setAttribute: (name: string, value: string) => attributes.set(name, value), addEventListener: (_: string, listener: () => void) => (click = listener) };
  const game = (current: number | null, turnNum = 0, more = {}) => ({ number: 1, seat: 1, players: ['Ana', 'Ben', 'Cleo'], state: { turn: { currentPlayerIndex: current, turnNum } }, ...more });
  let view = { status: 'connected', game: game(0) } as unknown as View;
  let listener = () => {};
  const send = vi.fn();
  const sounds = { play: vi.fn(), call: vi.fn() };
  showDing({ view: () => view, subscribe: (l: () => void) => ((listener = l), () => {}), send } as never, button as never, note as never, sounds);
  const change = (changes: object) => {
    view = { ...view, ...changes };
    listener();
  };
  const ding = (seat: number, to: number) => change({ latest: { type: 'dinged', seat, to } });
  return { button, label, note, send, sounds, game, change, ding, click: () => click(), off: () => attributes.get('aria-disabled') === 'true', text: () => note.textContent.replace(/[\u2068\u2069]/g, '') };
}

test('the button is there on the turns of the others, while they are here', () => {
  const { button, change, game } = open();
  expect(button.hidden).toBe(false);
  const shown = (changes: object) => {
    change(changes);
    return !button.hidden;
  };
  expect(shown({ game: game(1) })).toBe(false); // Yours.
  expect(shown({ game: game(2) })).toBe(true);
  expect(shown({ room: { players: [{ name: 'Cleo', connected: false }] } })).toBe(false);
  expect(shown({ room: undefined })).toBe(true);
  expect(shown({ game: game(2, 0, { watching: true }) })).toBe(false);
  expect(shown({ game: game(null) })).toBe(false); // Over.
  expect(shown({ game: undefined })).toBe(false);
});

test('it dings whoever’s turn it is, and then rests for everyone', () => {
  const { click, send, ding, label, sounds, text, off, change, game } = open();
  click();
  expect(send.mock.calls).toEqual([[{ type: 'ding', to: 0 }]]);
  ding(2, 0); // Cleo was faster.
  expect([text(), label.textContent, off()]).toEqual(['Cleo dinged Ana', 'Dinged', true]);
  change({ room: { players: [] } }); // Something else, with the same `latest`.
  expect([sounds.play.mock.calls, sounds.call.mock.calls]).toEqual([[['ding']], []]);
  click();
  change({ game: game(2, 1) });
  expect([text(), label.textContent, off()]).toEqual(['', 'Ding', true]);
  click();
  expect(send).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(AGAIN);
  expect(off()).toBe(false);
  click();
  expect(send).toHaveBeenLastCalledWith({ type: 'ding', to: 2 });
});

test('you are told that it’s your turn, until you move or have had time to read it', () => {
  const { ding, change, game, note, sounds, text } = open();
  change({ game: game(1, 1) });
  ding(0, 1);
  expect([text(), note.you]).toEqual(['Ana dinged you. It’s your turn!', true]);
  expect([sounds.play.mock.calls, sounds.call.mock.calls]).toEqual([[], [['ding']]]);
  vi.advanceTimersByTime(6000);
  expect(text()).toBe('');
  ding(2, 1);
  change({ game: game(2, 2) });
  expect(text()).toBe('');
});

test('in a hidden tab, the title calls you, and the note waits for you', () => {
  const { ding, change, game, text } = open();
  change({ game: game(1, 1) });
  turnTo(true);
  ding(0, 1);
  vi.advanceTimersByTime(60_000);
  expect([page.title, text()]).toEqual(['🔔 Your turn! Hanabi', 'Ana dinged you. It’s your turn!']);
  turnTo(false);
  expect(page.title).toBe('Hanabi');
  vi.advanceTimersByTime(5000);
  expect(text()).not.toBe('');
  vi.advanceTimersByTime(1000);
  expect(text()).toBe('');
});
