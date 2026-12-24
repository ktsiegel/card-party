import { getDeceptiveClueRank, getNumCopiesOfCard, getVariantByRecipe } from '@hanabi-live/game';
import { expect, test } from 'vitest';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { rulesOf } from './variant-rules.ts';
import { VARIANT_GROUPS } from './variants.ts';

const variants = VARIANT_GROUPS.flatMap((group) => group.variants).map(({ recipe }) => getVariantByRecipe(recipe));
const changes = (recipe: string) => rulesOf(getVariantByRecipe(recipe)).changes;

// The texts are written by hand, so this compares what they say with the rules.
test('the texts agree with the rules', () => {
  for (const variant of variants) {
    const { recipe, suits, ranks, clueRanks } = variant;
    const text = changes(recipe).join(' ');
    const special = /^r-y-g-b(-p)?-(?!t)/.test(recipe) && suits.at(-1)!;
    if (special) {
      expect(text, recipe).toContain(special.name.toLowerCase());
    }
    expect(/backwards/.test(text), recipe).toBe(variant.hasInverted);
    expect(/only one copy/.test(text), recipe).toBe(
      suits.some((suit) => ranks.some((rank) => rank < 5 && !suit.reversed && !variant.upOrDown && getNumCopiesOfCard(suit, rank, variant) === 1)),
    );
    for (const rank of [1, 5] as const) {
      expect(text.includes(`can’t say “${rank}”`), recipe).toBe(!variant.oddsAndEvens && !clueRanks.includes(rank));
    }
    if (/de$/.test(recipe)) {
      suits.forEach(({ name }, i) => {
        const said = text.match(/“\d” for [^“.]*/g)!.find((part) => part.includes(name.toLowerCase()));
        expect(said, recipe).toContain(`“${getDeceptiveClueRank(variant, i)}”`);
      });
    }
  }
});

test('the clues of a variant', () => {
  expect(changes('r-y-g-b-p')).toEqual([
    'The standard game: five suits, each built from 1 up to 5.',
    'Clues you can give: red, yellow, green, blue and purple, or 1, 2, 3, 4 and 5.',
  ]);
  expect(changes('r-y-g-b-p_oe').at(-1)).toBe('Clues you can give: red, yellow, green, blue and purple, or odd and even.');
  expect(changes('berry-navy-sky-iceea-aquaea-oceanea').at(-1)).toBe('Clues you can give: blue, or 1, 2, 3, 4 and 5.');
  expect(changes('tomato-mahogany-carrot-berry-navy-sky').at(-2)).toBe(
    'The suits, and the clues that touch them: tomato (red), mahogany (red), carrot (red), berry (blue), navy (blue) and sky (blue).',
  );
});
