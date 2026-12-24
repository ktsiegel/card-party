import { cardOrderSchema, gameReducer, getDefaultMetadata, getInitialGameState, getVariantByRecipe, type KnownCardIdentity, type Rank, type SuitIndex } from '@hanabi-live/game';
import { expect, test } from 'vitest';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { hasSign, stackOrder } from './stack-signs';

/** What the sign of each suit says, once these cards were played: its number first, and then the ranks, such as "4 543". */
function signs(recipe: string, ...plays: string[]): (string | undefined)[] {
  const variant = getVariantByRecipe(recipe);
  const metadata = getDefaultMetadata(2, recipe);
  let state = getInitialGameState(metadata);
  const shown: Record<number, KnownCardIdentity> = {};
  for (const play of plays) {
    const [suitIndex, ranks] = play.split(' ') as [string, string];
    for (const rank of ranks) {
      const order = cardOrderSchema.parse(Object.keys(shown).length);
      const identity = { suitIndex: Number(suitIndex) as SuitIndex, rank: Number(rank) as Rank };
      shown[order] = identity;
      for (const type of ['draw', 'play'] as const) state = gameReducer(state, { type, playerIndex: 0, order, identity }, 'seat', metadata);
    }
  }
  return variant.suits.map((_, suit) => {
    if (!hasSign(variant, suit)) return undefined;
    const { played, next, later } = stackOrder(variant, state, shown, suit)!;
    const ways = { up: '↑', down: '↓' };
    return [played.join(''), next.map(({ rank, way }) => `${rank}${way ? ways[way] : ''}`).join(' or '), later.join('')].join(' | ');
  });
}

test('reversed suits count down, and the others have no sign', () => {
  const none = [undefined, undefined, undefined, undefined];
  expect(signs('r-y-g-b-p.rev', '0 12')).toEqual([...none, ' | 5↓ | 4321']);
  expect(signs('r-y-g-b-p.rev', '4 54')).toEqual([...none, '54 | 3↓ | 21']);
  expect(signs('r-y-g-b-p.rev', '4 54321')).toEqual([...none, '54321 |  | ']);
});

// 7 is a START card.
test('"Up or Down" stacks go either way until the second card', () => {
  expect(signs('r-y-g-b-p-t_updown', '0 12', '1 7', '2 543', '4 74', '5 72345')).toEqual([
    '12 | 3↑ | 45',
    '7 | 2↑ or 4↓ | ',
    '543 | 2↓ | 1',
    ' | 1↑ or 7 or 5↓ | ',
    '74 | 3↓ | 21',
    '72345 |  | ',
  ]);
});

test('Sudoku stacks each start with another number, and go on from 5 to 1', () => {
  expect(signs('r-y-g-b-p_sudoku')).toEqual(Array(5).fill(' | 1 or 2 or 3 or 4 or 5 | '));
  expect(signs('r-y-g-b-p_sudoku', '0 3451', '1 51', '4 23451')).toEqual([
    '3451 | 2 | ',
    '51 | 2 | 34',
    ' | 1 or 4 | ',
    ' | 1 or 4 | ',
    '23451 |  | ',
  ]);
  // Only one start is left for the last stack.
  expect(signs('r-y-g-b-p_sudoku', '0 1', '1 2', '2 3', '3 4')[4]).toBe(' | 5 | 1234');
});

test('says nothing about a stack with a card that was not named', () => {
  const variant = getVariantByRecipe('r-y-g-b-p_sudoku');
  const state = getInitialGameState(getDefaultMetadata(2, variant.recipe));
  expect(stackOrder(variant, { ...state, playStacks: [[3], [], [], [], []] as never }, {}, 0)).toBeUndefined();
});
