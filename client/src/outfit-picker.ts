// The hats and shirts for your animal, in a pop-up in the lobby. index.html has its elements, and style.css its style.
// lobby-moves.ts draws the animal in them.

import type { Connection, View } from './connection.ts';
import { element } from './element.ts';
import { type Hat, hatSchema, type Outfit, type Shirt, shirtSchema } from './messages.ts';

type Player = NonNullable<View['room']>['players'][number];

const HATS: Record<Hat, string> = {
  party: 'Party hat',
  topHat: 'Top hat',
  crown: 'Crown',
  cowboy: 'Cowboy',
  santa: 'Santa hat',
  cap: 'Cap',
  beanie: 'Beanie',
  wizard: 'Wizard hat',
  flowers: 'Flowers',
};
const SHIRTS: Record<Shirt, string> = {
  sailor: 'Sailor',
  aloha: 'Aloha',
  tuxedo: 'Tuxedo',
  sweater: 'Sweater',
  overalls: 'Overalls',
  hoodie: 'Hoodie',
  varsity: 'Varsity',
  robes: 'Robes',
  raincoat: 'Raincoat',
  sundress: 'Sundress',
  tutu: 'Tutu',
  gown: 'Gown',
  polkaDot: 'Polka dot',
  cardigan: 'Cardigan',
};

/** What follows their names in a sentence. The rest say what they are. */
const KINDS: Partial<Record<Shirt, string>> = { sailor: ' shirt', aloha: ' shirt', varsity: ' jacket', polkaDot: ' dress' };

/** What an animal wears in words, such as "Top hat, Aloha shirt". */
export const describe = ({ hat, shirt }: Outfit): string[] => [
  ...(hat ? [HATS[hat]] : []),
  ...(shirt ? [`${SHIRTS[shirt]}${KINDS[shirt] ?? ''}`] : []),
];

/** Returns what shows your animal's clothes, and closes the pop-up without a player. */
export function makeOutfitPicker(connection: Pick<Connection, 'send'>, lobby: HTMLElement, preview: HTMLElement): (you: Player | undefined, connected: boolean) => void {
  const find = <E extends HTMLElement>(selector: string) => lobby.querySelector<E>(selector)!;
  const dialog = find<HTMLDialogElement>('#outfit');
  let worn: Outfit = {};

  /** `first` is the place of its first picture in outfits.webp. */
  function makeButtons<Kind extends 'hat' | 'shirt'>(kind: Kind, names: Record<string, string>, options: readonly NonNullable<Outfit[Kind]>[], first: number) {
    const all = [undefined, ...options].map((item, i) => {
      const picture = element('span');
      picture.style.setProperty('--nth', `${first + i - 1}`);
      const button = element('button', picture, item ? names[item]! : 'None');
      button.setAttribute('type', 'button');
      if (!item) button.className = 'none';
      button.addEventListener('click', () => {
        const outfit = { ...worn, [kind]: item };
        if (button.getAttribute('aria-disabled') !== 'true' && connection.send({ type: 'chooseOutfit', ...outfit })) {
          worn = outfit; // Before the server answers, so that a quick second choice adds to this one.
        }
      });
      return { kind, item, button };
    });
    find(`#${kind}s div`).append(...all.map(({ button }) => button));
    return all;
  }
  const buttons = [...makeButtons('hat', HATS, hatSchema.options, 0), ...makeButtons('shirt', SHIRTS, shirtSchema.options, hatSchema.options.length)];

  const picture = find('#outfit-preview');
  picture.append(preview);
  find('#customize').addEventListener('click', () => dialog.showModal());
  find('#outfit-close').addEventListener('click', () => dialog.close());

  return (you, connected) => {
    if (!you) return dialog.close();
    worn = { hat: you.hat, shirt: you.shirt };
    for (const { kind, item, button } of buttons) {
      button.setAttribute('aria-pressed', `${worn[kind] === item}`);
      button.setAttribute('aria-disabled', `${!connected}`);
    }
  };
}
