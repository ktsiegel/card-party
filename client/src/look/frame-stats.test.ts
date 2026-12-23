import { expect, test } from 'vitest';
import { summarise } from './frame-stats';

test('percentiles show slow frames that the average hides', () => {
  const times = [...Array<number>(97).fill(10), 40, 40, 50];
  const summary = summarise(times);
  expect(summary.fps).toBeCloseTo(90.9, 1);
  expect(summary.p95).toBe(10);
  expect(summary.p99).toBe(40);
  expect(summary.worst).toBe(50);
});

test('no frames yet gives zeros, not NaN', () => {
  expect(summarise([])).toEqual({ frames: 0, fps: 0, average: 0, p95: 0, p99: 0, worst: 0 });
});
