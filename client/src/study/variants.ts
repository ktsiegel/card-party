/**
 * Variant study (C8): which treatments each curated variant needs, worked out from its rules, and a plain
 * line about each for the variant picker (C39). docs/variant-study.md is the same table. `npx vitest run src/study -u` writes it.
 */
import { getRecipeName, getSuitsById, parseRecipe } from '@hanabi-live/game';
import groups from '../../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';

export const TREATMENTS = {
  suit: 'Extra suit',
  frame: 'Clue frame',
  stamp: 'Number bubble',
  family: 'Shared colors',
  copies: 'Copies tag',
  swap: 'Swap mark',
  buttons: 'Clue buttons',
  hidden: 'Animal sounds',
  unlit: 'Unlit clue',
  sign: 'Stack sign',
  start: 'Start card',
  hole: 'The hole',
} as const;
export type Treatment = keyof typeof TREATMENTS;

const STANDARD = ['r', 'y', 'g', 'b', 'p'];

export function treatmentsOf(recipe: string): Treatment[] {
  const { suits, ranks, flags } = parseRecipe(recipe);
  const known = suits.map(({ id }) => getSuitsById().get(id)!);
  const rules = [...known, ...ranks.map(({ code }) => getSuitsById().get(code)).filter((suit) => suit !== undefined)];
  const families = known.some(({ id }, i) => !STANDARD.includes(id) && suits.some((_, j) => i !== j && known[j]!.clueColors.some((color) => known[i]!.clueColors.includes(color))));
  const deceptive = ranks.some(({ code }) => code === 'de');
  const oneNumberLess = deceptive || ranks.some(({ code }) => getSuitsById().get(code)?.allClueRanks || getSuitsById().get(code)?.noClueRanks);
  const uncluable = known.some((suit) => suit.allClueColors || suit.noClueColors || suit.prism);
  const has: Record<Treatment, boolean> = {
    suit: suits.length > 5 || (!families && suits.some(({ id }) => !STANDARD.includes(id))),
    frame: families || rules.some((suit) => suit.allClueColors || suit.noClueColors || suit.prism),
    stamp: deceptive || flags.includes('updown') || rules.some((suit) => suit.allClueRanks || suit.noClueRanks),
    family: families,
    copies: known.some((suit) => suit.oneOfEach) || suits.some((suit) => suit.flags.includes('dark') || suit.flags.includes('rev')) || ranks.some(({ code }) => code === 'crit' || code === 'scarce') || flags.includes('updown') || flags.includes('sudoku'),
    swap: rules.some((suit) => suit.inverted),
    buttons: flags.includes('oe') || oneNumberLess || uncluable || families,
    hidden: flags.includes('cowpig') || flags.includes('duck'),
    unlit: flags.includes('cb') || flags.includes('nb'),
    sign: flags.includes('updown') || flags.includes('sudoku') || suits.some((suit) => suit.flags.includes('rev')),
    start: flags.includes('updown'),
    hole: flags.includes('hole'),
  };
  return (Object.keys(TREATMENTS) as Treatment[]).filter((treatment) => has[treatment]);
}

/** How clues touch a kind of card, by the ID of its suit. `it` stands for the cards. */
const TOUCH: Record<string, (it: string) => string> = {
  ra: (it) => `Every color clue touches ${it}`,
  pi: (it) => `Every number clue touches ${it}`,
  wh: (it) => `No color clue touches ${it}`,
  br: (it) => `No number clue touches ${it}`,
  om: (it) => `Every clue touches ${it}, color or number`,
  nu: (it) => `No clue ever touches ${it}`,
  brra: (it) => `Every color clue touches ${it}, but no number clue does`,
  whpi: (it) => `Every number clue touches ${it}, but no color clue does`,
};
const OWN: Record<string, string> = {
  'r-y-g-b-p': 'The standard game: five suits, each built from 1 up to 5.',
  'r-y-g-b-p-bk': 'A sixth suit, black, with only one copy of every card. Lose one and that suit can’t be finished.',
  'r-y-g-b-pr': 'The fifth suit’s cards are each touched by one color, set by their number: 1 red, 2 yellow, 3 green, 4 blue, 5 red.',
  'r-y-g-b-or': 'The fifth suit is orange, and it works backwards: choosing Play discards an orange card, and choosing Discard plays it.',
  'r-y-g-b-p-pr.dark': 'A sixth suit whose cards are each touched by one color, set by their number: 1 red, 2 yellow, 3 green, 4 blue, 5 purple. Only one copy of each card.',
  'r-y-g-b-p-or.dark': 'A sixth suit, orange, that works backwards: choosing Play discards the card, and choosing Discard plays it. Only one copy of each card.',
  'r-y-g-b-p.rev': 'Purple is built downwards, from 5 to 1. It has three 5s and only one 1.',
  'r-y-g-b-p-t_2crit': 'Six suits, and only one copy of every 2.',
  'r-y-g-b-p-t_3crit': 'Six suits, and only one copy of every 3.',
  'r-y-g-b-p-t_4crit': 'Six suits, and only one copy of every 4.',
  'r-y-g-b-p-t_1scarce': 'Six suits, and two copies of every 1 instead of three.',
  'r-y-g-b-p_cowpig': 'You see which cards a clue touches, but hear only “Moo” for a color or “Oink” for a number.',
  'r-y-g-b-p_duck': 'You see which cards a clue touches, but hear only “Quack”: not even whether it was a color or a number.',
  'r-y-g-b-p_cb': 'Color clues don’t point at any cards. You learn only that you hold at least one card of that color.',
  'r-y-g-b-p_nb': 'Number clues don’t point at any cards. You learn only that you hold at least one card of that number.',
  'r-y-g-b-p_cb_nb': 'No clue points at any cards. You learn only that something in your hand matches it.',
  'r-y-g-b-p_oe': 'The only number clues are “odd” (1, 3 and 5) and “even” (2 and 4).',
  'r-y-g-b-p-t_updown': 'Six suits, each built up from 1 or down from 5, as you choose. A Start card can begin a suit in place of its 1 or 5, and there is only one of every 1, 5 and Start.',
  'r-y-g-b-p-t_hole': 'Six suits, and played cards vanish face down. Nobody is told whether a play worked, or how many mistakes there are.',
  'r-y-g-b-p_sudoku': 'Each suit starts at a different number and wraps round from 5 back to 1. There are two copies of every card.',
  'tomato-mahogany-emerald-olive-berry-navy': 'Six suits but only three color clues. Red, green and blue clues each touch two suits.',
  'tomato-mahogany-carrot-berry-navy-sky': 'Six suits but only two color clues. Red and blue clues each touch three suits.',
  'berry-navy-sky-iceea-aquaea-oceanea': 'Six suits and a single color clue, blue, that touches every card.',
  'peach-cardinal-lime-cyan-indigo': 'Every suit is made of two colors, and a clue of either color touches it.',
  'peach-gold-magenta-lime-jade-cyan': 'Six suits, each made of two of the colors red, yellow, green and blue. A clue of either color touches it.',
  'peach-tangerine-magenta-violet-lime-jungle': 'Six suits in three pairs. Both suits of a pair are made of the same two colors, so color clues can’t tell them apart.',
};

export function lineOf(recipe: string): string {
  const own = OWN[recipe];
  if (own) return own;
  const { suits, ranks } = parseRecipe(recipe);
  const [special] = ranks;
  if (special) {
    if (special.code === 'or') return `All ${special.rank}s work backwards: choosing Play discards one, and choosing Discard plays it.`;
    const gone = `You can’t say “${special.rank}” in a clue.`;
    if (special.code === 'de') return `Each ${special.rank} is touched by the wrong number clue, a set one for its suit. ${gone}`;
    const { allClueRanks, noClueRanks } = getSuitsById().get(special.code)!;
    return `${TOUCH[special.code]!(`the ${special.rank}s`)}.${allClueRanks || noClueRanks ? ` ${gone}` : ''}`;
  }
  const extra = suits.at(-1)!;
  const line = TOUCH[extra.id]!;
  return extra.flags.includes('dark') ? `${line('the sixth suit')}. It has only one copy of each card.` : `${line('the fifth suit')}.`;
}

export interface VariantRow {
  recipe: string;
  /** hanabi-live's name for it. */
  name: string;
  group: string;
  line: string;
  treatments: Treatment[];
}

export const VARIANTS: VariantRow[] = groups.flatMap(({ label, recipes }) =>
  recipes.map((recipe) => ({ recipe, name: getRecipeName(recipe), group: label ?? 'Standard', line: lineOf(recipe), treatments: treatmentsOf(recipe) })),
);
