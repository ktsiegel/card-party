// The buttons that make your animal act. index.html has their panel, and style.css their style.

import type { Connection } from './connection.ts';
import { element } from './element.ts';
import { type AvatarAction, avatarActionSchema } from './messages.ts';
import { onlookersOf } from './watching.ts';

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
  curls: 'Alternating curls',
  lunge: 'Backward lunge',
  press: 'Shoulder press',
  deadlift: 'Deadlift',
  squat: 'Sumo squat',
  flex: 'Flex',
};
/** These are in a list of their own, behind one button. */
export const DANCES: readonly AvatarAction[] = ['floss', 'gangnam', 'spin', 'macarena', 'twerk'];
/** These too. In the gym they take the place of the dances. */
export const LIFTS: readonly AvatarAction[] = ['curls', 'lunge', 'press', 'deadlift', 'squat', 'flex'];
/** In milliseconds. Of any faster ones, the server passes on only a few. */
const TOO_SOON = 1000;
/** Players with these names swing a golf club now and then, whether they want to or not. */
const GOLFERS = /\b(varun|vkg)\b/i;
/** In milliseconds. */
const TEE_TIME = 2 * 60 * 1000;

/** A button for each action, for a panel in the game or in the lobby. The last two open the lists of dances and of lifts, of which one shows. */
export function makeMoveButtons(connection: Pick<Connection, 'view' | 'subscribe' | 'send'>): HTMLElement[] {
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

  /** A button that opens a list of its own above it. */
  const makeList = (name: string, label: string, actions: readonly AvatarAction[]): { group: HTMLElement; open(on: boolean): void } => {
    const opener = element('button', name);
    opener.setAttribute('type', 'button');
    const list = element('div', ...actions.map(make));
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', label);
    const group = element('span', opener, list);
    group.className = 'more-moves';
    const open = (on: boolean): void => {
      list.hidden = !on;
      opener.setAttribute('aria-expanded', `${on}`);
    };
    open(false);
    opener.addEventListener('click', () => open(!!list.hidden));
    // Out of the way again, to see the move.
    list.addEventListener('click', ({ target }) => target !== list && open(false));
    group.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || list.hidden) return;
      event.stopPropagation(); // It would also end looking back at a turn.
      open(false);
      opener.focus();
    });
    addEventListener('pointerdown', ({ target }) => !group.contains(target as Node) && open(false));
    return { group, open };
  };
  const dances = makeList('Dance', 'Dances', DANCES);
  const lifts = makeList('Lift', 'Lifts', LIFTS);
  const update = (): void => {
    const gym = connection.view().room?.setting === 'gym';
    for (const [{ group, open }, on] of [[dances, !gym], [lifts, gym]] as const) {
      if (group.hidden === !on) continue;
      group.hidden = !on;
      open(false);
    }
  };
  connection.subscribe(update);
  update();
  return [...avatarActionSchema.options.filter((action) => !DANCES.includes(action) && !LIFTS.includes(action)).map(make), dances.group, lifts.group];
}

/**
 * Lets the player act while there is a game, and also someone who watches, once they have an animal. `act` runs for everyone's
 * actions, also one's own once the server has passed it on, with their place at the table, clockwise from the player. Those who
 * watch come after the players, as in `onlookersOf`.
 */
export function showAvatarActions(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  panel: HTMLDetailsElement,
  act: (place: number, action: AvatarAction) => void,
): void {
  let handled = connection.view().latest;
  panel.querySelector('div')!.append(...makeMoveButtons(connection));

  const update = (): void => {
    const { game, room, latest } = connection.view();
    panel.hidden = !game || (!!game.watching && !room?.watchers[room.watcher ?? -1]?.avatar);
    if (latest === handled) return;
    handled = latest;
    if (game && latest?.type === 'avatarAction') {
      const { length } = game.players;
      act((latest.seat - game.seat + length) % length, latest.action);
    }
    if (game && latest?.type === 'watcherAction') {
      const place = onlookersOf(room).findIndex(({ name }) => name === latest.name);
      if (place >= 0) act(game.players.length + place, latest.action);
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
