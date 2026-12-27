// The 3D scene, and the game in it. main.ts loads this after the screens that don't need it.

import type { Connection, View } from './connection';
import { showGame } from './game-screen';
import { showLoading } from './loading';
import { showLobbyMoves } from './lobby-moves';
import { makePortraits } from './scene/animals/portraits';
import { makeGym } from './scene/gym/gym';
import { makeNightWater } from './scene/night-water/night-water';
import { makeRave } from './scene/rave/rave';
import { makeRiver } from './scene/river/river';
import { makeSnow } from './scene/snow/snow';
import { startScene } from './scene/scene';
import type { MakeSetting } from './scene/setting';
import type { Sounds } from './sound';
import { startStage } from './stage';

const SETTINGS: Record<NonNullable<View['room']>['setting'], MakeSetting> = { nightLake: makeNightWater, river: makeRiver, rave: makeRave, snow: makeSnow, gym: makeGym };

/** Call it once per page. `message` is for when the graphics can't start. */
export async function showTable(connection: Connection, sounds: Sounds, message: HTMLElement): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
  const stage = await startStage(canvas, message);
  if (!stage) return;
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
  let shown = chosen();
  const view = startScene(stage, SETTINGS[shown]);
  const load = showLoading(view, document.querySelector<HTMLElement>('#loading')!);
  const showSetting = () => {
    // Whoever leaves keeps the one they see.
    if (connection.view().room && chosen() !== shown) {
      shown = chosen();
      load();
      view.useSetting(SETTINGS[shown]);
    }
    sounds.loop('lake', shown === 'nightLake');
    sounds.loop('river', shown === 'river');
    sounds.loop('snow', shown === 'snow');
    sounds.loop('gym', shown === 'gym');
    sounds.loop('rave', shown === 'rave');
    view.setting.listen?.(() => sounds.position('rave'));
    canvas.setAttribute('aria-label', view.setting.description);
  };
  connection.subscribe(showSetting);
  showSetting();
  showGame(connection, view, canvas, sounds);
  showLobbyMoves(connection, view, makePortraits(stage.renderer), sounds, document.querySelector<HTMLElement>('#lobby')!, document.querySelector<HTMLDialogElement>('#hat-picker')!);
}
