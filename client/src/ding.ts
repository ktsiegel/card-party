// The button that reminds a player that it's their turn, and what they see of it. index.html has the elements, and style.css their style.

import { type Connection, isYou } from './connection.ts';
import { isolate } from './element.ts';
import { isAway } from './panels.ts';
import type { Sounds } from './sound.ts';

/** In milliseconds, after anyone's. The server drops those that come sooner (`DINGS` in rooms.rs). */
export const AGAIN = 10_000;
/** How long the others see the note about it, in milliseconds. */
const NOTE = 3000;

/**
 * Lets the players ding whoever's turn it is, unless it's their own or that player is away. Everyone hears it, and `box`
 * says who it was. For the one who is dinged, that stays until they dismiss it or play. They also hear it in a hidden tab,
 * and the tab's title tells them.
 */
export function showDing(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  button: HTMLButtonElement,
  box: HTMLElement,
  sounds: Pick<Sounds, 'play' | 'call'>,
): void {
  const label = button.querySelector('span')!;
  const [note, dismiss] = [box.querySelector('p')!, box.querySelector('button')!];
  const { title } = document;
  let handled = connection.view().latest;
  /** Whose turn it is, and in which game. */
  let turn = '';
  /** The turn that someone was dinged in. */
  let dinged: string | undefined;
  let resting = false;
  let rest: ReturnType<typeof setTimeout> | undefined;
  let hiding: ReturnType<typeof setTimeout> | undefined;

  function clear(): void {
    clearTimeout(hiding);
    if (note.textContent) note.textContent = '';
    dismiss.hidden = true;
    document.title = title;
  }

  function update(): void {
    const { status, game, latest, room } = connection.view();
    const current = game?.state.turn.currentPlayerIndex ?? undefined;
    const now = `${game?.number} ${game?.state.turn.turnNum} ${current}`;
    if (now !== turn) clear();
    turn = now;
    const news = latest === handled ? undefined : latest;
    handled = latest;
    if (game && news?.type === 'dinged') {
      const you = isYou(game, news.to);
      const [from, to] = [news.seat, news.to].map((seat) => (isYou(game, seat) ? 'You' : isolate(game.players[seat]!)));
      clear();
      box.classList.toggle('you', you);
      dismiss.hidden = !you;
      note.textContent = you ? `${from} dinged you. It’s your turn!` : `${from} dinged ${to}`;
      if (you) {
        sounds.call('ding');
        navigator.vibrate?.(200);
        if (document.hidden) document.title = `🔔 Your turn! ${title}`;
      } else {
        sounds.play('ding');
        hiding = setTimeout(clear, NOTE);
      }
      dinged = turn;
      resting = true;
      clearTimeout(rest);
      rest = setTimeout(() => {
        resting = false;
        update();
      }, AGAIN);
    }
    button.hidden = !game || !!game.watching || current === undefined || isYou(game, current) || isAway(game.players[current]!, room);
    const text = resting && dinged === turn ? 'Dinged' : 'Ding';
    if (label.textContent !== text) label.textContent = text;
    button.setAttribute('aria-disabled', `${resting || status !== 'connected'}`);
  }

  button.addEventListener('click', () => {
    const to = connection.view().game?.state.turn.currentPlayerIndex;
    if (!resting && typeof to === 'number') connection.send({ type: 'ding', to });
  });
  dismiss.addEventListener('click', clear);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) document.title = title;
  });
  connection.subscribe(update);
  update();
}
