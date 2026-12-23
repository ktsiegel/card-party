import { describe, expect, test } from 'vitest';
import type { Card } from './cards';
import { DECK, describeCards, replay, takeTurn, TURNS } from './clues';
import { cluesFor } from './giving';
import { sampleGame } from './sample';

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

test.each([2, 3, 4, 5])('the sample game for %i players follows the rules, and it is your turn', (players) => {
  // It throws if a turn isn't allowed.
  const { deck, start } = sampleGame(players);
  for (const stack of start.playStacks) {
    expect(stack.map((order) => deck[order]![1])).toEqual(stack.map((_, i) => i + 1));
    expect(stack).not.toEqual([]);
  }
  expect(start.turn % players).toBe(0);
  expect(start.hands.map((hand) => hand.length)).toEqual(Array(players).fill(players < 4 ? 5 : 4));
});

test('the deck is whole', () => {
  const copies = [0, 3, 2, 2, 2, 1];
  for (const card of DECK) expect(DECK.filter((other) => other.join() === card.join())).toHaveLength(copies[card[1]]!);
  expect(DECK).toHaveLength(50);
});

describe('taking a turn', () => {
  // You hold red 4, purple 4, green 4 and yellow 3. The stacks are at red 3, yellow 2, green 1, blue 2 and purple 1.
  const game = replay(DECK, TURNS);
  const [red4, purple4] = game.hands[0]!;

  test('a card that fits goes on its stack, and you draw a new one', () => {
    const next = takeTurn(game, DECK, { type: 'play', order: red4! })!;
    expect(next.playStacks[0]!.at(-1)).toBe(red4);
    expect(next.hands[0]).toEqual([...game.hands[0]!.slice(1), 33]);
    expect(next).toMatchObject({ clueTokens: 5, drawn: 34, discardStacks: game.discardStacks });
  });

  test('a card that does not fit is discarded, without winning a clue back', () => {
    const next = takeTurn(game, DECK, { type: 'play', order: purple4! })!;
    expect(next.playStacks).toEqual(game.playStacks);
    expect(next.discardStacks[4]).toContain(purple4);
    expect(next.clueTokens).toBe(5);
  });

  test('a discard wins a clue back, and is not allowed with all 8', () => {
    const discard = { type: 'discard', order: red4! } as const;
    expect(takeTurn(game, DECK, discard)!.clueTokens).toBe(6);
    expect(takeTurn({ ...game, clueTokens: 8 }, DECK, discard)).toBeUndefined();
  });

  test('playing a 5 wins a clue back, up to 8', () => {
    const play = { type: 'play', order: 1 } as const;
    const deck: Card[] = [['red', 1], ['red', 5]];
    const last = { ...game, turn: 0, hands: [[1], []], playStacks: [[2, 3, 4, 6], [], [], [], []], drawn: 2 };
    // The orders below the 5 only need numbers to be sorted by.
    const four = Object.assign([...deck], { 2: ['red', 1], 3: ['red', 2], 4: ['red', 3], 6: ['red', 4] }) as Card[];
    expect(takeTurn({ ...last, clueTokens: 3 }, four, play)!.clueTokens).toBe(4);
    expect(takeTurn({ ...last, clueTokens: 8 }, four, play)!.clueTokens).toBe(8);
  });

  test('a player has one action a turn', () => {
    const next = takeTurn(game, DECK, { type: 'rank', target: 1, value: 1 })!;
    expect(next.clueTokens).toBe(4);
    // It is Varun's turn now, so your cards and clues are refused.
    expect(takeTurn(next, DECK, { type: 'play', order: red4! })).toBeUndefined();
    expect(takeTurn(next, DECK, { type: 'rank', target: 1, value: 1 })).toBeUndefined();
  });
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
