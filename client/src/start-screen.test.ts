import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { connect } from './connection.ts';
import type { ErrorCode, ServerMessage } from './messages.ts';
import { readCode, showStartScreen } from './start-screen.ts';

/** The little of the DOM that the screen uses. It has no way to read HTML, so using one fails. */
class FakeElement {
  hidden: boolean;
  value = '';
  textContent = '';
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (event: object) => void>();
  constructor(readonly id: string) {
    this.hidden = ['enter', 'reload', 'stay'].includes(id); // As in index.html.
  }
  set innerHTML(_: string) {
    throw new Error('Names and codes must never be HTML.');
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  addEventListener(type: string, listener: (event: object) => void) {
    this.listeners.set(type, listener);
  }
  focus() {
    focused = this.id;
  }
}

const TOKEN = '0'.repeat(32);
const hello: ServerMessage = { type: 'hello', version: 1 };
const joined: ServerMessage = { type: 'joined', code: 'H7KM2X', token: TOKEN };
const refused = (code: ErrorCode, retryAfterSeconds?: number): ServerMessage => ({ type: 'error', code, retryAfterSeconds });

let focused: string | undefined;
let page: Record<'enter' | 'name' | 'code' | 'create' | 'join' | 'note' | 'reload' | 'stay', FakeElement>;
let screen: { hidden: boolean };
let notMe: () => void;
let socket: { onmessage(event: { data: string }): void; onclose(): void };
let sent: object[];
const stored = new Map<string, string>();
const address = { hash: '', pathname: '/', reload: vi.fn(), replace: (hash: string) => openLink(hash) };
const say = (message: ServerMessage) => socket.onmessage({ data: JSON.stringify(message) });

/** Opens the site. The server hasn't said anything yet. */
function open(hash = '') {
  address.hash = hash;
  focused = undefined;
  const ids = ['enter', 'name', 'code', 'create', 'join', 'note', 'reload', 'stay'] as const;
  page = Object.fromEntries(ids.map((id) => [id, new FakeElement(id)])) as typeof page;
  const connection = connect('wss://hanabi.test/socket');
  const found = { hidden: false, querySelector: (id: string) => page[id.slice(1) as keyof typeof page] };
  screen = found;
  notMe = showStartScreen(connection, found as never);
  return connection;
}
const create = () => page.create.listeners.get('click')!({});
const join = () => {
  const preventDefault = vi.fn();
  page.enter.listeners.get('submit')!({ preventDefault });
  expect(preventDefault).toHaveBeenCalled(); // Otherwise the page loads again.
};
const openLink = (hash: string) => {
  address.hash = hash;
  window.dispatchEvent(new Event('hashchange'));
};
const busy = () => [page.create, page.join].map((button) => button.attributes.get('aria-disabled'));
const invalid = () => (['name', 'code'] as const).filter((id) => page[id].attributes.get('aria-invalid') === 'true');

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', address);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('history', { replaceState: () => (address.hash = '') });
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('WebSocket', class {
    static readonly OPEN = 1;
    readyState = 1;
    onmessage() {}
    onclose() {}
    constructor() {
      socket = this;
    }
    send(text: string) {
      sent.push(JSON.parse(text));
    }
    close() {}
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('creating a room asks for a name first, and remembers it', () => {
  open();
  expect(page.enter.hidden).toBe(true);
  say(hello);
  expect([page.enter.hidden, focused]).toEqual([false, 'name']);
  create();
  expect([page.note.textContent, invalid(), sent]).toEqual(['Enter your name first.', ['name'], []]);

  page.name.value = ' Ana ';
  create();
  create(); // An impatient second click.
  expect(sent).toEqual([{ type: 'createRoom', name: 'Ana' }]);
  expect([page.note.textContent, busy()]).toEqual(['Creating a room… If this takes long, reload the page.', ['true', 'true']]);
  say(joined);
  expect(screen.hidden).toBe(true);

  stored.delete('hanabi-seat-token');
  open();
  say(hello);
  expect([page.name.value, focused]).toEqual(['Ana', undefined]);
});

test('a phone gets no focus before the tap that brings up its keyboard', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  open();
  say(hello);
  create();
  expect([page.enter.hidden, invalid(), focused]).toEqual([false, ['name'], undefined]);
});

test('a link fills in the code, also in a page that is already open', () => {
  open('#H7KM2X');
  say(hello);
  expect(page.code.value).toBe('H7KM2X');
  join();
  expect([page.note.textContent, sent]).toEqual(['Enter your name first.', []]);
  openLink('#abcdef');
  expect([page.code.value, page.note.textContent, invalid()]).toEqual(['ABCDEF', '', []]);
  openLink('#<b>call me</b>');
  expect(page.code.value).toBe('ABCDEF');
  page.name.value = 'Ana';
  join();
  openLink('#abcdef');
  expect(page.note.textContent).toContain('Joining');
  expect(sent).toEqual([{ type: 'joinRoom', code: 'ABCDEF', name: 'Ana' }]);
  say(joined);
  expect(address.hash).toBe('');
});

test('codes can be typed loosely, and bad ones are not sent', () => {
  expect(['h7k m2x ', 'H7K-M2X', 'https://hanabi.test/#H7KM2X', ''].map(readCode)).toEqual(['H7KM2X', 'H7KM2X', 'H7KM2X', '']);
  open();
  say(hello);
  page.name.value = 'Ana';
  for (const [code, message] of [['', 'Enter your friend’s'], ['H7KM2', '6 letters'], ['H7KM20', 'never 0']] as const) {
    page.code.value = code;
    join();
    expect(page.note.textContent).toContain(message);
    expect([invalid(), focused, sent]).toEqual([['code'], 'code', []]);
  }
});

test('bad names are not sent', () => {
  open();
  say(hello);
  for (const [name, message] of [['   ', 'first'], ['Bartholomew the 3rd', '12 characters'], ['A\u200bna', 'letters and numbers']] as const) {
    page.name.value = name;
    create();
    expect(page.note.textContent).toContain(message);
    expect([invalid(), sent]).toEqual([['name'], []]);
  }
});

test.for<[ErrorCode, string, string[]]>([
  ['nameTaken', 'already has this name', ['name']],
  ['wrongCode', 'No room has that code', ['code']],
  ['roomFull', 'is full', ['code']],
  ['gameAlreadyStarted', 'already started', ['code']],
  ['serverError', 'Something went wrong', []],
])('%s is explained, and the same refusal twice is too', ([code, message, fields]) => {
  open('#H7KM2X');
  say(hello);
  page.name.value = 'Ana';
  for (const _ of [1, 2]) {
    join();
    expect([page.note.textContent, invalid()]).toEqual(['Joining the room… If this takes long, reload the page.', []]);
    say(refused(code));
    expect(page.note.textContent).toContain(message);
    expect([invalid(), busy()]).toEqual([fields, ['false', 'false']]);
  }
  expect(sent).toHaveLength(2);
});

test('too many tries says how long to wait', () => {
  open('#H7KM2X');
  say(hello);
  page.name.value = 'Ana';
  for (const [seconds, wait] of [[1, '1 second,'], [45, '45 seconds,'], [121, '3 minutes,']] as const) {
    join();
    say(refused('tooManyAttempts', seconds));
    expect(page.note.textContent).toContain(`Wait ${wait}`);
  }
});

test('a browser with a seat goes back to it, and gets the form only if the seat is gone', () => {
  stored.set('hanabi-seat-token', TOKEN);
  open();
  say(hello);
  expect(page.enter.hidden).toBe(true);
  say(joined);
  expect(screen.hidden).toBe(true);

  open();
  say(hello);
  say(refused('seatNotFound'));
  expect([screen.hidden, page.enter.hidden]).toEqual([false, false]);
  expect(page.note.textContent).toContain('no longer have a seat');
});

test('someone who is removed can press Join to come back', () => {
  open();
  say(hello);
  page.name.value = 'Ana';
  create();
  say(joined);
  say({ type: 'error', code: 'removed' });
  expect([screen.hidden, page.enter.hidden, page.note.textContent]).toEqual([false, false, 'The host removed you from the room. To come back, press Join.']);
  join();
  expect(sent.at(-1)).toEqual({ type: 'joinRoom', code: 'H7KM2X', name: 'Ana' });
});

test('“that’s not me” asks for another name', () => {
  stored.set('hanabi-seat-token', TOKEN).set('hanabi-name', 'Ana');
  open('#H7KM2X');
  say(hello);
  say(joined);
  expect(screen.hidden).toBe(true); // The link is to the same room.
  notMe();
  say(hello);
  expect([screen.hidden, page.enter.hidden, page.note.textContent]).toEqual([false, false, '']);
  expect([page.name.value, focused, page.code.value, stored.has('hanabi-seat-token')]).toEqual(['', 'name', 'H7KM2X', false]);
});

test('a link to another room asks before giving up the seat', () => {
  const room: ServerMessage = { type: 'room', seat: 0, players: [{ name: 'Ana', avatar: 'fox', connected: true, holdsSeat: true }], host: 0, variant: 'r-y-g-b-p', setting: 'nightLake' };
  stored.set('hanabi-seat-token', TOKEN).set('hanabi-name', 'Ana');
  open('#ABCDEF');
  say(hello);
  say(joined);
  sent = [];
  expect([screen.hidden, page.enter.hidden, page.code.value]).toEqual([false, false, 'ABCDEF']);
  expect(page.note.textContent).toContain('give up your place in room H7KM2X');
  page.stay.listeners.get('click')!({});
  expect([screen.hidden, sent]).toEqual([true, []]);

  openLink('#ABCDEF');
  expect([screen.hidden, page.stay.hidden]).toEqual([false, false]);
  join();
  say(room); // News from the old room isn't the answer.
  expect(page.note.textContent).toContain('Joining');
  say(refused('roomFull'));
  expect(page.note.textContent).toContain('is full');
  join();
  say({ ...joined, code: 'ABCDEF' } as ServerMessage);
  expect([screen.hidden, address.hash]).toEqual([true, '']);
  expect(sent).toEqual(Array(2).fill({ type: 'joinRoom', code: 'ABCDEF', name: 'Ana' }));
});

test('a dropped connection keeps what was typed, and asks to try again', () => {
  open();
  say(hello);
  page.name.value = 'Ana';
  create();
  say(refused('serverFull')); // Must not come back after the drop.
  create();
  socket.onclose();
  expect([page.enter.hidden, busy()]).toEqual([false, ['true', 'true']]);
  expect(page.note.textContent).toContain('Connecting…');
  create();
  vi.advanceTimersToNextTimer();
  socket.onclose(); // The first retry fails too.
  vi.advanceTimersToNextTimer();
  say(hello);
  expect(page.note.textContent).toContain('connection dropped');
  expect(page.note.textContent).toContain('If your name is taken, wait a minute');
  expect([page.name.value, busy(), sent.length]).toEqual(['Ana', ['false', 'false'], 2]);

  // Nothing was waiting this time.
  socket.onclose();
  vi.advanceTimersToNextTimer();
  say(hello);
  expect([page.note.textContent, busy()]).toEqual(['', ['false', 'false']]);
});

test('a page that can’t go on offers a reload', () => {
  open();
  say(hello);
  say(refused('openedElsewhere'));
  expect([page.enter.hidden, page.reload.hidden]).toEqual([true, false]);
  expect(page.note.textContent).toContain('another tab');
  page.reload.listeners.get('click')!({});
  expect(address.reload).toHaveBeenCalled();
});
