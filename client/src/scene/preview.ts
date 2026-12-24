// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import {
  addCatalogVariants, addVariant, catalogVariantSchema, getDefaultMetadata, getInitialGameState, getNextPlayableRanksAfter, getNumCopiesOfCard,
  getStackDirectionAfterPlay, getVariantByRecipe, type KnownCardIdentity, type NumPlayers, type Variant, variantRulesSchema,
} from '@hanabi-live/game';
import type { Game } from '../connection';
import recorded from '../connection.game.json';
import { avatarSchema } from '../messages';
import { makePinchZoom } from '../pinch-zoom';
import { startStage } from '../stage';
import { makeSeats } from './animals/seats';
import { makeBomb, STRIKES } from './bomb/bomb';
import { makeCards } from './cards';
import { makeFireworks } from './fireworks';
import { makeHands } from './hands';
import type { Layout } from './layout';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { makeRiver } from './river/river';
import { startScene } from './scene';
import { seededRandom } from './shared';
import { makeTablePieces } from './table-pieces';
import { makeTableView } from './table-view';

const FIVE = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'];
/** Played instead of Rainbow with ?reversed, ?updown or ?sudoku, for the signs by their stacks, or ?hole. A published page can only have #. */
const UNUSUAL: Record<string, object> = {
  reversed: { id: 42, recipe: 'r-y-g-b-p.rev', suits: [...FIVE.slice(0, 4), 'Purple Reversed'] },
  updown: { id: 53, recipe: 'r-y-g-b-p-t_updown', suits: [...FIVE, 'Teal'], upOrDown: true },
  sudoku: { id: 55, recipe: 'r-y-g-b-p_sudoku', suits: FIVE, sudoku: true },
  hole: { id: 54, recipe: 'r-y-g-b-p-t_hole', suits: [...FIVE, 'Teal'], throwItInAHole: true },
};
function sampleVariant(): Variant {
  const name = /reversed|updown|sudoku|hole/.exec(location.search + location.hash)?.[0];
  if (!name) return addVariant(variantRulesSchema.parse(recorded.rules));
  const rules = catalogVariantSchema.parse({ name, ...UNUSUAL[name] });
  addCatalogVariants([rules]);
  return getVariantByRecipe(rules.recipe);
}

/** A game with no more to it than what is drawn here needs. */
function sampleGame(variant: Variant, players: number, deck: KnownCardIdentity[]): Game {
  const size = players < 4 ? 5 : 4;
  const hands = Array.from({ length: players }, (_, player) => Array.from({ length: size }, (_, i) => player * size + i));
  // Yours are missing, as from the server.
  const shown = Object.fromEntries(hands.slice(1).flat().map((order) => [order, deck[order]]));
  const metadata = getDefaultMetadata(players as NumPlayers, variant.recipe);
  const state = { ...getInitialGameState(metadata), hands, cardsRemainingInTheDeck: deck.length - players * size };
  return { number: 1, seat: 0, players: ['You', 'Ana', 'Ben', 'Cleo', 'Dan'].slice(0, players), variant, metadata, state, shown } as unknown as Game;
}

/** What you may see of a game. "Throw It in a Hole" hides what became of the cards that were played. */
const seen = (game: Game): Game =>
  game.variant.throwItInAHole ? { ...game, state: { ...game.state, playStacks: game.state.playStacks.map(() => []) as never } } : game;

/** The game after the next player plays a card that fits or doesn't, or discards their oldest, and draws. */
function takeTurn(game: Game, player: number, deck: KnownCardIdentity[], kind: 'play' | 'fail' | 'discard'): { game: Game; order: number } | undefined {
  const { hands, playStacks, hole, playStackDirections, playStackStarts, cardsRemainingInTheDeck: left } = game.state;
  const { variant } = game;
  const fits = (order: number): boolean => {
    const { suitIndex, rank } = deck[order]!;
    const top = playStacks[suitIndex]!.at(-1);
    return getNextPlayableRanksAfter(suitIndex, top === undefined ? top : deck[top]!.rank, playStackDirections[suitIndex]!, playStackStarts, variant).includes(rank);
  };
  const order = hands[player]!.find((each) => kind === 'discard' || fits(each) === (kind === 'play'));
  if (order === undefined) return undefined;
  const drawn = left ? [deck.length - left] : [];
  const { suitIndex, rank } = deck[order]!;
  const start = playStackStarts[suitIndex] ?? rank;
  const after = getStackDirectionAfterPlay(playStackDirections[suitIndex]!, rank, start, variant);
  /** The same for each suit, but new for the one that was played. */
  const change = <T>(old: readonly T[], value: (now: T) => T): T[] => old.map((now, i) => (kind === 'play' && i === suitIndex ? value(now) : now));
  const thrown = variant.throwItInAHole && kind !== 'discard';
  const state = {
    ...game.state,
    hole: thrown ? [...hole, order] : hole,
    hands: hands.map((hand, i) => (i === player ? [...hand.filter((each) => each !== order), ...drawn] : hand)),
    playStacks: change<readonly number[]>(playStacks, (stack) => [...stack, order]),
    playStackDirections: change(playStackDirections, () => after),
    playStackStarts: change(playStackStarts, () => start),
    cardsRemainingInTheDeck: left - drawn.length,
  } as unknown as Game['state'];
  const shown = { ...game.shown, ...(!(thrown && !player) && { [order]: deck[order] }), ...(player && Object.fromEntries(drawn.map((each) => [each, deck[each]]))) };
  return { game: { ...game, state, shown }, order };
}

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
/** What is asked for in the page's address, after ? or #. */
const asked = location.search + location.hash;
// ?webgl checks the fallback renderer.
const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!, { forceWebGL: asked.includes('webgl') });
if (stage) {
  // ?river shows the river instead of the lake.
  const view = startScene(stage, asked.includes('river') ? makeRiver : makeNightWater);
  // ?high, ?medium or ?low fixes the quality.
  const level = /high|medium|low/.exec(asked)?.[0] as Level | undefined;
  if (level) view.setQuality(LEVELS[level]);
  canvas.setAttribute('aria-label', view.setting.description);
  // ?2, ?3 or ?5 is the number of players, such as in ?5&low.
  const players = Number(/[2-5]/.exec(asked)?.[0] ?? 4);
  const table = makeTableView(view);
  table.show(players);
  // In an order that is always the same.
  const random = seededRandom(4);
  const variant = sampleVariant();
  const deck = variant.suits.flatMap((suit, suitIndex) => variant.ranks.flatMap((rank) =>
    Array.from({ length: getNumCopiesOfCard(suit, rank, variant) }, () => ({ card: { suitIndex, rank } as KnownCardIdentity, at: random() })),
  )).sort((a, b) => a.at - b.at).map(({ card }) => card);
  let game = sampleGame(variant, players, deck);
  const cards = makeCards(variant);
  const fireworks = makeFireworks(view);
  const seats = makeSeats(view, table);
  seats.show(avatarSchema.options.slice(0, players));
  const bomb = makeBomb(view.setting, { loose: [view.cards], animals: seats.solids });
  view.effects.add(bomb.group);
  const pieces = makeTablePieces(variant, cards);
  view.cards.add(pieces.group);
  const failed = new Set<number>();
  /** Wrong cards that have landed, and the bomb doesn't know of yet. */
  let strikes = 0;
  const hands = makeHands(view, table, (order) => {
    showPieces();
    const { suitIndex } = deck[order]!;
    if (seen(game).state.playStacks[suitIndex]![4] === order) fireworks.launch(variant, suitIndex);
    if (!failed.has(order)) return;
    // "Throw It in a Hole" says nothing about wrong cards until the third ends the game.
    if (!variant.throwItInAHole) strikes++;
    else if (failed.size >= STRIKES) strikes = STRIKES;
    else return;
    failed.delete(order);
  });
  const showPieces = (): void => pieces.show(seen(game), table.layout, hands.leaving);
  let turn = 0;
  function restart(): void {
    turn = strikes = 0;
    failed.clear();
    game = sampleGame(variant, players, deck);
    bomb.show(0);
    hands.show({ game: seen(game), cards });
    showPieces();
  }
  /** The next player who can makes this move, or the game starts again. */
  function next(kind: 'play' | 'fail' | 'discard'): void {
    if (bomb.strikes === STRIKES) return restart();
    for (let i = 0; i < players; i++) {
      const taken = takeTurn(game, turn++ % players, deck, kind);
      if (!taken) continue;
      game = taken.game;
      if (kind === 'fail') failed.add(taken.order);
      hands.show({ game: seen(game), cards });
      return showPieces();
    }
    if (kind === 'play') return next('discard');
    restart();
  }
  restart();
  // A click plays the next card that fits, or discards one if none does. D discards, and B plays a wrong card, or
  // starts again after the third. R comes back to the game, as after a lost connection.
  canvas.addEventListener('click', () => next('play'));
  addEventListener('keydown', ({ key }) => {
    if (key === 'd') next('discard');
    if (key === 'b') next('fail');
    if (key !== 'r') return;
    if (!variant.throwItInAHole) {
      strikes += failed.size; // Those in the air don't land any more.
      failed.clear();
    } else if (failed.size >= STRIKES) strikes = STRIKES;
    game = { ...game, metadata: { ...game.metadata } };
    hands.show({ game: seen(game), cards });
    showPieces();
  });
  let shown: Layout | undefined;
  view.onFrame((frame) => {
    if (table.layout !== shown) {
      bomb.place(table.layout.bomb);
      showPieces();
    }
    shown = table.layout;
    if (strikes && !hands.moving) {
      strikes--;
      bomb.strike();
    }
    bomb.update(frame);
    view.camera.position.add(bomb.shake);
  });
  const find = (id: string) => document.querySelector<HTMLElement>(id)!;
  makePinchZoom(view, table, canvas, find('#whole-table'), find('#pinch-hint')).showHint();
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, table, hands, seats, bomb, fireworks, next });
}
