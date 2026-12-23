// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { startStage } from '../stage';
import type { Viewport } from '../viewport';
import { makeBomb, STRIKES } from './bomb/bomb';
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
  // A click plays a wrong card, or starts again after the third.
  const bomb = makeBomb();
  view.effects.add(bomb.group);
  canvas.addEventListener('click', () => (bomb.strikes === STRIKES ? bomb.show(0) : bomb.strike()));
  // The look test's tables and views for four players. C20 brings the real camera.
  let shown: Viewport | undefined;
  view.onFrame(({ viewport }) => {
    if (viewport === shown) return;
    shown = viewport;
    const { camera } = view;
    const narrow = viewport.width < viewport.height * 1.1;
    view.setting.arrange({ table: narrow ? { x: 5.1, z: 2.83 } : { x: 6.1, z: 2.5 }, panels: [] });
    bomb.place(narrow ? { x: 3.33, z: 1.57, size: 0.36 } : { x: 3.55, z: 1.5, size: 0.36 });
    const [y, z, aim, up, across] = narrow ? [8.52, 8.8, 3.1, 0.72, 0.5] : [6.6, 10.46, 2.05, 0.46, 0.735];
    camera.position.set(0, y, z);
    camera.lookAt(0, aim, -4);
    camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
  });
  view.onFrame((frame) => bomb.update(frame));
  // For counting draw calls and trying the bomb's other states from the browser's console.
  Object.assign(window, { stage, view, bomb });
}
