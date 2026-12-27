// The lobby's animals act too, dance at the rave, and wear hats. Then they are drawn in the place of their pictures. lobby.ts has the buttons.
// So is your own animal while you pick its hat, also while you watch a game.

import type { Connection, View } from './connection.ts';
import { dressable } from './hat-picker.ts';
import type { Avatar, AvatarAction } from './messages.ts';
import { type Portraits, ROOM } from './scene/animals/portraits.ts';
import type { GameScene } from './scene/scene.ts';
import { makeQuiet } from './shaders.ts';
import { soundOf, type Sounds } from './sound.ts';

/** In seconds: the slowest animal's longest action, and a moment to stand like its picture again. */
const LASTS = 6.6;
/** In seconds. Someone whose animal can't be drawn yet doesn't see an action that is older than this. */
const TOO_LATE = 3;
/** Frames that an animal is drawn out of sight at first, as its shaders are only asked for by drawing it. */
const TRIES = 4;

/** Drawings of a dancing animal that may be on their way at once. A slow device then drops frames instead of falling behind. */
const WAITING = 2;

/** What is drawn over an animal's picture. */
interface Cover {
  canvas: HTMLCanvasElement;
  /** What it shows, or soon will, if that stands still. */
  shows?: string | undefined;
  /** The animal and the scenery that are on it by now. */
  holds?: string;
  /** How many times it was drawn, and which of those is on it by now. */
  asked: number;
  shown: number;
}

interface Act {
  /** Until it starts. */
  action: AvatarAction | undefined;
  /** Seconds since it was asked for, or has started. */
  elapsed: number;
}

export function showLobbyMoves(connection: Pick<Connection, 'view' | 'subscribe'>, scene: Pick<GameScene, 'onFrame' | 'setting'>, portraits: Portraits, sounds: Pick<Sounds, 'play'>, lobby: HTMLElement, dialog: HTMLDialogElement): void {
  let handled = connection.view().latest;
  const acts = new Map<Avatar, Act>();
  const canvases = new Map<Avatar, Cover>();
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

  /** The lobby works without this, so it must not stop the picture. */
  function giveUp(error: unknown): void {
    console.error(error);
    broken = true;
  }

  const preview = dialog.querySelector<HTMLElement>('#hat-preview span')!;

  scene.onFrame((frame) => {
    const ready = quiet();
    const view = connection.view();
    const room = roomOf(view);
    const dressed = view.game && dialog.open ? dressable(view) : undefined;
    if ((!room && !dressed) || broken) {
      acts.clear();
      [...canvases.keys()].forEach(clear);
      return false;
    }
    const river = room?.setting === 'river';
    /** Everyone moves to the music, as they will at the table. */
    const groove = frame.still ? undefined : scene.setting.groove?.();
    const seats = lobby.querySelectorAll('#seats li');
    const inLobby = room?.players.flatMap(({ avatar, holdsSeat, hat }, i) => {
      if (!holdsSeat) return [];
      // While you choose a hat, you see your animal there, on its feet.
      const chooses = i === room.seat && dialog.open;
      const picture = chooses ? preview : seats[i]?.querySelector('span');
      const floating = river && !chooses;
      return picture ? [{ avatar, hat, picture, chooses, floating, key: `${avatar} ${floating}` }] : [];
    });
    const seated = inLobby ?? [{ avatar: dressed!.avatar, hat: dressed!.hat, picture: preview, chooses: true, floating: false, key: `${dressed!.avatar} false` }];
    type Seated = (typeof seated)[number];

    /** The size in device pixels to draw it in, or undefined if it isn't on the page. */
    const measure = ({ picture: { clientWidth, clientHeight } }: Seated): [width: number, height: number] | undefined => {
      if (!clientHeight) return undefined;
      const [across, down] = [clientWidth + clientHeight * ROOM.side * 2, clientHeight * (1 + ROOM.top + ROOM.bottom)];
      const sharp = Math.min(devicePixelRatio, 2);
      return [Math.floor(across * sharp), Math.floor(down * sharp)];
    };
    const draw = ({ avatar, hat, floating, key }: Seated, how: typeof frame | 'still', [width, height]: [number, number]): void => {
      portraits.draw(avatar, hat, floating, how, width, height, groove);
      drawn.set(key, (drawn.get(key) ?? 0) + 1);
    };
    const coverOf = (avatar: Avatar): Cover => {
      const kept = canvases.get(avatar) ?? { canvas: document.createElement('canvas'), asked: 0, shown: 0 };
      canvases.set(avatar, kept);
      return kept;
    };
    /** Puts what was just drawn over its picture, once it is here. */
    const show = async (kept: Cover, { avatar, picture, key }: Seated): Promise<void> => {
      const nth = ++kept.asked;
      const image = await portraits.take();
      // It may have gone, or been overtaken.
      if (canvases.get(avatar) !== kept || nth < kept.shown) return;
      const { canvas } = kept;
      const { width, height } = image;
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      canvas.getContext('2d')!.putImageData(image, 0, 0);
      if (canvas.parentElement !== picture) picture.append(canvas);
      Object.assign(kept, { shown: nth, holds: key });
    };
    /** Shows it as it moves, or as it stands until something about it changes. */
    const showNow = (each: Seated, live: boolean): void => {
      const size = measure(each);
      if (!size) return;
      const kept = coverOf(each.avatar);
      // lobby.ts makes a new picture when something about the player changes.
      if (kept.holds === each.key && kept.canvas.parentElement !== each.picture) each.picture.append(kept.canvas);
      const shows = live ? undefined : JSON.stringify([each.key, each.hat, size]);
      if (shows && shows === kept.shows) return;
      if (live && !acts.has(each.avatar) && kept.asked - kept.shown >= WAITING) return;
      draw(each, live ? frame : 'still', size);
      kept.shows = shows;
      show(kept, each).catch(giveUp);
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
        const { avatar, hat, key, chooses } = each;
        const act = acts.get(avatar);
        if (act) act.elapsed += frame.delta;
        if (act && act.elapsed > (act.action ? TOO_LATE : LASTS)) acts.delete(avatar);
        if (!complete.has(key)) continue;
        if (act?.action && acts.has(avatar)) {
          portraits.play(avatar, act.action);
          sounds.play(soundOf(act.action, avatar)!);
          Object.assign(act, { action: undefined, elapsed: 0 });
        }
        if (acts.has(avatar) || chooses || groove) showNow(each, true);
        else if (hat) showNow(each, false);
        else clear(avatar);
      }
    } catch (error) {
      giveUp(error);
    }
    return acts.size > 0;
  });
}
