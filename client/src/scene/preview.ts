// The scene by itself, for working on it: `npm run dev`, then /scene.html. The build leaves this page out.
import { startStage } from '../stage';
import { makeNightWater } from './night-water/night-water';
import { startScene } from './scene';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
// ?webgl checks the fallback renderer.
const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!, { forceWebGL: location.search.includes('webgl') });
if (stage) {
  const view = startScene(stage, makeNightWater);
  canvas.setAttribute('aria-label', view.setting.description);
  // The look test's views for four players. C20 brings the real camera.
  view.onFrame(({ viewport: { width, height } }) => {
    const { camera } = view;
    const [y, z, aim, up, across] = width < height * 1.1 ? [8.52, 8.8, 3.1, 0.72, 0.5] : [6.6, 10.46, 2.05, 0.46, 0.735];
    camera.position.set(0, y, z);
    camera.lookAt(0, aim, -4);
    camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
    camera.updateProjectionMatrix();
  });
  // For counting draw calls from the browser's console.
  Object.assign(window, { stage, view });
}
