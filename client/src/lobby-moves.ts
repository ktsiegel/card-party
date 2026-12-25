// The lobby's animals act too. While one does, it is drawn live in the place of its picture. lobby.ts has the buttons.

import { playAction } from './avatar-actions.ts';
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
  canvas: HTMLCanvasElement;
  /** Until it starts. */
  action: AvatarAction | undefined;
  /** Seconds since it was asked for, or has started. */
  elapsed: number;
}

/** `source` is the canvas that the portraits are drawn on, just before the scene is. */
export function showLobbyMoves(connection: Pick<Connection, 'view' | 'subscribe'>, { onFrame }: Pick<GameScene, 'onFrame'>, portraits: Portraits, source: HTMLCanvasElement, sounds: Pick<Sounds, 'play'>, lobby: HTMLElement): void {
  let handled = connection.view().latest;
  const acts = new Map<Avatar, Act>();
  /** How often each was drawn, in the lake's lobby and in the river's. */
  const drawn = new Map<string, number>();
  /** Those that have all their shaders. */
  const complete = new Set<string>();
  let broken = false;
  const quiet = makeQuiet(TRIES);

  const roomOf = ({ game, room }: View) => (lobby.hidden || game ? undefined : room);
  function stop(avatar: Avatar): void {
    acts.get(avatar)?.canvas.remove();
    acts.delete(avatar);
  }

  connection.subscribe(() => {
    const view = connection.view();
    if (view.latest === handled) return;
    handled = view.latest;
    const players = view.latest?.type === 'avatarAction' ? roomOf(view)?.players : undefined;
    if (view.latest?.type !== 'avatarAction' || !players) return;
    playAction(view.latest.action, view.latest.seat, players.length, (seat, action) => {
      // By the time that the wave gets to someone, they may have left.
      const player = roomOf(connection.view())?.players[seat];
      if (!player?.holdsSeat || broken) return;
      const { canvas = document.createElement('canvas') } = acts.get(player.avatar) ?? {};
      acts.set(player.avatar, { canvas, action, elapsed: 0 });
    });
  });

  /** Puts what was just drawn over the picture in a seat. */
  function show(canvas: HTMLCanvasElement, picture: HTMLElement, width: number, height: number): void {
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height, 0, 0, width, height);
    if (canvas.parentElement !== picture) picture.append(canvas);
  }

  onFrame((frame) => {
    const ready = quiet();
    const room = roomOf(connection.view());
    if (!room || broken) {
      [...acts.keys()].forEach(stop);
      return false;
    }
    const floating = room.setting === 'river';
    const key = (avatar: Avatar) => `${avatar} ${room.setting}`;
    const seated = room.players.map(({ avatar, holdsSeat }) => (holdsSeat ? avatar : undefined));
    const places = lobby.querySelectorAll('#seats li');

    const draw = (avatar: Avatar): (() => void) | undefined => {
      const picture = places[seated.indexOf(avatar)]?.querySelector('span');
      if (!picture?.clientHeight) return undefined;
      const { clientWidth, clientHeight } = picture;
      const [across, down] = [clientWidth + clientHeight * ROOM.side * 2, clientHeight * (1 + ROOM.top + ROOM.bottom)];
      const sharp = Math.min(devicePixelRatio, 2, source.width / across, source.height / down);
      const [width, height] = [Math.floor(across * sharp), Math.floor(down * sharp)];
      portraits.draw(avatar, floating, frame, width, height);
      drawn.set(key(avatar), (drawn.get(key(avatar)) ?? 0) + 1);
      return () => show(acts.get(avatar)!.canvas, picture, width, height);
    };

    if (ready) for (const [name, times] of drawn) if (times > TRIES) complete.add(name);
    try {
      // One at a time, and only when nothing else is being made ready.
      const next = seated.find((avatar) => avatar && (drawn.get(key(avatar)) ?? 0) <= TRIES);
      if (next && (ready || drawn.has(key(next)))) draw(next);
      for (const [avatar, act] of acts) {
        act.elapsed += frame.delta;
        if (!seated.includes(avatar) || act.elapsed > (act.action ? TOO_LATE : LASTS)) {
          stop(avatar);
          continue;
        }
        if (act.action) {
          if (!complete.has(key(avatar))) continue;
          portraits.play(avatar, act.action);
          sounds.play(soundOf(act.action, avatar)!);
          Object.assign(act, { action: undefined, elapsed: 0 });
        }
        draw(avatar)?.();
      }
    } catch (error) {
      console.error(error); // The lobby works without this, so it must not stop the picture.
      broken = true;
    }
    return acts.size > 0;
  });
}
