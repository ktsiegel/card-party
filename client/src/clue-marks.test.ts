import { expect, test } from 'vitest';
import { knownOf } from './clue-marks';

test('tells what is left from what the cards you see rule out', () => {
  // A card that is green or blue, and not a 3. You see all of the green 1s, and the blue cards but one.
  const fromClues = [[2, 1], [2, 2], [3, 1], [3, 5]] as const;
  expect(knownOf({ possibleCardsFromClues: fromClues, possibleCards: [[2, 2], [3, 5]] })).toEqual({
    suits: { left: [2, 3], gone: [] },
    ranks: { left: [2, 5], gone: [1] },
  });
  expect(knownOf({ possibleCardsFromClues: fromClues, possibleCards: [] })).toBeUndefined();
});
