import {
  doesCardMatchClueColor,
  doesCardMatchClueRank,
  getDeceptiveClueRank,
  getNumCopiesOfCard,
  getVariantByRecipe,
  type SuitIndex,
  type VariantId,
} from '@hanabi-live/game';
import { expect, test } from 'vitest';
import { addCatalogVariants } from '../../vendor/hanabi-live/packages/game/src/gameData.ts';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { rulesOf } from './variant-rules.ts';
import { VARIANT_GROUPS } from './variants.ts';

// The one that isn't in hanabi-live's list.
addCatalogVariants([{ id: 1000 as VariantId, name: 'Rainbow (6 Suits)', recipe: 'r-y-g-b-p-ra', suits: ['Red', 'Yellow', 'Green', 'Blue', 'Purple', 'Rainbow'] }]);
const variants = VARIANT_GROUPS.flatMap((group) => group.variants).map(({ recipe }) => getVariantByRecipe(recipe));
const changes = (recipe: string) => rulesOf(getVariantByRecipe(recipe)).changes;

// The texts are written by hand. This compares the parts that a test can read with the rules. It leaves out
// the basics, prism's colors, and how many copies there are when it's more than one.
test('the texts agree with the rules', () => {
  for (const variant of variants) {
    const { recipe, suits, ranks, clueColors, clueRanks } = variant;
    const text = changes(recipe).join(' ');
    // The special suits, 1s and 5s: which clues touch them.
    if (/^r-y-g-b(-p)?(-(?!p$|p[_.-]|t)|_[15])/.test(recipe)) {
      const [line] = changes(recipe);
      const suit = suits.at(-1)!;
      const rank = /_5/.test(recipe) ? 5 : 1;
      if (!recipe.includes('_')) {
        expect(line, recipe).toContain(suit.name.toLowerCase());
      }
      const colors = clueColors.filter((color) => doesCardMatchClueColor(variant, color, suit, rank)).length;
      const numbers = clueRanks.filter((said) => doesCardMatchClueRank(variant, said, (suits.length - 1) as SuitIndex, suit, rank)).length;
      expect(/every (color )?clue/i.test(line!), recipe).toBe(colors === clueColors.length);
      expect(/no (color )?clue/i.test(line!), recipe).toBe(colors === 0);
      expect(/every (number )?clue/i.test(line!), recipe).toBe(numbers === clueRanks.length);
      expect(/no (number )?clue/i.test(line!), recipe).toBe(numbers === 0);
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
