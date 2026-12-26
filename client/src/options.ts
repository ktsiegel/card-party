// The Settings buttons, and the pop-up that they open. index.html has their elements, and style.css their style.

import type { Connection } from './connection.ts';
import type { Sounds } from './sound.ts';
import { ANGLES, setViewingAngle, viewingAngle } from './viewing-angle.ts';

/** Each choice works at once, and this browser remembers it. */
export function showOptions(
  connection: Pick<Connection, 'view' | 'subscribe'>,
  sounds: Pick<Sounds, 'background' | 'setBackground'>,
  buttons: { start: HTMLElement; game: HTMLElement },
  dialog: HTMLDialogElement,
): void {
  const angles = [...dialog.querySelectorAll<HTMLInputElement>('input[name="angle"]')];
  const background = dialog.querySelector<HTMLInputElement>('input[name="background"]')!;
  const update = () => {
    const playing = !!connection.view().game;
    buttons.start.hidden = playing;
    buttons.game.hidden = !playing;
  };
  for (const button of [buttons.start, buttons.game]) {
    button.addEventListener('click', () => {
      for (const input of angles) input.checked = input.value === viewingAngle();
      background.checked = sounds.background();
      dialog.showModal();
    });
  }
  for (const input of angles) input.addEventListener('change', () => setViewingAngle(ANGLES.find((angle) => angle === input.value)!));
  background.addEventListener('change', () => sounds.setBackground(background.checked));
  // The clues of a card that someone looked up stay, and keys do nothing to the table.
  for (const type of ['click', 'keydown'] as const) {
    for (const part of [buttons.game, dialog]) part.addEventListener(type, (event) => event.stopPropagation());
  }
  dialog.querySelector('.close')!.addEventListener('click', () => dialog.close());
  connection.subscribe(update);
  update();
}
