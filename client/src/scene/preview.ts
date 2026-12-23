// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { getDefaultVariant, type KnownCardIdentity } from '@hanabi-live/game';
import { startStage } from '../stage';
import type { Viewport } from '../viewport';
import { makeBomb, STRIKES } from './bomb/bomb';
import { makeCards } from './cards';
import { useFirstView } from './first-view';
import { makeFireworks } from './fireworks';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';
import { makeTablePieces, type Spots } from './table-pieces';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
// ?webgl checks the fallback renderer.
const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!, { forceWebGL: location.search.includes('webgl') });
if (stage) {
  const view = startScene(stage, makeNightWater);
  // ?high, ?medium or ?low fixes the quality.
  const level = /high|medium|low/.exec(location.search)?.[0] as Level | undefined;
  if (level) view.setQuality(LEVELS[level]);
  canvas.setAttribute('aria-label', view.setting.description);
  useFirstView(view);
  // A click plays the next card of the first variant, with its firework, or starts again with a neutral one.
  const variant = getDefaultVariant();
  const deck = Array.from({ length: 25 }, (_, i) => ({ suitIndex: i % 5, rank: Math.floor(i / 5) + 1 }) as KnownCardIdentity);
  const fireworks = makeFireworks(view);
  const pieces = makeTablePieces(variant, makeCards(variant));
  view.cards.add(pieces.group);
  let spots: Spots;
  let played = 0;
  const showPieces = (): void => {
    const playStacks = variant.suits.map((_, suit) => deck.flatMap((card, i) => (i < played && card.suitIndex === suit ? i : [])));
    pieces.show({ state: { playStacks: playStacks as never, cardsRemainingInTheDeck: 50 - played * 2 }, shown: deck }, spots);
  };
  canvas.addEventListener('click', () => {
    played = (played + 1) % 26;
    const card = deck[played - 1];
    if (card) fireworks.launch(variant, card.suitIndex, card.rank);
    else fireworks.launchNeutral();
    showPieces();
  });
  // B plays a wrong card, or starts again after the third. The bomb's step comes after the fireworks'.
  const bomb = makeBomb();
  view.effects.add(bomb.group);
  addEventListener('keydown', ({ key }) => key === 'b' && (bomb.strikes === STRIKES ? bomb.show(0) : bomb.strike()));
  let shown: Viewport | undefined;
  view.onFrame((frame) => {
    const { width, height } = frame.viewport;
    // Where the look test has it, for four players.
    if (frame.viewport !== shown) {
      const narrow = width < height * 1.1;
      bomb.place(narrow ? { x: 3.33, z: 1.57, size: 0.36 } : { x: 3.55, z: 1.5, size: 0.36 });
      spots = narrow ? { card: 1, stacks: 0.22, pile: { x: -3.93, z: 1.05 } } : { card: 1, stacks: -1.21, pile: { x: -4.35, z: 0.98 } };
      showPieces();
    }
    shown = frame.viewport;
    bomb.update(frame);
  });
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, bomb, fireworks });
}
