// The Restart button, "Play again" at the end of a game, Restart's "Are you sure?" with the way back to the lobby, and who chose which. index.html has the elements, and style.css their style.

import { type Connection, type Game, isYou, type View } from './connection.ts';
import { isOver } from './ending.ts';

/** How long the note stays, in milliseconds. */
const NOTE = 6000;

/** What to say if it didn't work. */
const PROBLEMS = {
  restart: { failed: 'The game couldn’t be restarted. Try again.', dropped: 'The connection dropped, so the restart may not have worked.' },
  returnToLobby: { failed: 'Going back to the lobby didn’t work. Try again.', dropped: 'The connection dropped, so you may still be in the game.' },
};

/**
 * Lets any player restart the current game or take everyone back to the lobby, but only after a Yes. Then `note` tells
 * everyone who did. `again` restarts without asking, as it only shows once the game is over.
 */
export function showRestart(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  button: HTMLElement,
  again: HTMLElement,
  dialog: HTMLDialogElement,
  note: HTMLElement,
): void {
  const find = (id: string) => dialog.querySelector<HTMLElement>(`#restart-${id}`)!;
  let game: Game | undefined;
  let handled: View['latest'] = connection.view().latest;
  /** The Yes that was pressed, while the server hasn't answered yet. */
  let waiting: keyof typeof PROBLEMS | undefined;
  let hiding: ReturnType<typeof setTimeout> | undefined;

  function say(text: string): void {
    clearTimeout(hiding);
    note.textContent = text;
    hiding = setTimeout(() => (note.textContent = ''), NOTE);
  }

  function update(): void {
    const { status, game: now, latest, room } = connection.view();
    const news = latest === handled ? undefined : latest;
    handled = latest;
    if (news?.type === 'restarted' && now) {
      // The seat is from before the restart, and so is the game until `gameStarted` comes.
      say(`${isYou(now, news.seat) ? 'You' : now.players[news.seat]} ${isOver(now) ? '' : 'flipped the table and '}restarted the game`);
    }
    if (news?.type === 'returnedToLobby' && game) {
      say(`${isYou(game, news.seat) ? 'You' : game.players[news.seat]} took everyone back to the lobby`);
    }
    if (news?.type === 'error' && waiting) {
      const seconds = news.retryAfterSeconds;
      say(seconds ? `It’s too soon to restart. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.` : PROBLEMS[waiting].failed);
    }
    if (waiting && status !== 'connected') say(PROBLEMS[waiting].dropped);
    // What the others did, on its way before the answer, doesn't count as one.
    const answered = news && !['gameEvents', 'avatarAction', 'watcherAction', 'snowball', 'duck', 'dinged'].includes(news.type);
    if (answered || status !== 'connected') waiting = undefined;
    // Someone else restarted, or may do so while this player is away. A Yes would end a game they haven't seen.
    if (now?.number !== game?.number || status !== 'connected') dialog.close();
    game = now;
    find('watchers').hidden = !room?.watchers.length;
    button.hidden = !now || !!now.watching;
    again.hidden = button.hidden;
  }

  function ask(type: keyof typeof PROBLEMS): void {
    waiting = game && connection.send({ type, game: game.number }) ? type : undefined;
    if (!waiting) say('You’re not connected right now. Try again in a moment.');
  }

  button.addEventListener('click', () => dialog.showModal());
  again.addEventListener('click', () => ask('restart'));
  find('no').addEventListener('click', () => dialog.close());
  for (const [id, type] of [['yes', 'restart'], ['lobby', 'returnToLobby']] as const) {
    find(id).addEventListener('click', () => {
      dialog.close();
      ask(type);
    });
  }
  connection.subscribe(update);
  update();
}
