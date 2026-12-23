import './zod-setup';
import { connect } from './connection';
import { useFirstView } from './scene/first-view';
import { makeNightWater } from './scene/night-water/night-water';
import { startScene } from './scene/scene';
import { startStage } from './stage';
import { showStartScreen } from './start-screen';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
showStartScreen(connect(), document.querySelector<HTMLElement>('#start')!);

const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!);
if (stage) {
  // The page's only scene. The start screen, the lobby and the game are all shown over it.
  const view = startScene(stage, makeNightWater);
  canvas.setAttribute('aria-label', view.setting.description);
  useFirstView(view, 4.2);
}
