// The Feedback buttons, and the pop-up that they open. index.html has their elements, and style.css their style.

import { type Connection, useStorage } from './connection.ts';
import { NAME_KEY } from './start-screen.ts';

/** Lets anyone send feedback, from every screen. What they typed stays until it is sent, also if they close the pop-up. */
export function showFeedback(connection: Pick<Connection, 'view' | 'subscribe'>, buttons: { start: HTMLElement; game: HTMLElement }, dialog: HTMLDialogElement): void {
  const find = <E extends HTMLElement>(selector: string) => dialog.querySelector<E>(selector)!;
  const [form, text, note, done] = [find<HTMLFormElement>('form'), find<HTMLTextAreaElement>('textarea'), find('#feedback-note'), find('#feedback-done')];
  let sending = false;

  const update = () => {
    const playing = !!connection.view().game;
    buttons.start.hidden = playing;
    buttons.game.hidden = !playing;
  };

  async function send(): Promise<void> {
    if (sending) return;
    if (!text.value.trim()) {
      note.textContent = 'Write something first.';
      return text.focus();
    }
    sending = true;
    note.textContent = 'Sending…';
    const problem = await post(connection, text.value);
    sending = false;
    note.textContent = problem ?? '';
    if (problem) return;
    text.value = '';
    form.hidden = true;
    done.hidden = false;
    done.querySelector('button')!.focus();
  }

  for (const button of [buttons.start, buttons.game]) {
    button.addEventListener('click', () => {
      form.hidden = false;
      done.hidden = true;
      if (!sending) note.textContent = '';
      dialog.showModal();
    });
  }
  // The clues of a card that someone looked up stay, and typing does nothing to the table.
  for (const type of ['click', 'keydown'] as const) {
    for (const part of [buttons.game, dialog]) part.addEventListener(type, (event) => event.stopPropagation());
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void send();
  });
  for (const close of dialog.querySelectorAll('.close')) close.addEventListener('click', () => dialog.close());
  connection.subscribe(update);
  update();
}

/** Returns what went wrong, if anything. */
async function post(connection: Pick<Connection, 'view'>, text: string): Promise<string | undefined> {
  const { game, room } = connection.view();
  // Someone who watches has only the name that they typed.
  const player = (game?.watching ? undefined : game?.players[game.seat]) ?? room?.players[room.seat ?? -1]?.name ?? useStorage((storage) => storage.getItem(NAME_KEY)) ?? '';
  const device = `${navigator.userAgent.slice(0, 280)}, ${innerWidth}×${innerHeight}`;
  try {
    const { ok, status } = await fetch('/feedback/entries', {
      method: 'POST',
      body: JSON.stringify({ text, player, variant: game?.variant.name ?? '', device }),
      signal: AbortSignal.timeout(20_000),
    });
    if (ok) return undefined;
    return status === 429 ? 'That’s a lot of feedback at once. Wait a minute, then try again.' : 'It couldn’t be sent. Try again later.';
  } catch {
    return 'It couldn’t be sent. Check your internet connection, then try again.';
  }
}
