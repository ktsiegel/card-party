import { getVariantByRecipe, isCardTouchedByClueColor, isCardTouchedByClueRank, type KnownCardIdentity, START_CARD_RANK, type SuitIndex } from '@hanabi-live/game';
import { expect, test, vi } from 'vitest';
import curated from '../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { drawMarks, marksOf, type Warning } from './card-marks.ts';
import { CLUE_COLORS, suitLook } from './suits.ts';

/** What the marks on a card say, in short. */
function read(recipe: string, suitIndex: number, rank: number): string {
  const { colors, numbers, swap, down, copies } = marksOf(getVariantByRecipe(recipe), { suitIndex, rank } as KnownCardIdentity);
  return [colors && `[${colors}]`, numbers && `(${numbers})`, swap && 'swap', down && 'down', copies && `×${copies}`].filter(Boolean).join(' ');
}
const row = (recipe: string, suitIndex: number, ranks = [1, 2, 3, 4, 5]) => ranks.map((rank) => read(recipe, suitIndex, rank));
const ALL = '[Red,Yellow,Green,Blue]';

test('a standard card has no marks', () => {
  for (const suit of [0, 1, 2, 3, 4]) expect(row('r-y-g-b-p', suit)).toEqual(['', '', '', '', '']);
});

test.each([
  ['ra', ALL], ['pi', '(1,2,3,4,5)'], ['wh', '[]'], ['br', '()'], ['om', `${ALL} (1,2,3,4,5)`],
  ['nu', '[] ()'], ['brra', `${ALL} ()`], ['whpi', '[] (1,2,3,4,5)'], ['or', 'swap'],
])('the marks of the special suit %s', (id, marks) => {
  expect(new Set(row(`r-y-g-b-${id}`, 4))).toEqual(new Set([marks]));
  expect(row(`r-y-g-b-${id}`, 0)).toEqual(['', '', '', '', '']);
  // Its dark version has one copy of each card. That is usual for a 5.
  const dark = marks.replace('Blue]', 'Blue,Purple]');
  expect(row(`r-y-g-b-p-${id}.dark`, 5)).toEqual([...Array(4).fill(`${dark} ×1`), dark]);
});

test.each([
  ['ra', '[Red,Yellow,Green,Blue,Purple]', ''], ['pi', '', 'all'], ['wh', '[]', ''], ['br', '', '()'], ['om', '[Red,Yellow,Green,Blue,Purple]', 'all'],
  ['nu', '[]', '()'], ['brra', '[Red,Yellow,Green,Blue,Purple]', '()'], ['whpi', '[]', 'all'], ['or', 'swap', ''],
])('the marks of special 1s and 5s: %s', (id, first, second) => {
  for (const [rank, others] of [[1, '(2,3,4,5)'], [5, '(1,2,3,4)']] as const) {
    const marks = [first, second.replace('all', others)].filter(Boolean).join(' ');
    for (const suit of [0, 1, 2, 3, 4]) {
      expect(row(`r-y-g-b-p_${rank}${id}`, suit)).toEqual([1, 2, 3, 4, 5].map((each) => (each === rank ? marks : '')));
    }
  }
});

test('the marks of the other variants', () => {
  expect(row('r-y-g-b-pr', 4)).toEqual(['[Red]', '[Yellow]', '[Green]', '[Blue]', '[Red]']);
  expect(row('r-y-g-b-p-bk', 5)).toEqual(['×1', '×1', '×1', '×1', '']);
  expect([0, 1, 2, 3, 4].map((suit) => read('r-y-g-b-p_1de', suit, 1))).toEqual(['(2)', '(3)', '(4)', '(5)', '(2)']);
  expect([0, 1, 2, 3, 4].map((suit) => read('r-y-g-b-p_5de', suit, 5))).toEqual(['(1)', '(2)', '(3)', '(4)', '(1)']);
  expect(row('r-y-g-b-p.rev', 4)).toEqual(['down ×1', 'down', 'down', 'down', 'down ×3']);
  expect(row('r-y-g-b-p-t_3crit', 5)).toEqual(['', '', '×1', '', '']);
  expect(row('r-y-g-b-p-t_1scarce', 0)).toEqual(['×2', '', '', '', '']);
  expect(row('r-y-g-b-p_sudoku', 0)).toEqual(['×2', '', '', '', '×2']);
  expect(row('r-y-g-b-p-t_updown', 5, [START_CARD_RANK, 1, 5])).toEqual(['()', '×1', '']);
  for (const plain of ['_cowpig', '_duck', '_cb', '_nb', '_cb_nb', '_oe', '-t_hole']) {
    expect(row(`r-y-g-b-p${plain}`, 0), plain).toEqual(['', '', '', '', '']);
  }
  expect(row('tomato-mahogany-emerald-olive-berry-navy', 3)).toEqual(Array(5).fill('[Green]'));
  expect(row('berry-navy-sky-iceea-aquaea-oceanea', 0)).toEqual(Array(5).fill('[Blue]'));
  expect(row('peach-gold-magenta-lime-jade-cyan', 4)).toEqual(Array(5).fill('[Yellow,Blue]'));
});

test('the marks agree with the rules on every clue and every card of every variant', () => {
  const plain = getVariantByRecipe('r-y-g-b-p');
  expect(CLUE_COLORS).toEqual(Object.fromEntries(plain.suits.map(({ name }, i) => [name, suitLook(plain, i)])));
  for (const recipe of curated.flatMap((group) => group.recipes)) {
    const variant = getVariantByRecipe(recipe);
    variant.suits.forEach((suit, suitIndex) => {
      for (const rank of variant.ranks) {
        const { colors, numbers } = marksOf(variant, { suitIndex: suitIndex as SuitIndex, rank });
        const card = `${recipe} ${suit.name} ${rank}`;
        for (const color of colors ?? []) expect(CLUE_COLORS[color], card).toBeDefined();
        for (const said of variant.colorCluesTouchNothing ? [] : variant.clueColors) {
          const touched = isCardTouchedByClueColor(variant, said, suit, rank);
          expect((colors ?? suit.clueColors.map(({ name }) => name)).includes(said.name), card).toBe(touched);
        }
        if (variant.oddsAndEvens || variant.rankCluesTouchNothing) continue;
        for (const said of variant.clueRanks) {
          const touched = isCardTouchedByClueRank(variant, said, suitIndex as SuitIndex, suit, rank);
          expect((numbers ?? [rank]).includes(said), card).toBe(touched);
        }
      }
    });
  }
});

test('the marks are drawn as they read', () => {
  vi.stubGlobal('Path2D', class { constructor(readonly path?: string) {} roundRect() {} });
  /** The texts on a card, and the paths of its symbols. */
  const draw = (recipe: string, suitIndex: number, rank: number, warning?: Warning) => {
    const [texts, paths]: [string[], string[]] = [[], []];
    const calls = { fillText: (text: string) => texts.push(text), fill: (shape?: { path?: string }) => shape?.path && paths.push(shape.path) };
    const context = new Proxy(calls, { get: (_, name) => calls[name as 'fill'] ?? (() => {}), set: () => true });
    drawMarks(context as unknown as CanvasRenderingContext2D, marksOf(getVariantByRecipe(recipe), { suitIndex, rank } as KnownCardIdentity), undefined, '', warning);
    return { texts, paths };
  };
  expect(draw('r-y-g-b-pi', 4, 2).texts).toEqual(['1-5']);
  expect(draw('r-y-g-b-p_1pi', 0, 1).texts).toEqual(['2-5']);
  expect(draw('r-y-g-b-p_1de', 0, 1).texts).toEqual(['“2”']);
  expect(draw('r-y-g-b-br', 4, 2).texts).toEqual(['#']);
  expect(draw('r-y-g-b-p-bk', 5, 2).texts).toEqual(['×1']);
  // An arrow each way, and one down.
  expect(new Set(draw('r-y-g-b-or', 4, 2).paths).size).toBe(2);
  expect(draw('r-y-g-b-p.rev', 4, 2).paths).toHaveLength(1);
  // An exclamation point, and on a discard the triangle behind it.
  expect([undefined, 'disc', 'triangle'].map((warning) => draw('r-y-g-b-p', 0, 5, warning as Warning).paths.length)).toEqual([0, 1, 2]);
});
