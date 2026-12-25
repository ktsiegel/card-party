// The extra moves in the snow. One is a button, then whom to throw at, who can also be picked in the picture. The other is to
// duck. style.css has their style.

import type { Connection } from './connection.ts';
import { element, isolate } from './element.ts';
import type { ClientMessage } from './messages.ts';

type Seat = Extract<ClientMessage, { type: 'snowball' }>['to'];

/** In milliseconds. Of any faster ones, the server passes on only a few. */
const TOO_SOON = 1000;
/** How near a finger has to come to a name, in CSS pixels. */
const REACH = 22;
/** How many of the last buttons the duck lies over. */
const COVERED = 3;

/** The players in the picture, by their seats. */
interface People {
  /** Whose animal or name is at a point of the page, no further off than `reach`. */
  at(x: number, y: number, reach: number): number | undefined;
  /** Marks a player's name, or nobody's. */
  highlight(seat: number | undefined): void;
}

/**
 * Adds a snowball and a duck to the panel with the moves, while there is a game in the snow. `thrown` and `ducked` run for
 * everyone's, also the player's own once the server has passed it on, with their places at the table, clockwise from the
 * player. The duck is only there for as long as `warn` says that something comes at the player. It lies over the last few
 * moves, as a phone has no room for another word, and so that no other button moves away from under a finger.
 */
export function showSnowball(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  panel: HTMLDetailsElement,
  canvas: HTMLElement,
  people: People,
  thrown: (place: number, to: number) => void,
  ducked: (place: number) => void,
): { warn(coming: boolean): void } {
  // Only a picture of one. Its name is for those who can't see that.
  const button = element('button') as HTMLButtonElement;
  button.type = 'button';
  button.className = 'snowball';
  button.setAttribute('aria-label', 'Throw a snowball');
  const duck = element('button', 'Duck!') as HTMLButtonElement;
  duck.type = 'button';
  duck.className = 'duck';
  button.hidden = duck.hidden = true;
  const row = panel.querySelector('div')!;
  row.append(button);
  const targets = element('div');
  targets.className = 'targets';
  targets.setAttribute('role', 'group');
  targets.setAttribute('aria-label', 'Throw a snowball at');
  targets.hidden = true;
  panel.append(targets, duck);

  let handled = connection.view().latest;
  /** The game in which a player is being picked. */
  let picking: number | undefined;
  let last = -Infinity;
  let lastDuck = -Infinity;
  duck.addEventListener('click', () => {
    const now = performance.now();
    if (now - lastDuck < TOO_SOON || !connection.send({ type: 'duck' })) return;
    lastDuck = now;
    // It stays until the danger is over, or a second tap would reach what is under it.
    duck.disabled = true;
  });

  /** Everyone else, clockwise from the player. */
  const others = (): Seat[] => {
    const { game } = connection.view();
    return game ? game.players.map((_, i) => (game.seat + i) % game.players.length).slice(1) as Seat[] : [];
  };

  function stop(): void {
    if (picking === undefined) return;
    picking = undefined;
    const focused = targets.contains(document.activeElement);
    targets.hidden = true;
    panel.classList.remove('aiming');
    canvas.classList.remove('aiming');
    people.highlight(undefined);
    if (focused) button.focus();
  }

  function throwAt(to: Seat): void {
    stop();
    const now = performance.now();
    if (now - last >= TOO_SOON && connection.send({ type: 'snowball', to })) last = now;
  }

  function pick(byKey: boolean): void {
    const { game } = connection.view();
    if (!game) return;
    const seats = others();
    if (seats.length === 1) return throwAt(seats[0]!);
    const names = seats.map((seat) => {
      const name = element('button', isolate(game.players[seat]!)) as HTMLButtonElement;
      name.type = 'button';
      name.addEventListener('click', () => throwAt(seat));
      for (const event of ['pointerenter', 'focus']) name.addEventListener(event, () => people.highlight(seat));
      for (const event of ['pointerleave', 'blur']) name.addEventListener(event, () => people.highlight(undefined));
      return name;
    });
    const cancel = element('button', '×') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.setAttribute('aria-label', 'Don’t throw it');
    cancel.addEventListener('click', stop);
    targets.replaceChildren(...names, cancel);
    picking = game.number;
    targets.hidden = false;
    panel.classList.add('aiming');
    canvas.classList.add('aiming');
    if (byKey) names[0]!.focus();
  }

  button.addEventListener('click', ({ detail }) => pick(detail === 0));
  panel.addEventListener('toggle', () => !panel.open && stop());
  addEventListener('keydown', ({ key }) => key === 'Escape' && stop());
  // Before anything else that a click in the picture does. One beside everyone only ends it.
  canvas.addEventListener('click', (event) => {
    if (picking === undefined) return;
    event.stopImmediatePropagation();
    const to = people.at(event.clientX, event.clientY, (event as PointerEvent).pointerType === 'mouse' ? 0 : REACH);
    if (to !== undefined && (others() as number[]).includes(to)) throwAt(to as Seat);
    else stop();
  }, { capture: true });

  const update = (): void => {
    const { game, room, latest } = connection.view();
    button.hidden = !game || !!game.watching || room?.setting !== 'snow';
    if (button.hidden || game!.number !== picking) stop();
    if (latest === handled) return;
    handled = latest;
    if (!game) return;
    const { length } = game.players;
    const place = (seat: number): number => (seat - game.seat + length) % length;
    if (latest?.type === 'snowball') thrown(place(latest.seat), place(latest.to));
    if (latest?.type === 'duck') ducked(place(latest.seat));
  };
  connection.subscribe(update);
  update();

  let warned = false;
  let wasShut = false;
  return {
    warn(coming) {
      const now = coming && !button.hidden;
      if (now === warned) return;
      warned = now;
      duck.hidden = !now;
      duck.disabled = false;
      if (!now) {
        if (wasShut) panel.open = false;
        return;
      }
      // A closed panel opens for it.
      wasShut = !panel.open;
      panel.open = true;
      const covered = ([...(targets.hidden ? row : targets).children] as HTMLElement[]).slice(targets.hidden ? -COVERED : 0);
      const [first, end] = [covered[0]!, covered.at(-1)!];
      Object.assign(duck.style, {
        left: `${first.offsetLeft}px`,
        top: `${end.offsetTop}px`,
        width: `${end.offsetLeft + end.offsetWidth - first.offsetLeft}px`,
        height: `${end.offsetHeight}px`,
      });
    },
  };
}
