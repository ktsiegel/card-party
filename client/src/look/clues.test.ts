import { expect, test } from 'vitest';
import { DECK, describeCards, replay, TURNS } from './clues';
import { cluesFor } from './giving';

test('a clue touches all matching cards in the hand at that time, and only those', () => {
  const { hands, clues } = replay(
    [['red', 1], ['blue', 2], ['red', 3], ['blue', 1], ['red', 2], ['blue', 3], ['red', 4]],
    [['clue', 1, 'red'], ['discard', 4], ['clue', 1, 'red'], ['clue', 0, 1]],
    2,
    3,
  );
  expect(clues).toEqual([
    { giver: 0, target: 1, type: 'color', color: 0, list: [4] },
    { giver: 0, target: 1, type: 'color', color: 0, list: [6] },
    { giver: 1, target: 0, type: 'rank', rank: 1, list: [0] },
  ]);
  expect(hands).toEqual([[0, 1, 2], [3, 5, 6]]);
});

test('the sample game follows the rules', () => {
  const { playStacks, clues } = replay(DECK, TURNS);
  for (const { giver, target, list } of clues) {
    expect(target).not.toBe(giver);
    expect(list).not.toEqual([]);
  }
  for (const stack of playStacks) expect(stack.map((order) => DECK[order]![1])).toEqual(stack.map((_, i) => i + 1));
  let tokens = 8;
  for (const [action] of TURNS) {
    if (action === 'discard') expect(tokens++).toBeLessThan(8);
    if (action === 'clue') expect(tokens--).toBeGreaterThan(0);
  }
});

test('the sample leaves 5 clues, and a clue that touches no card is not on offer', () => {
  const game = replay(DECK, TURNS);
  expect(game.clueTokens).toBe(5);
  // Varun holds green 1, purple 3, yellow 4 and red 2.
  expect(cluesFor(game, DECK, 1).map(describeCards)).toEqual([
    'one red card', 'one yellow card', 'one green card', 'no blue cards', 'one purple card', 'one 1', 'one 2', 'one 3', 'one 4', 'no 5s',
  ]);
  expect(cluesFor({ ...game, clueTokens: 0 }, DECK, 1)).toEqual([]);
});
