// Who joined during the game and only watches it. They pick an animal, which then stands by the table. index.html has the elements, and style.css their style.

import { MAX_PLAYERS } from '@hanabi-live/game';
import { makeAnimalButtons, ownersIn } from './animal-picker.ts';
import type { Connection, View } from './connection.ts';
import { isolate } from './element.ts';
import type { Avatar, Hat } from './messages.ts';

type Watcher = NonNullable<View['room']>['watchers'][number];

/** Those who watch and have an animal, in the order of their places in the picture. If you are one of them, you are the first. */
export function onlookersOf(room: View['room']): { name: string; avatar: Avatar; hat: Hat | undefined }[] {
  const watchers = room?.watchers ?? [];
  const you = yours(room);
  return [...(you ? [you] : []), ...watchers.filter((watcher) => watcher !== you)].flatMap(({ name, avatar, hat }) =>
    avatar ? [{ name, avatar, hat }] : [],
  );
}

/** You, if you watch. */
const yours = (room: View['room']): Watcher | undefined => (room?.watcher === undefined ? undefined : room.watchers[room.watcher]);

/**
 * Tells the players who is watching, so that nobody sees their cards in secret. Tells someone who watches when they can
 * play, with a button that runs `leave`, and another for their animal, once they have one.
 */
export function showWatching(connection: Pick<Connection, 'view' | 'subscribe'>, box: HTMLElement, leave: () => void): void {
  const [note, button] = [box.querySelector('p')!, box.querySelector<HTMLElement>('.exit')!];
  const customize = box.querySelector<HTMLElement>('.customize')!; // hat-picker.ts opens its pop-up.
  const update = () => {
    const { game, room } = connection.view();
    const names = room?.watchers ?? [];
    const you = !!game?.watching;
    box.hidden = !game || (!you && names.length === 0);
    box.classList.toggle('you', you);
    button.hidden = !you;
    customize.hidden = !you || !yours(room)?.avatar;
    const seats = MAX_PLAYERS - (game?.players.length ?? 0);
    const text =
      !you ? `${new Intl.ListFormat('en').format(names.map(({ name }) => isolate(name)))} ${names.length === 1 ? 'is' : 'are'} watching`
      : names.length <= seats ? 'Watching until the next game.'
      : 'Watching until a seat is free.';
    // Only a new text, or a screen reader would repeat it.
    if (note.textContent !== text) note.textContent = text;
  };
  button.addEventListener('click', leave);
  connection.subscribe(update);
  update();
}

/** Asks someone who watches for their animal, for as long as they have none. The button at the end runs `leave`. */
export function showChooser(connection: Pick<Connection, 'view' | 'subscribe' | 'send'>, dialog: HTMLDialogElement, leave: () => void): void {
  const problem = dialog.querySelector('[role=alert]')!;
  const animals = makeAnimalButtons((avatar) => {
    problem.textContent = '';
    connection.send({ type: 'chooseAvatar', avatar });
  });
  dialog.querySelector('div')!.append(...animals.buttons);
  let handled = connection.view().latest;
  const update = () => {
    const { status, game, room, latest } = connection.view();
    const you = yours(room);
    const open = !!game?.watching && !!you && !you.avatar;
    if (open) animals.show(ownersIn(room!), undefined, status === 'connected');
    if (latest !== handled && latest?.type === 'error' && latest.code === 'avatarTaken') {
      problem.textContent = 'Someone just took that animal. Pick another.';
    }
    handled = latest;
    if (open === dialog.open) return;
    problem.textContent = '';
    if (open) dialog.showModal();
    else dialog.close();
  };
  // Browsers let a second press of Escape through.
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  dialog.addEventListener('close', update);
  dialog.querySelector(':scope > button')!.addEventListener('click', leave);
  connection.subscribe(update);
  update();
}
