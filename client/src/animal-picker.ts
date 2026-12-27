// Buttons to pick your animal, for the lobby and for someone who watches. style.css has their style, under "#animals".

import type { View } from './connection.ts';
import { element } from './element.ts';
import { type Avatar, avatarSchema } from './messages.ts';

export const ANIMALS: Record<Avatar, string> = {
  penguin: 'Penguin',
  bear: 'Bear',
  bunny: 'Bunny',
  dog: 'Dog',
  reindeer: 'Reindeer',
  tRex: 'T. Rex',
  hippo: 'Hippo',
  sheep: 'Sheep',
  fox: 'Fox',
  cow: 'Cow',
};

/** A place for an animal's picture. They are all in one file, side by side in the order of `avatarSchema`. The file for the river is alike. */
export function picture(animal: Avatar): HTMLElement {
  const place = element('span');
  putPicture(place, animal);
  return place;
}

export function putPicture(place: HTMLElement, animal: Avatar): void {
  place.style.setProperty('--nth', `${avatarSchema.options.indexOf(animal)}`);
}

export interface AnimalButtons {
  buttons: HTMLElement[];
  /** Whose each animal is, by name, and which one is yours. */
  show(owners: ReadonlyMap<Avatar, string>, yours: Avatar | undefined, connected: boolean): void;
}

/** A button for each animal, which picks it unless someone else has it. */
export function makeAnimalButtons(pick: (animal: Avatar) => void): AnimalButtons {
  const animals = avatarSchema.options.map((animal) => {
    const button = element('button', picture(animal), ANIMALS[animal]);
    button.setAttribute('type', 'button');
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') !== 'true') pick(animal);
    });
    return { animal, button };
  });
  return {
    buttons: animals.map(({ button }) => button),
    show(owners, yours, connected) {
      for (const { animal, button } of animals) {
        const owner = animal === yours ? undefined : owners.get(animal);
        button.setAttribute('aria-pressed', `${animal === yours}`);
        button.setAttribute('aria-disabled', `${owner !== undefined || !connected}`);
        button.setAttribute('aria-label', owner === undefined ? ANIMALS[animal] : `${ANIMALS[animal]}, taken by ${owner}`);
      }
    },
  };
}

type Room = NonNullable<View['room']>;

/** Whose animal each is while a game goes on. */
export const ownersIn = ({ players, watchers }: Room): Map<Avatar, string> =>
  new Map([...players, ...watchers].flatMap(({ avatar, name }) => (avatar ? [[avatar, name] as const] : [])));
