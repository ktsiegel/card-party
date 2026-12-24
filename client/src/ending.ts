// How the game ended, and the score, over the picture. index.html has the elements and style.

import { MAX_STRIKES } from '@hanabi-live/game';
import type { Connection, Game } from './connection.ts';

/**
 * Shows the end of the current game, and hides it when a new one starts or there is none. `leave`
 * runs when the player presses "Back to start".
 *
 * It only reads the view. To let an animation finish first, pass a view that changes later.
 */
export function showEnding(
  connection: Pick<Connection, 'view' | 'subscribe'>,
  dialog: HTMLDialogElement,
  leave: () => void,
): void {
  const find = (selector: string) => dialog.querySelector<HTMLElement>(selector)!;
  const [how, score, best, note] = [find('h2'), find('b'), find('span'), find('#ending-note')];
  let shown: Game | undefined;
  const update = () => {
    const { game } = connection.view();
    if (game === shown) {
      return;
    }
    shown = game;
    const ending = game && describe(game);
    if (!ending) {
      dialog.close();
      return;
    }
    how.textContent = ending.how;
    score.textContent = ending.score;
    best.textContent = ` of ${game.variant.maxScore}`;
    note.textContent = ending.note ?? '';
    // Focuses the heading, so that a screen reader reads it all. That would take Escape away from someone who is reading the
    // rules, so it waits until they are done.
    const show = () => void (shown === game && dialog.show());
    const reading = document.querySelector('dialog:modal');
    if (reading) reading.addEventListener('close', show, { once: true });
    else show();
  };
  find('button').addEventListener('click', leave);
  connection.subscribe(update);
  update();
}

/**
 * How many wrong cards the players know of. "Throw It in a Hole" hides each of them until the third ends the game, so
 * `state.strikes` stays empty there.
 */
export const strikesOf = ({ state }: Game): number =>
  state.log.some((entry) => entry.type === 'gameOver' && entry.endCondition === 'strikeout') ? MAX_STRIKES : state.strikes.length;

/**
 * Whether the game is over with the highest score of its variant. Never in "Throw It in a Hole", where nobody is told which
 * plays failed.
 */
export const isWon = ({ state, variant }: Game): boolean =>
  !variant.throwItInAHole &&
  state.log.some((entry) => entry.type === 'gameOver' && entry.endCondition === 'normal' && entry.score === variant.maxScore);

/** Undefined until the game is over. */
function describe(game: Game): { how: string; score: string; note?: string } | undefined {
  const { state, variant } = game;
  const over = state.log.find((entry) => entry.type === 'gameOver');
  if (!over) {
    return undefined;
  }
  const score = `${over.score}`;
  if (over.endCondition === 'strikeout') {
    return { how: 'The bomb blew up', score, note: 'Three strikes, so the score is zero.' };
  }
  if (over.endCondition !== 'normal') {
    // Our server has no clocks, votes or "All or Nothing", so it never sends these.
    return { how: 'The game ended early', score, note: 'A game that ends early scores zero.' };
  }
  // The game can also end before the last turn, once nobody can score any more.
  const { turnNum, endTurnNum } = state.turn;
  const how = turnNum === endTurnNum ? 'The deck ran out' : 'No more points were possible';
  if (variant.throwItInAHole) {
    // The server doesn't say which plays failed, and the rules count each one as a point.
    const most = Math.min(over.score, variant.maxScore);
    return { how, score: `Up to ${most}`, note: 'This variant hides failed plays, so the exact score isn’t shown.' };
  }
  return { how: isWon(game) ? 'A perfect score' : how, score };
}
