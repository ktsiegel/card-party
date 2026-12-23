// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { getDefaultVariant } from '@hanabi-live/game';
import { startStage } from '../stage';
import type { Viewport } from '../viewport';
import { makeBomb, STRIKES } from './bomb/bomb';
import { useFirstView } from './first-view';
import { makeFireworks } from './fireworks';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';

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
  let shown: Viewport | undefined;
  view.onFrame((frame) => {
    const { width, height } = frame.viewport;
    // Where the look test has it, for four players.
    if (frame.viewport !== shown) bomb.place(width < height * 1.1 ? { x: 3.33, z: 1.57, size: 0.36 } : { x: 3.55, z: 1.5, size: 0.36 });
    shown = frame.viewport;
    bomb.update(frame);
  });
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, bomb, fireworks });
}
