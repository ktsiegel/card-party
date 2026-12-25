import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { turnTime } from './turn-times.ts';

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

const view = (currentPlayerIndex: number | null, times?: number[]) =>
  ({ game: { state: { turn: { currentPlayerIndex } } }, turnTimes: times && { times, at: 1_000_000 } }) as unknown as View;

test('only the time of whoever’s turn it is counts on', () => {
  const during = view(1, [59_999, 247_000, 3_727_000]);
  const all = (shown: View) => [0, 1, 2].map((seat) => turnTime(shown, seat));
  expect(all(during)).toEqual(['0:59', '4:07', '1:02:07']);
  vi.advanceTimersByTime(3500);
  expect(all(during)).toEqual(['0:59', '4:10', '1:02:07']);
  expect(all(view(null, [59_999, 247_000, 3_727_000]))).toEqual(['0:59', '4:07', '1:02:07']); // The game is over.
});

test('there is no time before the server says it, nor without a game', () => {
  expect(turnTime(view(0), 0)).toBeUndefined();
  expect(turnTime({ ...view(0, [5]), game: undefined }, 0)).toBeUndefined();
});
