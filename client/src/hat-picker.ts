// The hats for your animal, in a pop-up, for the lobby and for someone who watches a game. index.html has its elements, and style.css its style.
// lobby-moves.ts draws the animal in them.

import { putPicture } from './animal-picker.ts';
import type { Connection, View } from './connection.ts';
import { element } from './element.ts';
import { type Avatar, type Hat, hatSchema } from './messages.ts';
import { isStopped, linkedRoom } from './start-screen.ts';

export const HATS: Record<Hat, string> = {
  party: 'Party hat',
  earmuffs: 'Earmuffs',
  crown: 'Crown',
  cowboy: 'Cowboy',
  cap: 'Cap',
  beanie: 'Beanie',
  wizard: 'Wizard hat',
  flowers: 'Flowers',
  newYear: 'NYE 2027',
  bow: 'Hair bow',
  tiara: 'Tiara',
  fireworks: 'Fireworks',
  skiGoggles: 'Goggles',
  sunglasses: 'Shades',
  heartGlasses: 'Hearts',
  visor: 'Visor',
  propeller: 'Propeller',
  snowman: 'Snowman',
  duck: 'Duck',
};

/** Your animal, whenever you can change its hat: in the lobby, and while you watch a game. */
export function dressable(view: View): { avatar: Avatar; hat?: Hat | undefined } | undefined {
  const { game, room } = view;
  if (!room || isStopped(view) || linkedRoom(view)) return undefined;
  if (!game) return room.seat === undefined ? undefined : room.players[room.seat];
  const you = game.watching && room.watcher !== undefined ? room.watchers[room.watcher] : undefined;
  return you?.avatar && { avatar: you.avatar, hat: you.hat };
}

/** Each of `openers` opens the pop-up. It closes by itself once there is no animal of yours to change. */
export function showHatPicker(connection: Pick<Connection, 'view' | 'subscribe' | 'send'>, dialog: HTMLDialogElement, openers: readonly HTMLElement[]): void {
  const find = (selector: string) => dialog.querySelector<HTMLElement>(selector)!;
  const buttons = [undefined, ...hatSchema.options].map((hat, i) => {
    const picture = element('span');
    picture.style.setProperty('--nth', `${i - 1}`); // Its place in hats.webp.
    const button = element('button', picture, hat ? HATS[hat] : 'None');
    button.setAttribute('type', 'button');
    if (!hat) button.className = 'none';
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') !== 'true') connection.send({ type: 'chooseHat', hat });
    });
    return { hat, button };
  });
  find('#hats').append(...buttons.map(({ button }) => button));
  const preview = element('span');
  find('#hat-preview').append(preview);

  const update = (): void => {
    const view = connection.view();
    const you = dressable(view);
    if (!you) return dialog.close();
    putPicture(preview, you.avatar);
    for (const { hat, button } of buttons) {
      button.setAttribute('aria-pressed', `${you.hat === hat}`);
      button.setAttribute('aria-disabled', `${view.status !== 'connected'}`);
    }
  };
  for (const opener of openers) opener.addEventListener('click', () => dressable(connection.view()) && dialog.showModal());
  find('#hat-close').addEventListener('click', () => dialog.close());
  connection.subscribe(update);
  update();
}
