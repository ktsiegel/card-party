// The hats for your animal, in a pop-up in the lobby. index.html has its elements, and style.css its style.
// lobby-moves.ts draws the animal in them.

import type { Connection, View } from './connection.ts';
import { element } from './element.ts';
import { type Hat, hatSchema } from './messages.ts';

type Player = NonNullable<View['room']>['players'][number];

export const HATS: Record<Hat, string> = {
  party: 'Party hat',
  earmuffs: 'Earmuffs',
  crown: 'Crown',
  cowboy: 'Cowboy',
  santa: 'Santa hat',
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
  aviators: 'Aviators',
  propeller: 'Propeller',
  duck: 'Duck',
};

/** Returns what shows your animal's hat, and closes the pop-up without a player. */
export function makeHatPicker(connection: Pick<Connection, 'send'>, lobby: HTMLElement, preview: HTMLElement): (you: Player | undefined, connected: boolean) => void {
  const find = <E extends HTMLElement>(selector: string) => lobby.querySelector<E>(selector)!;
  const dialog = find<HTMLDialogElement>('#hat-picker');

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

  find('#hat-preview').append(preview);
  find('#customize').addEventListener('click', () => dialog.showModal());
  find('#hat-close').addEventListener('click', () => dialog.close());

  return (you, connected) => {
    if (!you) return dialog.close();
    for (const { hat, button } of buttons) {
      button.setAttribute('aria-pressed', `${you.hat === hat}`);
      button.setAttribute('aria-disabled', `${!connected}`);
    }
  };
}
