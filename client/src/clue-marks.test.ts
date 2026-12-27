import { addVariant, gameEventSchema, type GameMetadata, gameReducer, getDefaultMetadata, getInitialGameState, toGameAction, variantRulesSchema } from '@hanabi-live/game';
import { expect, test } from 'vitest';
import * as z from 'zod';
import { knownOf } from './clue-marks';
// A game from the Rust engine (server/examples/agreement_games.rs, seed 2), as seat 2 was sent it, until that player draws
// the last card.
import recorded from './last-card.game.json';

test('tells what the clues allow', () => {
  // Green or blue, and not a 3.
  expect(knownOf({ possibleCardsFromClues: [[3, 5], [2, 1], [2, 2], [3, 1]] })).toEqual({ suits: [2, 3], ranks: [1, 2, 5] });
});

test('doesn’t tell what the last card of the deck is, though every other card is known', () => {
  const variant = addVariant(variantRulesSchema.parse(recorded.rules));
  const metadata = { ...getDefaultMetadata(4, variant.recipe), ourPlayerIndex: recorded.seat } as GameMetadata;
  const events = z.array(gameEventSchema).parse(recorded.events);
  const state = events.reduce((before, event) => gameReducer(before, toGameAction(event), 'seat', metadata), getInitialGameState(metadata));
  const last = state.deck.at(-1)!;
  expect([state.cardsRemainingInTheDeck, last.location, last.numPositiveClues]).toEqual([0, recorded.seat, 0]);
  // The rules did work it out.
  expect(last.possibleCards).toEqual([[1, 3]]);
  expect(knownOf(last)).toEqual({ suits: [0, 1, 2, 3, 4], ranks: [1, 2, 3, 4, 5] });
});

test('only a clue to its holder changes what the marks on a card tell, in every hand', () => {
  const variant = addVariant(variantRulesSchema.parse(recorded.rules));
  const metadata = { ...getDefaultMetadata(4, variant.recipe), ourPlayerIndex: recorded.seat } as GameMetadata;
  let state = getInitialGameState(metadata);
  /** How often the rules worked something out from the other cards. */
  let counted = 0;
  for (const event of z.array(gameEventSchema).parse(recorded.events)) {
    const before = state;
    state = gameReducer(before, toGameAction(event), 'seat', metadata);
    before.hands.forEach((hand, player) => {
      if (event.type === 'clue' && event.receiverIndex === player) return;
      for (const order of hand) {
        const [old, now] = [before.deck[order]!, state.deck[order]!];
        expect(knownOf(now)).toEqual(knownOf(old));
        if (now.possibleCards.length < old.possibleCards.length) counted++;
      }
    });
  }
  expect(counted).toBeGreaterThan(0);
});
