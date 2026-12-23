// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { getDefaultVariant, type KnownCardIdentity } from '@hanabi-live/game';
import { startStage } from '../stage';
import { makeBomb, STRIKES } from './bomb/bomb';
import { CARD, makeCards } from './cards';
import { makeFireworks } from './fireworks';
import type { Layout } from './layout';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';
import { TABLE_TOP } from './setting';
import { makeTableView } from './table-view';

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
  const table = makeTableView(view);
  table.show(Number(/[2-5]/.exec(location.search)?.[0] ?? 4));
  // A click launches the next card of the first variant, after a neutral one.
  const fireworks = makeFireworks(view);
  let clicks = 0;
  canvas.addEventListener('click', () => {
    const card = clicks++ % 26;
    if (card) fireworks.launch(getDefaultVariant(), (card - 1) % 5, Math.ceil(card / 5));
    else fireworks.launchNeutral();
  });
  // B plays a wrong card, or starts again after the third. The bomb's step comes after the fireworks'.
  // Animals for the wreckage to go round come with C43.
  const bomb = makeBomb(view.setting, { loose: [view.cards], animals: () => [] });
  view.effects.add(bomb.group);
  addEventListener('keydown', ({ key }) => key === 'b' && (bomb.strikes === STRIKES ? bomb.show(0) : bomb.strike()));
  // Rough hands of cards for the blast to throw about, until C22 lays the real ones.
  const cards = makeCards(getDefaultVariant());
  function layCards({ hands, card: size }: Layout): void {
    view.cards.clear();
    hands.forEach(({ x, z, turn }, hand) => {
      for (let i = 0; i < 4; i++) {
        const card = cards.make(hand ? { suitIndex: i, rank: 1 + (hand % 5) } as KnownCardIdentity : undefined);
        const along = (i - 1.5) * CARD.width * 1.1 * size;
        card.scale.setScalar(size);
        card.position.set(x + Math.cos(turn) * along, TABLE_TOP + (CARD.height * size) / 2, z - Math.sin(turn) * along);
        card.rotation.y = turn;
        view.cards.add(card);
      }
    });
  }
  let shown: Layout | undefined;
  view.onFrame((frame) => {
    if (table.layout !== shown) {
      layCards(table.layout);
      bomb.place(table.layout.bomb);
    }
    shown = table.layout;
    bomb.update(frame);
    view.camera.position.add(bomb.shake);
  });
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, table, bomb, fireworks });
}
