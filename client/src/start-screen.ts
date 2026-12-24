// The first screen: your name, then a new room or a friend's. index.html has its elements, and style.css its style.

import { type Connection, useStorage, type View } from './connection.ts';
import { type ErrorCode, nameSchema, roomCodeSchema, type ServerMessage } from './messages.ts';

export const NAME_KEY = 'hanabi-name';

/** After these, only a reload helps. */
const STOPPED: Partial<Record<View['status'], string>> = {
  openedElsewhere: 'You opened this game in another tab or window. Go on there, or reload to play here.',
  outdated: 'This page is out of date. Reload to get the new one.',
};

/** Which field to correct, if any, and what to say. */
const PROBLEMS: Partial<Record<ErrorCode, ['name' | 'code' | undefined, string]>> = {
  invalidName: ['name', 'Some characters in that name don’t work here. Try only letters and numbers.'],
  nameTaken: ['name', 'Someone in that room already has this name. Choose another.'],
  wrongCode: ['code', 'No room has that code. Check it, or ask your friend for it again.'],
  roomFull: ['code', 'That room is full. Join another, or create your own.'],
  gameAlreadyStarted: ['code', 'That game has already started. Join another room, or create your own.'],
  serverFull: [undefined, 'There are too many rooms right now. Try again in a few minutes.'],
  removed: [undefined, 'The host removed you from the room. To come back, press Join.'],
  seatNotFound: [undefined, 'You no longer have a seat in your last room. Create a room, or join one.'],
};

/** The page has stopped trying, and this screen says why. */
export const isStopped = ({ status }: View): boolean => status in STOPPED;

/**
 * Reads the code from what someone typed, a whole invite link, or `location.hash`. An invite link is
 * the site's address with `#` and the code: browsers never send that part to any server.
 */
export function readCode(text: string): string {
  return text.replace(/^.*#/, '').replace(/[\s-]/g, '').toUpperCase();
}

/** The room of the link that this page was opened with, if it isn't the room that the player is in. */
export function linkedRoom({ code }: View): string | undefined {
  const linked = readCode(location.hash);
  return linked !== code && roomCodeSchema.safeParse(linked).success ? linked : undefined;
}

/**
 * Shows the screen whenever this browser has no seat, or was opened with a link to another room.
 * That can also be an old link, after the browser's Back button, so only the player's press on
 * "Join" or "Create a room" gives up the seat they have.
 *
 * Returns a function for "that's not me". It gives up the seat, and asks for another name.
 */
export function showStartScreen(connection: Connection, screen: HTMLElement): () => void {
  const find = <E extends HTMLElement>(id: string) => screen.querySelector<E>(`#${id}`)!;
  const [form, note, reload, stay] = [find<HTMLFormElement>('enter'), find('note'), find('reload'), find('stay')];
  const fields = { name: find<HTMLInputElement>('name'), code: find<HTMLInputElement>('code') };
  const buttons = [find('create'), find('join')];
  let handled: View['latest'];
  /** The room before the last update. */
  let room = connection.view().code;
  /** The server hasn't answered yet. */
  let waiting = false;
  /** The connection dropped while waiting. */
  let unanswered = false;

  /** Not on a phone: only a tap brings up the keyboard there, and may not if the field has the focus already. */
  function focus(field: 'name' | 'code'): void {
    if (!matchMedia('(pointer: coarse)').matches) {
      fields[field].focus();
    }
  }

  function say(text: string, field?: 'name' | 'code'): void {
    note.textContent = text;
    fields.name.setAttribute('aria-invalid', `${field === 'name'}`);
    fields.code.setAttribute('aria-invalid', `${field === 'code'}`);
    if (field) {
      focus(field);
    }
    // Not `disabled`, which would lose the keyboard's place.
    const busy = waiting || connection.view().status !== 'connected';
    buttons.forEach((button) => button.setAttribute('aria-disabled', `${busy}`));
  }

  function update(): void {
    const { status, code, latest } = connection.view();
    const error = latest !== handled && latest?.type === 'error' ? latest : undefined;
    handled = latest;
    if (waiting && code !== room) {
      waiting = false;
      history.replaceState(null, '', location.pathname); // The link has done its work.
    }
    if (error?.code === 'removed' && room) {
      fields.code.value = room;
    }
    room = code;
    const stopped = STOPPED[status];
    const visiting = !!code && !!linkedRoom(connection.view());
    reload.hidden = !stopped;
    // The lobby or the game is there instead.
    screen.hidden = !stopped && !!code && !visiting;
    stay.hidden = !!stopped || !visiting;
    stay.textContent = `Go back to room ${code}`;
    // Someone with a seat goes back to it, so the form first waits for a connection without one.
    const hidden = !!stopped || screen.hidden || (form.hidden && status !== 'connected');
    const appears = form.hidden && !hidden;
    form.hidden = hidden;

    if (stopped) {
      say(stopped);
    } else if (status === 'connecting') {
      unanswered ||= waiting;
      waiting = false;
      say('Connecting… If this takes long, check your internet connection.');
    } else if (!waiting || error) {
      waiting = false;
      const [field, problem] = error ? problemWith(error) : [];
      const dropped = unanswered && 'The connection dropped. Try again. If your name is taken, wait a minute.';
      say(problem ?? (dropped || (visiting ? `If you join or create a room, you give up your place in room ${code}.` : '')), field);
      unanswered = false;
      if (appears && !fields.name.value) {
        focus('name');
      }
    }
  }

  /** Unlike `replaceState`, this tells the lobby too, with `hashchange`. */
  function goBack(): void {
    location.replace('#');
  }

  function enter(joining: boolean): void {
    if (waiting || connection.view().status !== 'connected') {
      return;
    }
    const name = fields.name.value.trim();
    const code = readCode(fields.code.value);
    if (!name) {
      return say('Enter your name first.', 'name');
    }
    if ([...name].length > 12) {
      return say('That name is too long. Use up to 12 characters.', 'name');
    }
    if (!nameSchema.safeParse(name).success) {
      return say(PROBLEMS.invalidName![1], 'name');
    }
    if (joining && !code) {
      return say('Enter your friend’s room code, or create a room.', 'code');
    }
    if (joining && !roomCodeSchema.safeParse(code).success) {
      return say('A room code has 6 letters and numbers, but never 0, 1, I, L or O. Check yours.', 'code');
    }
    if (joining && code === connection.view().code) {
      return goBack(); // They are in that room already.
    }
    useStorage((storage) => storage.setItem(NAME_KEY, name));
    waiting = true;
    // If this can't be sent, the connection is closing, and `update` soon says so.
    connection.send(joining ? { type: 'joinRoom', code, name } : { type: 'createRoom', name });
    say(`${joining ? 'Joining the' : 'Creating a'} room… If this takes long, reload the page.`);
  }

  const useLink = () => {
    const linked = linkedRoom(connection.view());
    if (linked) {
      fields.code.value = linked;
    }
    update();
  };
  useLink();
  // Opening a link in a tab that already shows the site doesn't load the page again.
  window.addEventListener('hashchange', useLink);
  fields.name.value = useStorage((storage) => storage.getItem(NAME_KEY)) ?? '';
  // The Enter key always means joining, so nobody creates a room by accident.
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    enter(true);
  });
  find('create').addEventListener('click', () => enter(false));
  reload.addEventListener('click', () => location.reload());
  stay.addEventListener('click', goBack);
  connection.subscribe(update);
  return () => {
    fields.name.value = '';
    connection.forgetSeat();
  };
}

function problemWith(error: Extract<ServerMessage, { type: 'error' }>): ['name' | 'code' | undefined, string] {
  if (error.code === 'tooManyAttempts') {
    const seconds = error.retryAfterSeconds ?? 60;
    const wait = seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} second${seconds === 1 ? '' : 's'}`;
    return [undefined, `Too many tries. Wait ${wait}, then try again.`];
  }
  return PROBLEMS[error.code] ?? [undefined, 'Something went wrong. Try again.'];
}
