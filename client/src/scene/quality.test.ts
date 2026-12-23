import { expect, test } from 'vitest';
import { type Level, LEVELS, takeTurns, watchFrames } from './quality';

/** The levels chosen while frames take these times, over and over. */
function levelsAfter(first: Level, times: number[], frames = 2000): Level[] {
  const watch = watchFrames(first);
  return Array.from({ length: frames }, (_, i) => watch(times[i % times.length]!)).filter((level) => level !== null);
}

test('each level is less work than the one above', () => {
  const work = ({ pixelRatio, pixels, reflections, every, shadows }: (typeof LEVELS)[Level]) => [pixelRatio, pixels, reflections, 1 / every, shadows];
  const [high, medium, low] = Object.values(LEVELS).map(work);
  high!.forEach((amount, i) => {
    expect(medium![i]).toBeLessThan(amount);
    expect(low![i]).toBeLessThanOrEqual(medium![i]!);
  });
});

test('the quality goes down a level at a time while frames are slow, and stays at the lowest', () => {
  expect(levelsAfter('high', [33])).toEqual(['medium', 'low']);
  expect(levelsAfter('medium', [33])).toEqual(['low']);
  expect(levelsAfter('low', [33])).toEqual([]);
});

test('smooth frames, hiccups and a slow start change nothing', () => {
  expect(levelsAfter('high', [16.7])).toEqual([]);
  expect(levelsAfter('high', [16.7, 16.7, 60])).toEqual([]);
  expect(levelsAfter('high', [...Array(120).fill(200), ...Array(1880).fill(16.7)])).toEqual([]);
  // One slow spell, then smooth again.
  expect(levelsAfter('high', [...Array(240).fill(16.7), ...Array(120).fill(50), ...Array(1640).fill(16.7)])).toEqual([]);
});

test('redraws take turns, and all happen at once after a change', () => {
  const three = [takeTurns(0), takeTurns(1), takeTurns(2)];
  const run = (frames: number) => Array.from({ length: frames }, () => three.map((each) => (each.next() ? 'x' : '.')).join(''));
  for (const each of three) each.setQuality(LEVELS.low);
  expect(run(7)).toEqual(['xxx', '.x.', '..x', 'x..', '.x.', '..x', 'x..']);
  for (const each of three) each.setQuality(LEVELS.high);
  expect(run(3)).toEqual(['xxx', 'xxx', 'xxx']);
});
