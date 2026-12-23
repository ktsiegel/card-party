import { expect, test } from 'vitest';
import { fitViewport, sameViewport } from './viewport';

test('caps high pixel ratios and keeps lower ones', () => {
  expect(fitViewport(390, 844, 3)).toEqual({ width: 390, height: 844, pixelRatio: 2 });
  expect(fitViewport(1280, 720, 1.25).pixelRatio).toBe(1.25);
  expect(fitViewport(390, 844, 3, 1.5).pixelRatio).toBe(1.5);
});

test('a collapsed canvas still gives a finite aspect ratio', () => {
  const { width, height } = fitViewport(0, 0, 1);
  expect(width / height).toBe(1);
});

test('a pixel ratio change alone counts as a new viewport', () => {
  // Happens when the window moves to another monitor without changing size.
  expect(sameViewport(fitViewport(800, 600, 1), fitViewport(800, 600, 2))).toBe(false);
  expect(sameViewport(fitViewport(800, 600, 3), fitViewport(800, 600, 2))).toBe(true);
});
