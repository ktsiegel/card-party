// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { addVariant, getDefaultMetadata, type KnownCardIdentity, type NumPlayers, variantRulesSchema } from '@hanabi-live/game';
import type { Game } from '../connection';
import recorded from '../connection.game.json';
import { makePinchZoom } from '../pinch-zoom';
import { type Effect, EFFECTS, FIREWORK_BURST, makeSounds } from '../sound';
import { startStage } from '../stage';
import { makeBomb, STRIKES } from './bomb/bomb';
import { makeCards } from './cards';
import { makeFireworks, RISE } from './fireworks';
import { makeHands, WAIT } from './hands';
import type { Layout } from './layout';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { makeRiver } from './river/river';
import { startScene } from './scene';
import { seededRandom } from './shared';
import { makeTablePieces } from './table-pieces';
import { makeTableView } from './table-view';

/** A rainbow game with no more to it than what is drawn here needs. */
function sampleGame(players: number, deck: KnownCardIdentity[]): Game {
  const variant = addVariant(variantRulesSchema.parse(recorded.rules));
  const size = players < 4 ? 5 : 4;
  const hands = Array.from({ length: players }, (_, player) => Array.from({ length: size }, (_, i) => player * size + i));
  // Yours are missing, as from the server.
  const shown = Object.fromEntries(hands.slice(1).flat().map((order) => [order, deck[order]]));
  const metadata = getDefaultMetadata(players as NumPlayers, variant.recipe);
  const state = { hands, playStacks: [[], [], [], [], []], hole: [], deck: [], cardsRemainingInTheDeck: 50 - players * size };
  return { number: 1, seat: 0, players: ['You', 'Ana', 'Ben', 'Cleo', 'Dan'].slice(0, players), variant, metadata, state, shown } as unknown as Game;
}

/** The game after the next player plays a card that fits or doesn't, or discards their oldest, and draws. */
function takeTurn(game: Game, player: number, deck: KnownCardIdentity[], kind: 'play' | 'fail' | 'discard'): { game: Game; order: number } | undefined {
  const { hands, playStacks, cardsRemainingInTheDeck: left } = game.state;
  const fits = (order: number): boolean => deck[order]!.rank === playStacks[deck[order]!.suitIndex]!.length + 1;
  const order = hands[player]!.find((each) => kind === 'discard' || fits(each) === (kind === 'play'));
  if (order === undefined) return undefined;
  const drawn = left ? [50 - left] : [];
  const state = {
    ...game.state,
    hands: hands.map((hand, i) => (i === player ? [...hand.filter((each) => each !== order), ...drawn] : hand)),
    playStacks: playStacks.map((stack, i) => (kind === 'play' && i === deck[order]!.suitIndex ? [...stack, order] : stack)),
    cardsRemainingInTheDeck: left - drawn.length,
  } as unknown as Game['state'];
  const shown = { ...game.shown, [order]: deck[order], ...(player && Object.fromEntries(drawn.map((each) => [each, deck[each]]))) };
  return { game: { ...game, state, shown }, order };
}

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
/** What is asked for in the page's address, after ? or #. */
const asked = location.search + location.hash;
// ?webgl checks the fallback renderer.
const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!, { forceWebGL: asked.includes('webgl') });
if (stage) {
  // ?river shows the river instead of the lake.
  const river = asked.includes('river');
  const view = startScene(stage, river ? makeRiver : makeNightWater);
  // ?high, ?medium or ?low fixes the quality.
  const level = /high|medium|low/.exec(asked)?.[0] as Level | undefined;
  if (level) view.setQuality(LEVELS[level]);
  canvas.setAttribute('aria-label', view.setting.description);
  // ?2, ?3 or ?5 is the number of players, such as in ?5&low.
  const players = Number(/[2-5]/.exec(asked)?.[0] ?? 4);
  const table = makeTableView(view);
  table.show(players);
  // Three ones, two each of the next, and a single five, in an order that is always the same.
  const random = seededRandom(4);
  const deck = Array.from({ length: 50 }, (_, i) => ({ suitIndex: i % 5, rank: [1, 1, 1, 2, 2, 3, 3, 4, 4, 5][Math.floor(i / 5)], at: random() }))
    .sort((a, b) => a.at - b.at) as unknown as KnownCardIdentity[];
  let game = sampleGame(players, deck);
  const { variant } = game;
  const cards = makeCards(variant);
  const sounds = makeSounds(document.querySelector<HTMLButtonElement>('#sound')!);
  sounds.loop(river ? 'river' : 'lake', true);
  const fireworks = makeFireworks(view);
  // Animals for the wreckage to go round come with C43.
  const bomb = makeBomb(view.setting, { loose: [view.cards], animals: () => [] });
  view.effects.add(bomb.group);
  const pieces = makeTablePieces(variant, cards);
  view.cards.add(pieces.group);
  const failed = new Set<number>();
  /** Wrong cards that have landed, and the bomb doesn't know of yet. */
  let strikes = 0;
  const hands = makeHands(view, table, (order) => {
    showPieces();
    const { suitIndex } = deck[order]!;
    const stack = game.state.playStacks[suitIndex]!;
    sounds.play(stack.some((each) => each === order) ? 'card-play' : 'card-discard');
    if (stack[4] === order) {
      fireworks.launch(variant, suitIndex);
      sounds.play('firework', RISE - FIREWORK_BURST);
    }
    if (failed.delete(order)) strikes++;
  });
  const showPieces = (): void => pieces.show(game, table.layout, hands.leaving);
  let turn = 0;
  function restart(): void {
    turn = strikes = 0;
    failed.clear();
    game = sampleGame(players, deck);
    bomb.show(0);
    hands.show({ game, cards });
    showPieces();
  }
  /** The next player who can makes this move, or the game starts again. */
  function next(kind: 'play' | 'fail' | 'discard'): void {
    if (bomb.strikes === STRIKES) return restart();
    for (let i = 0; i < players; i++) {
      const taken = takeTurn(game, turn++ % players, deck, kind);
      if (!taken) continue;
      const left = game.state.cardsRemainingInTheDeck;
      game = taken.game;
      if (kind === 'fail') failed.add(taken.order);
      if (taken.game.state.cardsRemainingInTheDeck < left) sounds.play('card-draw', WAIT / 1000);
      hands.show({ game, cards });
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
    // 1 to 8 are the sounds that nothing here makes yet: the clue's and the animals'.
    const quiet = (['clue', ...EFFECTS.slice(-7)] as Effect[])[Number(key) - 1];
    if (quiet) sounds.play(quiet);
    if (key !== 'r') return;
    strikes += failed.size; // Those in the air don't land any more.
    failed.clear();
    game = { ...game, metadata: { ...game.metadata } };
    hands.show({ game, cards });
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
      sounds.play('fuse-shorter');
    }
    const whole = !bomb.exploded;
    bomb.update(frame);
    if (whole && bomb.exploded) sounds.play('explosion');
    sounds.loop('fuse', !bomb.exploded);
    view.camera.position.add(bomb.shake);
  });
  const find = (id: string) => document.querySelector<HTMLElement>(id)!;
  makePinchZoom(view, table, canvas, find('#whole-table'), find('#pinch-hint')).showHint();
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, table, hands, bomb, fireworks, next });
}
