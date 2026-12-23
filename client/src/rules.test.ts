import {
  addCatalogVariants,
  cardOrderSchema,
  catalogVariantSchema,
  gameReducer,
  getDefaultMetadata,
  getInitialGameState,
} from '@hanabi-live/game';
import { expect, test } from 'vitest';

// Upstream's own tests import its files directly. This checks the package name that the client uses.
test('plays a card with the hanabi-live rules', () => {
  const suits = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'];
  addCatalogVariants([catalogVariantSchema.parse({ id: 0, recipe: 'r-y-g-b-p', name: 'No Variant', suits })]);
  const metadata = getDefaultMetadata(2);
  const redOne = {
    playerIndex: 0,
    order: cardOrderSchema.parse(0),
    identity: { suitIndex: 0, rank: 1 },
  } as const;

  let state = getInitialGameState(metadata);
  state = gameReducer(state, { type: 'draw', ...redOne }, 'seat', metadata);
  state = gameReducer(state, { type: 'play', ...redOne }, 'seat', metadata);

  expect(state.score).toBe(1);
  expect(state.playStacks).toEqual([[0], [], [], [], []]);
});
