import { getVariantByRecipe, type KnownCardIdentity } from '@hanabi-live/game';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import type { Game, View } from './connection.ts';
import { makeQueue, type Move, PAUSE, whyStopped } from './queue.ts';

const YOU = 0;
type Entry = { type: 'clue'; from: number; to: number } | { type: 'play' | 'misplay' | 'discard'; from: number; order: number };
/** A game of four: Ana (you), Ben, Cleo and Dee, whose cards are 0 to 3, 4 to 7, 8 to 11 and 12 to 15. */
function deal({ news = [], current = 1, turn = 2, tokens = 4, hands = {}, number = 1, more = {} }: {
  news?: Entry[]; current?: number | null; turn?: number; tokens?: number; hands?: Record<number, number[]>; number?: number; more?: Partial<Game>;
} = {}): Game {
  // Ben has red 1, red 2, blue 3, green 4. Dee's first is a red 2 as well.
  const [red, green, blue] = [0, 2, 3];
  const cards: [number, number][] = [[red, 1], [red, 2], [blue, 3], [green, 4]];
  const shown = Object.fromEntries([...cards.map(([suitIndex, rank], i) => [4 + i, { suitIndex, rank }]), [12, { suitIndex: red, rank: 2 }], [13, { suitIndex: blue, rank: 1 }]]) as Record<number, KnownCardIdentity>;
  const log = news.map((entry) =>
    entry.type === 'clue'
      ? { type: 'clue', action: { playerIndex: entry.from, receiverIndex: entry.to } }
      : { type: entry.type === 'misplay' ? 'play' : entry.type, action: { type: entry.type, playerIndex: entry.from, order: entry.order } });
  const state = {
    hands: [0, 1, 2, 3].map((seat) => hands[seat] ?? [0, 1, 2, 3].map((i) => seat * 4 + i)),
    log,
    strikes: news.filter(({ type }) => type === 'misplay'),
    clueTokens: tokens,
    turn: { currentPlayerIndex: current, turnNum: turn },
  };
  return { number, seat: YOU, players: ['Ana', 'Ben', 'Cleo', 'Dee'], variant: getVariantByRecipe('r-y-g-b-p')!, shown, state, ...more } as unknown as Game;
}

const play = { type: 'play', order: 1 } as Move;
const discard = { type: 'discard', order: 1 } as Move;
const redToBen = { type: 'clue', receiverIndex: 1, clue: { type: 'color', color: 0 } } as Move;
const why = (action: Move, now: Parameters<typeof deal>[0]) => whyStopped(action, deal(), deal(now))?.text.replace(/[\u2068\u2069]/g, '');

test('a play or a discard stops after a clue to you or a wrong play, and for nothing else that the others do', () => {
  for (const action of [play, discard]) {
    expect(why(action, { news: [{ type: 'play', from: 3, order: 12 }, { type: 'discard', from: 2, order: 8 }, { type: 'clue', from: 1, to: 2 }] })).toBeUndefined();
    expect(why(action, { news: [{ type: 'clue', from: 2, to: YOU }] })).toBe('Cleo gave you a clue.');
    expect(why(action, { news: [{ type: 'misplay', from: 3, order: 12 }] })).toBe('Dee played a wrong card.');
  }
});

test('what the rules forbid only counts on your turn', () => {
  expect(why(discard, { tokens: 8 })).toBeUndefined();
  expect(why(discard, { tokens: 8, current: YOU })).toBe('The clues are full, so you can’t discard.');
  expect(why(play, { tokens: 8, current: YOU })).toBeUndefined();
  expect(why(redToBen, { tokens: 0 })).toBeUndefined();
  expect(why(redToBen, { tokens: 0, current: YOU })).toBe('There are no clues left.');
  // Ben has played both red cards.
  expect(why(redToBen, { current: YOU, hands: { 1: [6, 7] } })).toBe('Your clue doesn’t match Ben’s cards any more.');
});

test('a clue also stops after what changes it', () => {
  expect(why(redToBen, { hands: { 1: [5, 6, 7, 16] } })).toBe('Ben’s cards have changed.');
  expect(why(redToBen, { news: [{ type: 'clue', from: 2, to: 1 }] })).toBe('Cleo gave Ben a clue.');
  expect(why(redToBen, { news: [{ type: 'play', from: 3, order: 12 }] })).toBe('Dee played a card that you were pointing at.');
  expect(why(redToBen, { news: [{ type: 'play', from: 3, order: 13 }, { type: 'discard', from: 3, order: 12 }, { type: 'clue', from: 3, to: 2 }] })).toBeUndefined();
  expect(why(redToBen, { news: [{ type: 'clue', from: 2, to: YOU }] })).toBe('Cleo gave you a clue.');
});

let page: EventTarget & { hidden: boolean };
beforeEach(() => {
  vi.useFakeTimers();
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(game = deal()) {
  let view: View = { status: 'connected', game };
  let listener = () => {};
  let busy = false;
  const send = vi.fn(() => view.status === 'connected');
  const queue = makeQueue({ view: () => view, subscribe: (added) => ((listener = added), () => {}) }, send, () => busy);
  return {
    queue,
    send,
    setBusy: (on: boolean) => (busy = on),
    change(changes: Partial<View>) {
      view = { ...view, ...changes };
      listener();
    },
    /** Frames for so long, as in a tab that shows. */
    run(milliseconds: number) {
      for (let time = 0; time < milliseconds; time += 100) {
        queue.tick();
        vi.advanceTimersByTime(100);
      }
    },
    state: () => queue.view()?.state,
  };
}
const yours = (more = {}) => deal({ current: YOU, turn: 5, ...more });

test('it goes out once, a moment after the last move has come to rest', () => {
  const { queue, send, setBusy, change, run, state } = open();
  queue.add(play);
  run(5000);
  expect([state(), send.mock.calls.length]).toEqual(['waiting', 0]);
  setBusy(true);
  change({ game: yours() });
  run(5000);
  expect([state(), send.mock.calls.length]).toEqual(['going', 0]);
  setBusy(false);
  run(PAUSE - 100);
  expect(send).not.toHaveBeenCalled();
  run(5000);
  expect(send.mock.calls).toEqual([[{ type: 'move', game: 1, action: play }]]);
  expect(state()).toBe('sent');
  change({ game: deal({ turn: 6 }) });
  expect(state()).toBeUndefined();
});

test('a hidden tab sends it too, without frames', () => {
  const { queue, send, setBusy, change } = open();
  queue.add(play);
  page.hidden = true;
  setBusy(true); // Its animations stand still.
  change({ game: yours() });
  vi.advanceTimersByTime(PAUSE);
  expect(send).toHaveBeenCalledTimes(1);
});

test('you can cancel it until it goes out, and another move takes its place', () => {
  const { queue, send, change, run } = open();
  queue.add(play);
  queue.add(discard);
  expect(queue.view()?.action).toEqual(discard);
  change({ game: yours() });
  run(PAUSE - 200);
  queue.cancel();
  run(5000);
  expect([queue.view(), send.mock.calls.length]).toEqual([undefined, 0]);
});

test('a stopped move waits for you: before your turn it can stay, and on your turn it goes out at once', () => {
  const news: Entry[] = [{ type: 'clue', from: 1, to: YOU }];
  const { queue, send, change, run, state } = open();
  queue.add(play);
  change({ game: deal({ news, current: 2, turn: 3 }) });
  expect(state()).toBe('stopped');
  queue.confirm();
  expect(state()).toBe('waiting');
  news.push({ type: 'clue', from: 3, to: YOU });
  change({ game: yours({ news }) });
  run(5000);
  expect([state(), send.mock.calls.length]).toEqual(['stopped', 0]);
  queue.confirm();
  expect([state(), send.mock.calls.length]).toEqual(['sent', 1]);
});

test('a move that the rules forbid can’t be confirmed', () => {
  const { queue, send, change, state } = open();
  queue.add(discard);
  change({ game: yours({ tokens: 8 }) });
  queue.confirm();
  expect([state(), send.mock.calls.length]).toEqual(['stopped', 0]);
  change({ game: deal({ turn: 6 }) }); // You did something else.
  expect(state()).toBeUndefined();
});

test('it survives a lost connection, but not another game, the end or a refusal', () => {
  const { queue, send, change, run, state } = open();
  queue.add(play);
  change({ status: 'connecting' });
  change({ game: yours() });
  run(5000);
  expect([state(), send.mock.calls.length]).toEqual(['waiting', 0]);
  change({ status: 'connected', game: yours() });
  run(5000);
  expect(state()).toBe('sent');
  change({ latest: { type: 'error', code: 'serverError' } });
  expect(state()).toBeUndefined();

  for (const next of [deal({ number: 2 }), deal({ current: null }), undefined]) {
    change({ game: deal() });
    queue.add(play);
    change({ game: next });
    expect(state()).toBeUndefined();
  }
  change({ game: deal({ more: { watching: true } }) });
  queue.add(play);
  expect(state()).toBeUndefined();
});
