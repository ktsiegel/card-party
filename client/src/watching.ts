// Who joined during the game and only watches it, over the picture. index.html has the elements, and style.css their style.

import { MAX_PLAYERS } from '@hanabi-live/game';
import type { Connection } from './connection.ts';
import { isolate } from './element.ts';

/**
 * Tells the players who is watching, so that nobody sees their cards in secret. Tells someone who watches when they can
 * play, with a button that runs `leave`.
 */
export function showWatching(connection: Pick<Connection, 'view' | 'subscribe'>, box: HTMLElement, leave: () => void): void {
  const [note, button] = [box.querySelector('p')!, box.querySelector('button')!];
  const update = () => {
    const { game, room } = connection.view();
    const names = room?.watchers ?? [];
    const you = !!game?.watching;
    box.hidden = !game || (!you && names.length === 0);
    box.classList.toggle('you', you);
    button.hidden = !you;
    const seats = MAX_PLAYERS - (game?.players.length ?? 0);
    const text =
      !you ? `${new Intl.ListFormat('en').format(names.map(isolate))} ${names.length === 1 ? 'is' : 'are'} watching`
      : names.length <= seats ? 'You’re watching. You can play in the next game.'
      : 'You’re watching. You can play once there’s a free seat.';
    // Only a new text, or a screen reader would repeat it.
    if (note.textContent !== text) note.textContent = text;
  };
  button.addEventListener('click', leave);
  connection.subscribe(update);
  update();
}
