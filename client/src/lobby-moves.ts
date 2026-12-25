// The lobby's animals act too, and wear hats and shirts. Then they are drawn in the place of their pictures. lobby.ts has the buttons.

import type { Connection, View } from './connection.ts';
import type { Avatar, AvatarAction } from './messages.ts';
import { type Portraits, ROOM } from './scene/animals/portraits.ts';
import type { GameScene } from './scene/scene.ts';
import { makeQuiet } from './shaders.ts';
import { soundOf, type Sounds } from './sound.ts';

/** In seconds: the slowest animal's longest action, and a moment to stand like its picture again. */
const LASTS = 4.4;
/** In seconds. Someone whose animal can't be drawn yet doesn't see an action that is older than this. */
const TOO_LATE = 3;
/** Frames that an animal is drawn out of sight at first, as its shaders are only asked for by drawing it. */
const TRIES = 4;

interface Act {
  /** Until it starts. */
  action: AvatarAction | undefined;
  /** Seconds since it was asked for, or has started. */
  elapsed: number;
}

/** `source` is the canvas that the portraits are drawn on, just before the scene is. */
export function showLobbyMoves(connection: Pick<Connection, 'view' | 'subscribe'>, { onFrame }: Pick<GameScene, 'onFrame'>, portraits: Portraits, source: HTMLCanvasElement, sounds: Pick<Sounds, 'play'>, lobby: HTMLElement): void {
  let handled = connection.view().latest;
  const acts = new Map<Avatar, Act>();
  /** What was drawn over the pictures, and what it shows if that stands still. */
  const canvases = new Map<Avatar, { canvas: HTMLCanvasElement; shows?: string | undefined }>();
  /** How often each was drawn, in the lake's lobby and in the river's. */
  const drawn = new Map<string, number>();
  /** Those that have all their shaders. */
  const complete = new Set<string>();
  let broken = false;
  const quiet = makeQuiet(TRIES);

  const roomOf = ({ game, room }: View) => (lobby.hidden || game ? undefined : room);
  /** Shows its picture again. */
  function clear(avatar: Avatar): void {
    canvases.get(avatar)?.canvas.remove();
    canvases.delete(avatar);
  }

  connection.subscribe(() => {
    const view = connection.view();
    if (view.latest === handled) return;
    handled = view.latest;
    const player = view.latest?.type === 'avatarAction' ? roomOf(view)?.players[view.latest.seat] : undefined;
    if (view.latest?.type !== 'avatarAction' || !player?.holdsSeat || broken) return;
    acts.set(player.avatar, { action: view.latest.action, elapsed: 0 });
  });

  /** Puts what was just drawn over the picture in a seat. */
  function show(canvas: HTMLCanvasElement, picture: HTMLElement, width: number, height: number): void {
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height, 0, 0, width, height);
    if (canvas.parentElement !== picture) picture.append(canvas);
  }

  const dialog = lobby.querySelector<HTMLDialogElement>('#outfit')!;
  const preview = dialog.querySelector<HTMLElement>('#outfit-preview span')!;

  onFrame((frame) => {
    const ready = quiet();
    const room = roomOf(connection.view());
    if (!room || broken) {
      acts.clear();
      [...canvases.keys()].forEach(clear);
      return false;
    }
    const river = room.setting === 'river';
    const seats = lobby.querySelectorAll('#seats li');
    const seated = room.players.flatMap(({ avatar, holdsSeat, hat, shirt }, i) => {
      if (!holdsSeat) return [];
      // While you choose your clothes, you see them there, on your feet.
      const chooses = i === room.seat && dialog.open;
      const picture = chooses ? preview : seats[i]?.querySelector('span');
      const floating = river && !chooses;
      return picture ? [{ avatar, outfit: { hat, shirt }, picture, chooses, floating, key: `${avatar} ${floating}` }] : [];
    });
    type Seated = (typeof seated)[number];

    /** The size in device pixels to draw it in, or undefined if it isn't on the page. */
    const measure = ({ picture: { clientWidth, clientHeight } }: Seated): [width: number, height: number] | undefined => {
      if (!clientHeight) return undefined;
      const [across, down] = [clientWidth + clientHeight * ROOM.side * 2, clientHeight * (1 + ROOM.top + ROOM.bottom)];
      const sharp = Math.min(devicePixelRatio, 2, source.width / across, source.height / down);
      return [Math.floor(across * sharp), Math.floor(down * sharp)];
    };
    const draw = ({ avatar, outfit, floating, key }: Seated, how: typeof frame | 'still', [width, height]: [number, number]): void => {
      portraits.draw(avatar, outfit, floating, how, width, height);
      drawn.set(key, (drawn.get(key) ?? 0) + 1);
    };
    const canvasOf = (avatar: Avatar) => {
      const kept = canvases.get(avatar) ?? { canvas: document.createElement('canvas') };
      canvases.set(avatar, kept);
      return kept;
    };
    /** Shows it as it moves, or as it stands until something about it changes. */
    const showNow = (each: Seated, live: boolean): void => {
      const size = measure(each);
      if (!size) return;
      const kept = canvasOf(each.avatar);
      const shows = live ? undefined : JSON.stringify([each.key, each.outfit, size]);
      if (shows && shows === kept.shows && kept.canvas.parentElement === each.picture) return;
      draw(each, live ? frame : 'still', size);
      show(kept.canvas, each.picture, ...size);
      kept.shows = shows;
    };

    if (ready) for (const [name, times] of drawn) if (times > TRIES) complete.add(name);
    try {
      // One at a time, and only when nothing else is being made ready.
      const next = seated.find(({ key }) => (drawn.get(key) ?? 0) <= TRIES);
      const size = next && (ready || drawn.has(next.key)) ? measure(next) : undefined;
      if (next && size) draw(next, 'still', size);
      const all = new Set(seated.map(({ avatar }) => avatar));
      for (const avatar of acts.keys()) if (!all.has(avatar)) acts.delete(avatar);
      for (const avatar of canvases.keys()) if (!all.has(avatar)) clear(avatar);
      for (const each of seated) {
        const { avatar, outfit, key, chooses } = each;
        const act = acts.get(avatar);
        if (act) act.elapsed += frame.delta;
        if (act && act.elapsed > (act.action ? TOO_LATE : LASTS)) acts.delete(avatar);
        if (!complete.has(key)) continue;
        if (act?.action && acts.has(avatar)) {
          portraits.play(avatar, act.action);
          sounds.play(soundOf(act.action, avatar)!);
          Object.assign(act, { action: undefined, elapsed: 0 });
        }
        if (acts.has(avatar) || chooses) showNow(each, true);
        else if (outfit.hat || outfit.shirt) showNow(each, false);
        else clear(avatar);
      }
    } catch (error) {
      console.error(error); // The lobby works without this, so it must not stop the picture.
      broken = true;
    }
    return acts.size > 0;
  });
}
