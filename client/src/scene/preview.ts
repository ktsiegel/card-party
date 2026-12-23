// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { getDefaultVariant } from '@hanabi-live/game';
import { startStage } from '../stage';
import type { Viewport } from '../viewport';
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
  // The look test's tables and views for four players. C20 brings the real camera.
  let shown: Viewport | undefined;
  view.onFrame(({ viewport }) => {
    if (viewport === shown) return;
    shown = viewport;
    const { camera } = view;
    const narrow = viewport.width < viewport.height * 1.1;
    view.setting.arrange({ table: narrow ? { x: 5.1, z: 2.83 } : { x: 6.1, z: 2.5 }, panels: [] });
    const [y, z, aim, up, across] = narrow ? [8.52, 8.8, 3.1, 0.72, 0.5] : [6.6, 10.46, 2.05, 0.46, 0.735];
    camera.position.set(0, y, z);
    camera.lookAt(0, aim, -4);
    camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
  });
  // A click launches the next card of the first variant, after a neutral one.
  const fireworks = makeFireworks(view);
  let clicks = 0;
  canvas.addEventListener('click', () => {
    const card = clicks++ % 26;
    if (card) fireworks.launch(getDefaultVariant(), (card - 1) % 5, Math.ceil(card / 5));
    else fireworks.launchNeutral();
  });
  // For counting draw calls from the browser's console.
  Object.assign(window, { stage, view, fireworks });
}
