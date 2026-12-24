// The Restart button, its "Are you sure?", and who restarted the game. index.html has the elements, and style.css their style.

import type { Connection, Game, View } from './connection.ts';

/** How long the note stays, in milliseconds. */
const NOTE = 6000;

/** Lets any player restart the current game, but only after a Yes. Then `note` tells everyone who did. */
export function showRestart(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  button: HTMLElement,
  dialog: HTMLDialogElement,
  note: HTMLElement,
): void {
  const [no, yes] = dialog.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  let game: Game | undefined;
  let handled: View['latest'] = connection.view().latest;
  /** Yes was pressed, and the server hasn't answered yet. */
  let waiting = false;
  let hiding: ReturnType<typeof setTimeout> | undefined;

  function say(text: string): void {
    clearTimeout(hiding);
    note.textContent = text;
    hiding = setTimeout(() => (note.textContent = ''), NOTE);
  }

  function update(): void {
    const { status, game: now, latest } = connection.view();
    const news = latest === handled ? undefined : latest;
    handled = latest;
    if (news?.type === 'restarted' && now) {
      // The seat is from before the restart, and so is the game until `gameStarted` comes.
      say(news.seat === now.seat ? 'You restarted the game' : `${now.players[news.seat]} restarted the game`);
    }
    if (news?.type === 'error' && waiting) {
      const seconds = news.retryAfterSeconds;
      say(seconds ? `This game has only just begun. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.` : 'The game couldn’t be restarted. Try again.');
    }
    // The others' moves, on their way before the answer, don't count as one.
    const answered = news && news.type !== 'gameEvents' && news.type !== 'avatarAction';
    if (answered || status !== 'connected') waiting = false;
    // Someone else restarted, so a Yes would now end a game that this player hasn't seen.
    if (now?.number !== game?.number) dialog.close();
    game = now;
    button.hidden = !now;
  }

  button.addEventListener('click', () => dialog.showModal());
  no.addEventListener('click', () => dialog.close());
  yes.addEventListener('click', () => {
    dialog.close();
    waiting = !!game && connection.send({ type: 'restart', game: game.number });
    if (!waiting) say('You’re not connected right now. Try again in a moment.');
  });
  connection.subscribe(update);
  update();
}
