// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { addVariant, getDefaultMetadata, getDefaultVariant, type NumPlayers, variantRulesSchema } from '@hanabi-live/game';
import type { Game } from '../connection';
import recorded from '../connection.game.json';
import { startStage } from '../stage';
import { makeBomb, STRIKES } from './bomb/bomb';
import { makeFireworks } from './fireworks';
import { makeHands } from './hands';
import type { Layout } from './layout';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';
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
  const hands = makeHands(view, table);
  hands.show(sampleGame(players));
  // A click launches the next card of the first variant, after a neutral one.
  const fireworks = makeFireworks(view);
  let clicks = 0;
  canvas.addEventListener('click', () => {
    const card = clicks++ % 26;
    if (card) fireworks.launch(getDefaultVariant(), (card - 1) % 5, Math.ceil(card / 5));
    else fireworks.launchNeutral();
  });
  // B plays a wrong card, or starts again after the third. The bomb's step comes after the fireworks'.
  const bomb = makeBomb();
  view.effects.add(bomb.group);
  addEventListener('keydown', ({ key }) => key === 'b' && (bomb.strikes === STRIKES ? bomb.show(0) : bomb.strike()));
  let shown: Layout | undefined;
  view.onFrame((frame) => {
    if (table.layout !== shown) bomb.place(table.layout.bomb);
    shown = table.layout;
    bomb.update(frame);
  });
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, table, hands, bomb, fireworks });
}
