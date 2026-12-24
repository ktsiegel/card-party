import './zod-setup';
import { connect } from './connection';
import { makeNightWater } from './scene/night-water/night-water';
import { startScene } from './scene/scene';
import { makeTableView } from './scene/table-view';
import { makeSounds } from './sound';
import { startStage } from './stage';
import { showStartScreen } from './start-screen';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
showStartScreen(connect(), document.querySelector<HTMLElement>('#start')!);

const sounds = makeSounds(document.querySelector<HTMLButtonElement>('#sound')!);

const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!);
if (stage) {
  // The page's only scene. The start screen, the lobby and the game are all shown over it.
  const view = startScene(stage, makeNightWater);
  canvas.setAttribute('aria-label', view.setting.description);
  sounds.loop('lake', true);
  makeTableView(view).show(4, { sky: 4.2 });
}
