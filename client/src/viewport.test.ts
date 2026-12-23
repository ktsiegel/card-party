import { expect, test } from 'vitest';
import { fitViewport, sameViewport, SHARPEST } from './viewport';

test('caps high pixel ratios and keeps lower ones', () => {
  expect(fitViewport(390, 844, 3)).toEqual({ width: 390, height: 844, pixelRatio: 2 });
  expect(fitViewport(1280, 720, 1.25).pixelRatio).toBe(1.25);
  expect(fitViewport(390, 844, 3, { ...SHARPEST, pixelRatio: 1.5 }).pixelRatio).toBe(1.5);
});

test('laptops stay sharp, and larger windows stay within the most pixels', () => {
  // The whole screen of a 13-inch, a 14-inch and a 16-inch MacBook.
  for (const [width, height] of [[1470, 956], [1512, 982], [1728, 1117]] as const) expect(fitViewport(width, height, 2).pixelRatio).toBe(2);
  const { width, height, pixelRatio } = fitViewport(3840, 2160, 2);
  expect(width * height * pixelRatio ** 2).toBeCloseTo(SHARPEST.pixels);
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
