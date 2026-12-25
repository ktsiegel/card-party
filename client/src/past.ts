// Looking back at the table as it was after an earlier turn. index.html has the elements, and style.css their style.

import { type Connection, type Game, isYou } from './connection.ts';

/**
 * The game as this browser knew it after so many turns, so your own cards are as unknown as they were then. It counts as
 * another game (`metadata`), so that everything is in place at once instead of flying there.
 */
export const pastOf = (game: Game, turns: number): Game => ({ ...game, ...game.earlier[turns]!, metadata: { ...game.metadata }, past: turns });

/**
 * A click or a tap on a turn looks back at the table after it. Meanwhile `bar` says which turn that is, and has buttons
 * for the turns before and after it and for going back to now. The same turn again and Escape do that too.
 *
 * `laid` has the game that is on the table, and `now` the current one. `look` changes the first, and without a number it
 * goes back to now.
 */
export function showPast(
  laid: Pick<Connection, 'view' | 'subscribe'>,
  now: Pick<Connection, 'view'>,
  bar: HTMLElement,
  turns: HTMLElement,
  look: (turns?: number) => void,
): void {
  const note = bar.querySelector('p')!;
  const [back, on, leave] = bar.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement];
  const list = turns.querySelector('ol')!;
  let past: number | undefined;

  const update = () => {
    const last = past;
    past = laid.view().game?.past;
    bar.hidden = past === undefined;
    if (past !== undefined) {
      const { game } = now.view();
      const yours = !!game && isYou(game, game.state.turn.currentPlayerIndex);
      const text = `${past ? `After turn ${past}` : 'Before the first turn'}${yours ? ' · It’s your turn now' : ''}`;
      // Only a new text, or a screen reader would repeat it.
      if (note.textContent !== text) note.textContent = text;
      back.disabled = past === 0;
    }
    if (past === last) return;
    if (past === undefined) turns.scrollTop = turns.scrollHeight;
    else list.children[Math.max(0, past - 1)]?.scrollIntoView({ block: 'center' });
  };

  list.addEventListener('click', (event) => {
    const row = (event.target as Element).closest('li');
    if (!row) return;
    const turn = [...list.children].indexOf(row) + 1;
    // The table is as it was after the last turn. So a click on that one only marks its cards, see clues.ts.
    if (turn === list.children.length) return look();
    event.stopPropagation();
    look(turn === past ? undefined : turn);
  });
  // Elsewhere, a click takes the marks off the cards of the turn, see clues.ts.
  bar.addEventListener('click', (event) => event.stopPropagation());
  back.addEventListener('click', () => look(past! - 1));
  on.addEventListener('click', () => look(past! + 1));
  leave.addEventListener('click', () => look());
  addEventListener('keydown', ({ key }) => {
    // Escape also closes the rules, say.
    if (key === 'Escape' && past !== undefined && !document.querySelector('dialog:modal')) look();
  });
  laid.subscribe(update);
  update();
}
