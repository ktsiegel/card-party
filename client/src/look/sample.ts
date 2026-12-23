import type { Card } from './cards';
import { type Action, DECK, type Game, replay, takeTurn, TURNS } from './clues';
import { seededRandom } from './shared';
import { SUIT_NAMES } from './suits';

export interface Sample {
  deck: Card[];
  start: Game;
}

/** Shuffles that leave a card on every stack, and on none more than a 4. */
const SHUFFLES: Record<number, number> = { 2: 49, 3: 6, 5: 469 };

/** A game in progress to look at. Four players replay a written one, and other numbers play 28 turns by simple rules. */
export function sampleGame(players: number, shuffle = SHUFFLES[players]): Sample {
  if (shuffle === undefined) return { deck: DECK, start: replay(DECK, TURNS) };
  const random = seededRandom(shuffle);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const deck = DECK.map((card) => ({ card, at: random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ card }) => card);
  let game = replay(deck, [], players, players < 4 ? 5 : 4);
  while (game.turn < Math.ceil(28 / players) * players) {
    const { hands, playStacks, clueTokens, turn } = game;
    const hand = hands[turn % players]!;
    const height = (order: number): number => playStacks[SUIT_NAMES.indexOf(deck[order]![0])]!.length;
    const next = hand.find((order) => deck[order]![1] === height(order) + 1);
    let action: Action;
    if (next !== undefined && random() < 0.6) {
      action = { type: 'play', order: next };
    } else if (clueTokens === 8 || (clueTokens > 2 && random() < 0.6)) {
      const target = (turn + 1 + Math.floor(random() * (players - 1))) % players;
      const [suit, rank] = deck[pick(hands[target]!)]!;
      action = random() < 0.5 ? { type: 'color', target, value: SUIT_NAMES.indexOf(suit) } : { type: 'rank', target, value: rank };
    } else {
      // A card already played, if there is one.
      action = { type: 'discard', order: hand.find((order) => deck[order]![1] <= height(order)) ?? hand[0]! };
    }
    game = takeTurn(game, deck, action)!;
  }
  return { deck, start: game };
}
