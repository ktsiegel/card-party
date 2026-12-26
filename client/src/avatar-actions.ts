// The buttons that make your animal act. index.html has their panel, and style.css their style.

import type { Connection } from './connection.ts';
import { element } from './element.ts';
import { type AvatarAction, avatarActionSchema } from './messages.ts';

const LABELS: Record<AvatarAction, string> = {
  nope: 'Nope',
  yay: 'Yay',
  golf: 'Golf',
  sob: 'Sob',
  wave: 'Wave',
  hmm: 'Hmm',
  floss: 'Floss',
  angry: 'Angry',
  sweat: 'Sweat',
  // Where there is little room, it breaks in two at the invisible space.
  facepalm: 'Face\u200bpalm',
  gangnam: 'Gangnam Style',
  spin: 'Spin',
  macarena: 'Macarena',
  twerk: 'Twerk',
};
/** These are in a list of their own, behind one button. */
export const DANCES: readonly AvatarAction[] = ['floss', 'gangnam', 'spin', 'macarena', 'twerk'];
/** In milliseconds. Of any faster ones, the server passes on only a few. */
const TOO_SOON = 1000;
/** Players with these names swing a golf club now and then, whether they want to or not. */
const GOLFERS = /\b(varun|vkg)\b/i;
/** In milliseconds. */
const TEE_TIME = 2 * 60 * 1000;

/** A button for each action, for a panel in the game or in the lobby. The last one opens the list of dances. */
export function makeMoveButtons(connection: Pick<Connection, 'send'>): HTMLElement[] {
  let last = -Infinity;
  const make = (action: AvatarAction): HTMLElement => {
    const button = element('button', LABELS[action]);
    button.setAttribute('type', 'button');
    button.addEventListener('click', () => {
      const now = performance.now();
      if (now - last >= TOO_SOON && connection.send({ type: 'avatarAction', action })) last = now;
    });
    return button;
  };

  const opener = element('button', 'Dance');
  opener.setAttribute('type', 'button');
  const list = element('div', ...DANCES.map(make));
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Dances');
  const dances = element('span', opener, list);
  dances.className = 'dances';
  const open = (on: boolean): void => {
    list.hidden = !on;
    opener.setAttribute('aria-expanded', `${on}`);
  };
  open(false);
  opener.addEventListener('click', () => open(!!list.hidden));
  // Out of the way again, to see the dance.
  list.addEventListener('click', ({ target }) => target !== list && open(false));
  dances.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || list.hidden) return;
    event.stopPropagation(); // It would also end looking back at a turn.
    open(false);
    opener.focus();
  });
  addEventListener('pointerdown', ({ target }) => !dances.contains(target as Node) && open(false));
  return [...avatarActionSchema.options.filter((action) => !DANCES.includes(action)).map(make), dances];
}

/**
 * Lets the player act while there is a game. `act` runs for everyone's actions, also the player's own once the server has
 * passed it on, with their place at the table, clockwise from the player.
 */
export function showAvatarActions(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  panel: HTMLDetailsElement,
  act: (place: number, action: AvatarAction) => void,
): void {
  let handled = connection.view().latest;
  panel.querySelector('div')!.append(...makeMoveButtons(connection));

  const update = (): void => {
    const { game, latest } = connection.view();
    panel.hidden = !game || !!game.watching;
    if (latest === handled) return;
    handled = latest;
    if (game && latest?.type === 'avatarAction') {
      const { length } = game.players;
      act((latest.seat - game.seat + length) % length, latest.action);
    }
  };
  connection.subscribe(update);
  update();

  setInterval(() => {
    const { game } = connection.view();
    game?.players.forEach((name, seat, { length }) => {
      if (GOLFERS.test(name)) act((seat - game.seat + length) % length, 'golf');
    });
  }, TEE_TIME);
}
