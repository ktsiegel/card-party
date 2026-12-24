// The rules of the variant being played, for the panel that explains them.

import type { Variant } from '@hanabi-live/game';
import { describe } from './variants.ts';

/** How every game works. A variant's own rules go above these, and win where the two differ. */
export const BASICS: readonly { title: string; text: string }[] = [
  {
    title: 'The goal',
    text: 'Work as a team to build every suit from 1 up to 5, one card at a time. Each card on a stack is a point.',
  },
  {
    title: 'Your hand',
    text: 'You see everyone’s cards except your own. Each player holds five cards, or four in a game of 4 or 5 players. After you play or discard a card, you draw a new one.',
  },
  { title: 'Your turn', text: 'Do one of three things: give a clue, play a card or discard a card.' },
  {
    title: 'Give a clue',
    text: 'Pick a teammate and say a color or a number. The game points out all the cards in their hand that the clue touches, and there must be at least one. It costs one of the team’s 8 clues, and you can’t give one when none are left.',
  },
  {
    title: 'Play a card',
    text: 'If its suit needs it next, it goes on the stack. If not, the card is lost and the team gets a strike. After three strikes the bomb blows up, and the score is zero.',
  },
  {
    title: 'Discard a card',
    text: 'The card is out of the game, and the team gets a clue back. You can’t discard while the team has all 8 clues. Finishing a suit also gives a clue back.',
  },
  {
    title: 'The deck',
    text: 'Each suit has three 1s, two each of 2, 3 and 4, and only one 5. If every copy of a card is lost, its suit can’t get past it.',
  },
  {
    title: 'The end',
    text: 'After someone draws the last card, everyone gets one more turn, that player too. The game ends sooner if no more points are possible.',
  },
];

/** What needs more words than a variant's line, by a part of its recipe. */
const MORE: readonly [part: RegExp, text: string][] = [
  [/\.dark/, 'Lose one of them, and that suit can’t be finished.'],
  [
    /or$|or\.dark/,
    'Choosing Discard on one of those cards is a strike if its suit doesn’t need it next. In this game, you can choose Discard even while the team has all 8 clues, but that doesn’t add a ninth.',
  ],
  [/\.rev/, 'The purple 1 finishes the suit, so don’t lose it.'],
  [/crit/, 'Lose one, and its suit can’t get past it.'],
  [/cowpig|duck/, 'When you give a clue, you still choose a real color or number.'],
  [/_cb|_nb/, 'A clue must still match at least one card, and it still costs a clue.'],
  [
    /updown/,
    'After a Start card, the next card is a 2 or a 4, and that settles the direction. If a suit’s 1 or 5 is lost, its Start card can still take that place. Color clues touch Start cards, but number clues don’t.',
  ],
  [/hole/, 'Three failed plays still end the game with a score of zero. Finishing a suit doesn’t give a clue back.'],
  [
    /sudoku/,
    'The first card of a suit can be any number that no other suit started with. The suit then counts up from there, with 1 after 5, until it has all five.',
  ],
];

/** The variant's name, and what it changes, in sentences for one paragraph each. */
export function rulesOf(variant: Variant): { name: string; changes: string[] } {
  const { recipe, suits, clueColors, clueRanks, oddsAndEvens } = variant;
  const { name, line } = describe(recipe);
  const colors = clueColors.map((color) => color.name.toLowerCase());
  const numbers = oddsAndEvens ? ['odd', 'even'] : clueRanks.map(String);
  // Where a suit's name doesn't say which colors touch it.
  const mixed = /^(tomato|peach)/.test(recipe)
    ? suits.map((suit) => `${suit.name.toLowerCase()} (${list(suit.clueColors.map((color) => color.name.toLowerCase()))})`)
    : [];
  return {
    name,
    changes: [
      line,
      ...MORE.flatMap(([part, text]) => (part.test(recipe) ? text : [])),
      ...(mixed.length > 0 ? [`The suits, and the clues that touch them: ${list(mixed)}.`] : []),
      `Clues you can give: ${list(colors)}, or ${list(numbers)}.`,
    ],
  };
}

const list = (words: string[]) => words.join(', ').replace(/, ([^,]*)$/, ' and $1');
