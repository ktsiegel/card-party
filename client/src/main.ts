import './zod-setup';
import { connect, type View } from './connection';
import { showGame } from './game-screen';
import { showLobby } from './lobby';
import { stopPullToRefresh } from './pull-to-refresh';
import { makeNightWater } from './scene/night-water/night-water';
import { makeRiver } from './scene/river/river';
import { startScene } from './scene/scene';
import type { MakeSetting } from './scene/setting';
import { makeSounds } from './sound';
import { startStage } from './stage';
import { showStartScreen } from './start-screen';

const SETTINGS: Record<NonNullable<View['room']>['setting'], MakeSetting> = { nightLake: makeNightWater, river: makeRiver };

stopPullToRefresh();
const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const connection = connect();
const startOver = showStartScreen(connection, document.querySelector<HTMLElement>('#start')!);
showLobby(connection, document.querySelector<HTMLElement>('#lobby')!, startOver);

const sounds = makeSounds(document.querySelector<HTMLButtonElement>('#sound')!);

const stage = await startStage(canvas, document.querySelector<HTMLElement>('#message')!);
if (stage) {
  // Waits a moment for the server. Someone who comes back would otherwise see the lake before their own room's setting.
  await new Promise<void>((resolve) => {
    const check = () => {
      const { status, code, room } = connection.view();
      if (status !== 'connecting' && (!code || room)) resolve();
    };
    connection.subscribe(check);
    check();
    setTimeout(resolve, 2000);
  });
  /** The one that the room's host chose. */
  const chosen = () => connection.view().room?.setting ?? 'nightLake';
  // The page's only scene. The start screen, the lobby and the game are all shown over it.
  const view = startScene(stage, SETTINGS[chosen()]);
  let shown = chosen();
  const showSetting = () => {
    if (connection.view().room) shown = chosen(); // Whoever leaves keeps the one they see.
    view.useSetting(SETTINGS[shown]);
    sounds.loop('lake', shown === 'nightLake');
    sounds.loop('river', shown === 'river');
    canvas.setAttribute('aria-label', view.setting.description);
  };
  connection.subscribe(showSetting);
  showSetting();
  showGame(connection, view, canvas, sounds);
}
