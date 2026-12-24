import { getVariantByRecipe } from '@hanabi-live/game';
import { expect, test, vi } from 'vitest';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { GAP, MOST, SPENT } from './scene/fireworks.ts';
import { GAPS, LAST, makeWinShow, STILL_GAP } from './win-show.ts';

const variant = getVariantByRecipe('r-y-g-b-p');

/** The seconds and the suits of a whole show, at 60 frames a second. */
function watch(still: boolean, first = 2) {
  const launches: { at: number; suit: number }[] = [];
  let at = 0;
  const show = makeWinShow({ launch: (_, suit) => launches.push({ at, suit }) });
  show.start(variant, first);
  for (; at < 60; at += 1 / 60) show.update({ delta: 1 / 60, still });
  return launches;
}

test.each([[false], [true]])('a win sets off fireworks of every suit, none of which is cut off or left out (reduced motion: %s)', (still) => {
  const launches = watch(still);
  expect(launches.slice(0, 7).map(({ suit }) => suit)).toEqual([2, 3, 4, 0, 1, 2, 3]);
  expect(launches[0]!.at).toBe(0);
  expect(launches.at(-1)!.at).toBeGreaterThan(LAST - 1.7);
  expect(launches.at(-1)!.at).toBeLessThanOrEqual(LAST + 0.02 * launches.length);
  launches.forEach(({ at }, i) => {
    if (i > 0) expect(at - launches[i - 1]!.at).toBeGreaterThan(GAP);
    // The one whose place it takes. A picture of a firework lasts 7 seconds.
    if (i >= MOST) expect(at - launches[i - MOST]!.at).toBeGreaterThan(still ? 7 : SPENT);
  });
  expect(launches.length).toBeGreaterThan(still ? 7 : 14);
});

test('it waits in a hidden tab instead of catching up, and stops for a new game', () => {
  const launch = vi.fn();
  const show = makeWinShow({ launch });
  show.start(variant, 0);
  show.update({ delta: 6, still: false });
  show.update({ delta: 0.1, still: false });
  show.update({ delta: 0.1, still: false });
  expect(launch.mock.calls).toEqual([[variant, 0], [variant, 1]]);
  show.update({ delta: 5, still: true });
  show.update({ delta: 5, still: true });
  expect(launch).toHaveBeenCalledTimes(2);
  show.start(variant, 0);
  show.stop();
  show.update({ delta: 5, still: false });
  show.update({ delta: 5, still: false });
  expect(launch).toHaveBeenCalledTimes(2);
  expect(Math.min(...GAPS, STILL_GAP)).toBeGreaterThan(GAP);
});
