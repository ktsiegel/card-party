// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { addVariant, getDefaultMetadata, type KnownCardIdentity, type NumPlayers, variantRulesSchema } from '@hanabi-live/game';
import type { Game } from '../connection';
import recorded from '../connection.game.json';
import { makePinchZoom } from '../pinch-zoom';
import { startStage } from '../stage';
import { makeBomb, STRIKES } from './bomb/bomb';
import { makeCards } from './cards';
import { makeFireworks } from './fireworks';
import { makeHands } from './hands';
import type { Layout } from './layout';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';
import { makeTablePieces } from './table-pieces';
import { makeTableView } from './table-view';

/** The first cards of a rainbow game, with no more to it than what is drawn here needs. */
function sampleGame(players: number): Game {
  const variant = addVariant(variantRulesSchema.parse(recorded.rules));
  const size = players < 4 ? 5 : 4;
  const hands = Array.from({ length: players }, (_, player) => Array.from({ length: size }, (_, i) => player * size + i));
  // Yours are missing, as from the server.
  const shown = Object.fromEntries(hands.slice(1).flat().map((order) => [order, { suitIndex: (order * 3) % 5, rank: ((order * 7 + (order >> 2)) % 5) + 1 }]));
  const metadata = getDefaultMetadata(players as NumPlayers, variant.recipe);
  return { number: 1, seat: 0, players: ['You', 'Ana', 'Ben', 'Cleo', 'Dan'].slice(0, players), variant, metadata, state: { hands }, shown } as unknown as Game;
}

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
// ?webgl checks the fallback renderer.
const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!, { forceWebGL: location.search.includes('webgl') });
if (stage) {
  const view = startScene(stage, makeNightWater);
  // ?high, ?medium or ?low fixes the quality.
  const level = /high|medium|low/.exec(location.search)?.[0] as Level | undefined;
  if (level) view.setQuality(LEVELS[level]);
  canvas.setAttribute('aria-label', view.setting.description);
  // ?2, ?3 or ?5 is the number of players, such as in ?5&low.
  const players = Number(/[2-5]/.exec(location.search)?.[0] ?? 4);
  const table = makeTableView(view);
  table.show(players);
  const game = sampleGame(players);
  const { variant } = game;
  const hands = makeHands(view, table);
  const cards = makeCards(variant);
  hands.show({ game, cards });
  // A click plays the next card of the variant, with its firework, or starts again with a neutral one.
  const deck = Array.from({ length: 25 }, (_, i) => ({ suitIndex: i % 5, rank: Math.floor(i / 5) + 1 }) as KnownCardIdentity);
  const fireworks = makeFireworks(view);
  const pieces = makeTablePieces(variant, cards);
  view.cards.add(pieces.group);
  let played = 0;
  const showPieces = (): void => {
    const playStacks = variant.suits.map((_, suit) => deck.flatMap((card, i) => (i < played && card.suitIndex === suit ? i : [])));
    pieces.show({ state: { playStacks: playStacks as never, cardsRemainingInTheDeck: 50 - played * 2 }, shown: deck }, table.layout);
  };
  canvas.addEventListener('click', () => {
    played = (played + 1) % 26;
    const card = deck[played - 1];
    if (card) fireworks.launch(variant, card.suitIndex, card.rank);
    else fireworks.launchNeutral();
    showPieces();
  });
  // B plays a wrong card, or starts again after the third. The bomb's step comes after the fireworks'.
  // Animals for the wreckage to go round come with C43.
  const bomb = makeBomb(view.setting, { loose: [view.cards], animals: () => [] });
  view.effects.add(bomb.group);
  addEventListener('keydown', ({ key }) => key === 'b' && (bomb.strikes === STRIKES ? bomb.show(0) : bomb.strike()));
  let shown: Layout | undefined;
  view.onFrame((frame) => {
    if (table.layout !== shown) {
      bomb.place(table.layout.bomb);
      showPieces();
    }
    shown = table.layout;
    bomb.update(frame);
    view.camera.position.add(bomb.shake);
  });
  const find = (id: string) => document.querySelector<HTMLElement>(id)!;
  makePinchZoom(view, table, canvas, find('#whole-table'), find('#pinch-hint')).showHint();
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, table, hands, bomb, fireworks });
}
