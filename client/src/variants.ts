// The variants that the host can pick: hanabi-live's list, and one more. The server has the same ones.

import { getRecipeName } from '@hanabi-live/game';
import curated from '../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';

/** What each one changes, by recipe. */
const LINES: Record<string, string> = {
  'r-y-g-b-p': 'The standard game: five suits, each built from 1 up to 5.',
  'r-y-g-b-p-bk': 'A sixth suit, black, with only one copy of every card. Lose one and that suit can’t be finished.',
  'r-y-g-b-p-ra': 'The sixth suit is rainbow, and every color clue touches it.',
  'r-y-g-b-ra': 'The fifth suit is rainbow, and every color clue touches it.',
  'r-y-g-b-pi': 'The fifth suit is pink, and every number clue touches it.',
  'r-y-g-b-wh': 'The fifth suit is white, and no color clue touches it.',
  'r-y-g-b-br': 'The fifth suit is brown, and no number clue touches it.',
  'r-y-g-b-om': 'The fifth suit is omni, and every clue touches it, color or number.',
  'r-y-g-b-nu': 'The fifth suit is null, and no clue ever touches it.',
  'r-y-g-b-brra': 'The fifth suit is muddy rainbow, and every color clue touches it, but no number clue does.',
  'r-y-g-b-whpi': 'The fifth suit is light pink, and every number clue touches it, but no color clue does.',
  'r-y-g-b-pr': 'The fifth suit is prism. One color clue touches each of its cards, set by the number: 1 red, 2 yellow, 3 green, 4 blue, 5 red.',
  'r-y-g-b-or': 'The fifth suit is orange, and it works backwards: choosing Play discards an orange card, and choosing Discard plays it.',
  'r-y-g-b-p-ra.dark': 'The sixth suit is dark rainbow, and every color clue touches it. It has only one copy of each card.',
  'r-y-g-b-p-pi.dark': 'The sixth suit is dark pink, and every number clue touches it. It has only one copy of each card.',
  'r-y-g-b-p-wh.dark': 'The sixth suit is gray, and no color clue touches it. It has only one copy of each card.',
  'r-y-g-b-p-br.dark': 'The sixth suit is dark brown, and no number clue touches it. It has only one copy of each card.',
  'r-y-g-b-p-om.dark': 'The sixth suit is dark omni, and every clue touches it, color or number. It has only one copy of each card.',
  'r-y-g-b-p-nu.dark': 'The sixth suit is dark null, and no clue ever touches it. It has only one copy of each card.',
  'r-y-g-b-p-brra.dark': 'The sixth suit is cocoa rainbow, and every color clue touches it, but no number clue does. It has only one copy of each card.',
  'r-y-g-b-p-whpi.dark': 'The sixth suit is gray pink, and every number clue touches it, but no color clue does. It has only one copy of each card.',
  'r-y-g-b-p-pr.dark': 'The sixth suit is dark prism. One color clue touches each of its cards, set by the number: 1 red, 2 yellow, 3 green, 4 blue, 5 purple. It has only one copy of each card.',
  'r-y-g-b-p-or.dark': 'The sixth suit is dark orange, and it works backwards: choosing Play discards an orange card, and choosing Discard plays it. It has only one copy of each card.',
  'r-y-g-b-p_1ra': 'Every color clue touches the 1s.',
  'r-y-g-b-p_1pi': 'Every number clue touches the 1s. You can’t say “1” in a clue.',
  'r-y-g-b-p_1wh': 'No color clue touches the 1s.',
  'r-y-g-b-p_1br': 'No number clue touches the 1s. You can’t say “1” in a clue.',
  'r-y-g-b-p_1om': 'Every clue touches the 1s, color or number. You can’t say “1” in a clue.',
  'r-y-g-b-p_1nu': 'No clue ever touches the 1s. You can’t say “1” in a clue.',
  'r-y-g-b-p_1brra': 'Every color clue touches the 1s, but no number clue does. You can’t say “1” in a clue.',
  'r-y-g-b-p_1whpi': 'Every number clue touches the 1s, but no color clue does. You can’t say “1” in a clue.',
  'r-y-g-b-p_1de': 'The 1s answer to the wrong number: say “2” for red or purple, “3” for yellow, “4” for green and “5” for blue. You can’t say “1” in a clue.',
  'r-y-g-b-p_1or': 'All 1s work backwards: choosing Play discards one, and choosing Discard plays it.',
  'r-y-g-b-p_5ra': 'Every color clue touches the 5s.',
  'r-y-g-b-p_5pi': 'Every number clue touches the 5s. You can’t say “5” in a clue.',
  'r-y-g-b-p_5wh': 'No color clue touches the 5s.',
  'r-y-g-b-p_5br': 'No number clue touches the 5s. You can’t say “5” in a clue.',
  'r-y-g-b-p_5om': 'Every clue touches the 5s, color or number. You can’t say “5” in a clue.',
  'r-y-g-b-p_5nu': 'No clue ever touches the 5s. You can’t say “5” in a clue.',
  'r-y-g-b-p_5brra': 'Every color clue touches the 5s, but no number clue does. You can’t say “5” in a clue.',
  'r-y-g-b-p_5whpi': 'Every number clue touches the 5s, but no color clue does. You can’t say “5” in a clue.',
  'r-y-g-b-p_5de': 'The 5s answer to the wrong number: say “1” for red or purple, “2” for yellow, “3” for green and “4” for blue. You can’t say “5” in a clue.',
  'r-y-g-b-p_5or': 'All 5s work backwards: choosing Play discards one, and choosing Discard plays it.',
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

/** In hanabi-live, "Rainbow" is the one with five suits. */
const NAMES: Record<string, string> = { 'r-y-g-b-p-ra': 'Rainbow', 'r-y-g-b-ra': 'Rainbow (5 Suits)' };

export const VARIANT_GROUPS = curated.map(({ label = 'Standard', recipes }) => ({
  label,
  variants: recipes.flatMap((recipe) => (recipe === 'r-y-g-b-ra' ? ['r-y-g-b-p-ra', recipe] : recipe)).map(describe),
}));

export function describe(recipe: string): { recipe: string; name: string; line: string } {
  return { recipe, name: NAMES[recipe] ?? getRecipeName(recipe), line: LINES[recipe] ?? '' };
}
