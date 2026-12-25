import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import examples from '../../messages/examples.json';
import { connect } from './connection.ts';
import { showLobby } from './lobby.ts';
import { clientMessageSchema, type ServerMessage } from './messages.ts';
import { VARIANT_GROUPS } from './variants.ts';

/** The little of the DOM that the lobby uses. It has no way to read HTML, so using one fails. */
class FakeElement {
  hidden = false;
  className = '';
  value = '';
  open = false;
  readonly dataset = {};
  readonly style = { setProperty: vi.fn() };
  readonly attributes = new Map<string, string>();
  children: (FakeElement | string)[] = [];
  click = () => {};
  readonly focus = vi.fn();
  readonly select = vi.fn();
  scrollTop = 0;
  readonly scrollIntoView = vi.fn();
  set innerHTML(_: string) {
    throw new Error('Names must never be HTML.');
  }
  get textContent(): string {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join(' ').trim();
  }
  set textContent(text: string) {
    this.children = [text];
  }
  append(...children: (FakeElement | string)[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: (FakeElement | string)[]) {
    this.children = children;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(_: string, listener: () => void) {
    this.click = listener;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
}

type Room = Extract<ServerMessage, { type: 'room' }>;
const joined: ServerMessage = { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) };
const ana = { name: 'Ana', avatar: 'fox', connected: true, holdsSeat: true } as const;
const ben = { name: '<b>Ben</b>', avatar: 'bear', connected: true, holdsSeat: true } as const;
const cleo = { name: 'Cleo', avatar: 'dog', connected: false, holdsSeat: true };
const room = (seat: number | undefined, players: object[], host = 0, watchers: string[] = []) =>
  ({ type: 'room', seat, players, watchers, host, variant: 'r-y-g-b-p', setting: 'nightLake' }) as Room;

let parts: Map<string, FakeElement>;
let lobby: FakeElement;
let socket: { onmessage(event: { data: string }): void; onclose(): void };
let sent: object[];
let token: string | null;
const address = { hash: '', origin: 'https://hanabi.test', pathname: '/' };
const startOver = vi.fn();
const part = (selector: string) => parts.get(selector)!;
const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
/** What a screen reader says for each place: the name of the animal's picture, and then the text. */
const seats = () =>
  (part('#seats').children as FakeElement[]).map((seat) => {
    const [picture] = (seat.children[0] as FakeElement).children as FakeElement[];
    return `${picture?.getAttribute('aria-label') ?? ''} ${(seat.children[1] as FakeElement).textContent}`.trim().replace(/\s+/g, ' ');
  });
const animal = (label: string) =>
  (part('#animals div').children as FakeElement[]).find((button) => button.attributes.get('aria-label') === label)!;

/** Opens the page, and enters a room unless this browser has a seat already. */
function open(first: Room) {
  parts = new Map();
  lobby = new FakeElement();
  lobby.hidden = true; // As in index.html.
  const querySelector = (selector: string) => parts.get(selector) ?? parts.set(selector, new FakeElement()).get(selector);
  showLobby(connect('wss://hanabi.test/socket'), Object.assign(lobby, { querySelector }) as never, startOver);
  say({ type: 'hello', version: 1 }, joined, first);
  sent = [];
}

beforeEach(() => {
  vi.useFakeTimers();
  token = null;
  address.hash = '';
  vi.stubGlobal('localStorage', { getItem: () => token, setItem() {}, removeItem() {} });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', address);
  vi.stubGlobal('navigator', {}); // Has no clipboard, as on a page without https.
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: () => new FakeElement() });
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
  sent = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('shows who is in, and changes as they come and go', () => {
  open(room(0, [ana]));
  expect([lobby.hidden, part('h1 b').textContent]).toEqual([false, 'H7KM2X']);
  expect(part('h1').focus).toHaveBeenCalledOnce();
  expect(seats()).toEqual(['Fox Ana You, Host', 'Open', 'Open', 'Open', 'Open']);
  // The last picture of the ten.
  expect((animal('Cow').children[0] as FakeElement).style.setProperty).toHaveBeenCalledWith('--nth', '9');
  const [first] = (part('#seats').children[0] as FakeElement).children;
  say(room(0, [ana, ben, cleo]));
  expect(seats()).toEqual(['Fox Ana You, Host', 'Bear <b>Ben</b>', 'Dog Cleo Away', 'Open', 'Open']);
  // Otherwise a screen reader would read out everyone each time.
  expect((part('#seats').children[0] as FakeElement).children[0]).toBe(first);
  expect(part('h1').focus).toHaveBeenCalledOnce();
});

test('everyone with a place has the moves for their animal', () => {
  open(room(0, [ana, ben]));
  const [nope] = part('#lobby-moves div').children as FakeElement[];
  nope!.click();
  expect(sent).toEqual([{ type: 'avatarAction', action: 'nope' }]);
  expect(part('#lobby-moves').hidden).toBe(false);
  say(room(undefined, [ana, ben], 0, ['Eve']));
  expect(part('#lobby-moves').hidden).toBe(true);
});

test('a hat and a shirt can be picked in a pop-up, and everyone sees them', () => {
  open(room(0, [ana, { ...ben, hat: 'topHat', shirt: 'aloha' }]));
  expect(seats()[1]).toBe('Bear, Top hat, Aloha shirt <b>Ben</b>');
  const item = (kind: 'hats' | 'shirts', name: string) => (part(`#${kind} div`).children as FakeElement[]).find((button) => button.textContent === name)!;
  const pressed = (kind: 'hats' | 'shirts') =>
    (part(`#${kind} div`).children as FakeElement[]).filter((button) => button.attributes.get('aria-pressed') === 'true').map((button) => button.textContent);
  part('#customize').click();
  expect(part('#outfit').open).toBe(true);
  expect([pressed('hats'), pressed('shirts')]).toEqual([['None'], ['None']]);

  // The second choice comes before the server has answered the first one.
  item('hats', 'Crown').click();
  item('shirts', 'Hoodie').click();
  expect(sent).toEqual([{ type: 'chooseOutfit', hat: 'crown' }, { type: 'chooseOutfit', hat: 'crown', shirt: 'hoodie' }]);
  say(room(0, [{ ...ana, hat: 'crown', shirt: 'hoodie' }, ben]));
  expect([pressed('hats'), pressed('shirts')]).toEqual([['Crown'], ['Hoodie']]);
  expect(seats()[0]).toBe('Fox, Crown, Hoodie Ana You, Host');

  sent = [];
  item('hats', 'None').click();
  expect(sent).toEqual([{ type: 'chooseOutfit', shirt: 'hoodie' }]);
  part('#outfit-close').click();
  expect(part('#outfit').open).toBe(false);

  // Someone who watches has no animal.
  part('#customize').click();
  say(room(undefined, [ana, ben], 0, ['Eve']));
  expect(part('#outfit').open).toBe(false);
});

test('only a free animal can be picked', () => {
  open(room(0, [ana, ben]));
  animal('Bear, taken by <b>Ben</b>').click();
  expect(sent).toEqual([]);
  animal('T. Rex').click();
  expect(sent).toEqual([{ type: 'chooseAvatar', avatar: 'tRex' }]);
  expect(animal('Fox').attributes.get('aria-pressed')).toBe('true');

  // Two players press the same one, and the news of it comes late.
  say({ type: 'error', code: 'avatarTaken' });
  expect(part('#waiting').textContent).toContain('just took that animal');
  say(room(0, [ana, { ...ben, avatar: 'tRex' }]));
  expect(part('#waiting').textContent).toBe('');
});

test('only the host can start, and not alone', () => {
  open(room(1, [ana, ben]));
  expect([part('#begin').hidden, part('#waiting').textContent]).toEqual([true, 'Waiting for Ana to start']);
  // The host left, so Ben is the host now.
  say(room(0, [ben]));
  expect([part('#begin').hidden, part('#waiting').textContent]).toEqual([false, 'You need at least one friend here.']);
  part('#begin').click();
  expect(sent).toEqual([]);
  say(room(0, [ben, ana]));
  part('#begin').click();
  expect(sent).toEqual([{ type: 'startGame' }]);
});

test('the host can remove the others, one press at a time', () => {
  open(room(0, [ana, ben, cleo]));
  const buttons = () =>
    (part('#seats').children as FakeElement[]).flatMap((seat) => (seat.children[0] as FakeElement).children.slice(1) as FakeElement[]);
  expect(buttons().map((button) => button.getAttribute('aria-label'))).toEqual(['Remove <b>Ben</b>', 'Remove Cleo']);
  buttons()[0]!.click();
  expect(sent).toEqual([{ type: 'removePlayer', name: '<b>Ben</b>' }]);
  // Cleo is in that place now, where a double press lands.
  say(room(0, [ana, cleo]));
  buttons()[0]!.click();
  expect(sent).toHaveLength(1);
  vi.advanceTimersByTime(1000);
  buttons()[0]!.click();
  expect(sent[1]).toEqual({ type: 'removePlayer', name: 'Cleo' });
  // Nobody else can.
  say(room(1, [ana, ben]));
  expect(buttons()).toEqual([]);
});

test('comes back after a game, without a late message as a problem', () => {
  token = '0'.repeat(32);
  open(room(0, [ana, ben]));
  expect(part('#back').hidden).toBe(false);
  say(examples.server.find(({ type }) => type === 'gameStarted') as ServerMessage);
  say({ type: 'returnedToLobby', seat: 1 }, room(0, [ana, ben]), { type: 'error', code: 'gameNotStarted' });
  expect([lobby.hidden, part('#waiting').textContent, part('#back').hidden]).toEqual([false, '', true]);
});

test('the place of someone who stays away is open', () => {
  open(room(1, [{ ...cleo, holdsSeat: false }, ana], 1));
  expect(seats()).toEqual(['Open', 'Fox Ana You, Host', 'Open', 'Open', 'Open']);
  expect(part('#waiting').textContent).toBe('You need at least one friend here.');
  animal('Dog').click();
  expect(sent).toEqual([{ type: 'chooseAvatar', avatar: 'dog' }]);
  say(room(1, [cleo, ana]));
  expect(seats().slice(0, 2)).toEqual(['Dog Cleo Host, Away', 'Fox Ana You']);
});

test('asks before starting without someone', () => {
  open(room(0, [ana, ben, cleo]));
  part('#begin').click();
  expect([part('#sure').open, part('#sure h2').textContent, sent]).toEqual([true, 'Start while Cleo is away?', []]);
  say(room(0, [ana, { ...ben, connected: false }, cleo]));
  expect(part('#sure h2').textContent).toBe('Start while <b>Ben</b> and Cleo are away?');
  part('#wait').click();
  expect([part('#sure').open, sent]).toEqual([false, []]);
  part('#begin').click();
  part('#anyway').click();
  expect([part('#sure').open, sent]).toEqual([false, [{ type: 'startGame' }]]);

  // Everyone comes back while it asks.
  part('#begin').click();
  say(room(0, [ana, ben]));
  expect(part('#sure').open).toBe(false);

  // Nobody can start now: the connection drops, or someone else becomes the host.
  for (const change of [() => socket.onclose(), () => say(room(0, [ana, ben, cleo], 1))]) {
    open(room(0, [ana, ben, cleo]));
    part('#begin').click();
    expect(part('#sure').open).toBe(true);
    change();
    expect(part('#sure').open).toBe(false);
  }
});

test('says who has no place yet, also to themselves', () => {
  const [dan, eve] = [{ ...ana, name: 'Dan', avatar: 'cow' }, { ...ana, name: 'Eve', avatar: 'penguin' }];
  const five = [ana, ben, cleo, dan, eve];
  open(room(0, five, 0, ['Fay', 'Gus']));
  expect([part('#no-place').hidden, part('#no-place').textContent.replace(/[\u2068\u2069]/g, '')]).toEqual([false, 'Waiting for a place: Fay, Gus']);
  expect(part('#animals').hidden).toBe(false);

  open(room(undefined, five, 0, ['Fay']));
  expect([lobby.hidden, part('#animals').hidden, part('#begin').hidden]).toEqual([false, true, true]);
  expect(part('#waiting').textContent).toContain('All five places are taken');
  say(room(4, [...five.slice(1), { ...ana, name: 'Fay' }]));
  expect([part('#no-place').hidden, part('#animals').hidden]).toEqual([true, false]);
  expect(part('#waiting').textContent).toBe('Waiting for <b>Ben</b> to start');
});

test('makes way for the game', () => {
  open(room(0, [ana, ben]));
  say(examples.server.find(({ type }) => type === 'gameStarted') as ServerMessage);
  expect(lobby.hidden).toBe(true);
});

test('the host picks a variant, and the others see it', () => {
  const variants = VARIANT_GROUPS.flatMap((group) => group.variants);
  expect(variants).toHaveLength(63);
  for (const { recipe, line } of variants) {
    expect(line, recipe).not.toBe('');
    expect(clientMessageSchema.safeParse({ type: 'chooseVariant', variant: recipe }).success).toBe(true);
  }

  open(room(0, [ana, ben]));
  const list = part('#variants');
  const options = () =>
    (part('#variant-list').children as FakeElement[])
      .filter(({ hidden }) => !hidden)
      .flatMap(({ children }) => (children as FakeElement[]).slice(1).filter(({ hidden }) => !hidden));
  const names = () => options().map(({ children }) => (children[0] as FakeElement).textContent);
  expect([part('#rules-title').textContent, part('#variant b').textContent]).toEqual(['Variant', 'No Variant']);
  part('#variant').click();
  expect([list.open, options().length]).toEqual([true, 63]);
  expect(options()[0]!.focus).toHaveBeenCalledOnce();
  part('#variant-list').scrollTop = 300;
  part('#find').value = ' Rainbow  sixth';
  part('#find').click(); // Stands for typing.
  expect(names()).toEqual(['Rainbow', 'Dark Rainbow (6 Suits)', 'Cocoa Rainbow (6 Suits)']);
  expect(part('#variant-list').scrollTop).toBe(0);
  part('#find').value = 'rainbow?';
  part('#find').click();
  expect([names(), part('#none').textContent]).toEqual([[], 'No variant matches. Try a shorter word.']);
  part('#variant').click();
  expect([options().length, part('#none').textContent]).toEqual([63, '']);
  options().find(({ textContent }) => textContent.startsWith('Duck'))!.click();
  expect([list.open, sent]).toEqual([false, [{ type: 'chooseVariant', variant: 'r-y-g-b-p_duck' }]]);

  // Someone else becomes the host while the list is open.
  part('#variant').click();
  say({ ...room(0, [ana, ben], 1), variant: 'r-y-g-b-p_duck' });
  expect(list.open).toBe(false);
  part('#variant').click();
  expect([list.open, part('#variant').attributes.get('aria-disabled')]).toEqual([false, 'true']);
  expect([part('#rules-title').textContent, part('#variant b').textContent]).toEqual(['<b>Ben</b>’s variant', 'Duck']);

  // An open list would block the page.
  const link = () => {
    address.hash = '#ABCDEF';
    window.dispatchEvent(new Event('hashchange'));
  };
  for (const change of [link, () => socket.onclose()]) {
    address.hash = '';
    open(room(0, [ana, ben]));
    part('#variant').click();
    expect(part('#variants').open).toBe(true);
    change();
    expect(part('#variants').open).toBe(false);
  }
  part('#variant').click(); // Still not connected.
  expect(part('#variants').open).toBe(false);
});

test('the host picks the scenery, and the others see only that', () => {
  const shown = () => (part('#settings div').children as FakeElement[]).filter(({ hidden }) => !hidden);
  const state = () => shown().map(({ textContent, attributes }) => [textContent, attributes.get('aria-pressed'), attributes.get('aria-disabled')]);
  open(room(0, [ana, ben]));
  expect(part('#settings-title').textContent).toBe('Scenery');
  expect(state()).toEqual([['Night lake', 'true', 'false'], ['River', 'false', 'false']]);
  shown()[1]!.click();
  expect(sent).toEqual([{ type: 'chooseSetting', setting: 'river' }]);

  // Someone else becomes the host.
  say({ ...room(0, [ana, ben], 1), setting: 'river' });
  expect(part('#settings-title').textContent).toBe('<b>Ben</b>’s scenery');
  expect(state()).toEqual([['River', 'true', 'true']]);
  shown()[0]!.click();
  expect(sent).toHaveLength(1);
});

test('only someone who comes back is asked whether it is them', () => {
  open(room(0, [ana]));
  expect(part('#back').hidden).toBe(true);
  socket.onclose();
  expect([lobby.hidden, part('#waiting').textContent, animal('Dog').attributes.get('aria-disabled')]).toEqual([false, 'Reconnecting…', 'true']);
  vi.advanceTimersToNextTimer();
  say({ type: 'hello', version: 1 }, joined, room(0, [ana]));
  expect(part('#back').hidden).toBe(true); // The page was here all along.

  token = '0'.repeat(32);
  open(room(1, [ana, ben]));
  expect([part('#back').hidden, part('#back span').textContent]).toEqual([false, 'Welcome back, <b>Ben</b>.']);
  part('#back button').click();
  expect(startOver).toHaveBeenCalled();
});

test('Exit gives up the seat, and leads back to the start screen', () => {
  token = '0'.repeat(32);
  open(room(0, [ana, ben]));
  startOver.mockClear();
  part('#exit').click();
  expect([lobby.hidden, sent]).toEqual([true, [{ type: 'leaveRoom' }]]);
  expect(startOver).not.toHaveBeenCalled(); // That would also clear their name.
  say({ type: 'hello', version: 1 });
  expect([lobby.hidden, sent.length]).toEqual([true, 1]); // It doesn't take the seat back.
});

test('the invite link can be copied by hand if the browser refuses', async () => {
  open(room(0, [ana]));
  part('#link').hidden = true; // As in index.html.
  await part('#copy').click();
  expect([part('#link').hidden, part('#link').value]).toEqual([false, 'https://hanabi.test/#H7KM2X']);
  expect(part('#link').select).toHaveBeenCalled();

  const writeText = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await part('#copy').click();
  expect(writeText).toHaveBeenCalledWith('https://hanabi.test/#H7KM2X');
  expect(part('#copy').textContent).toBe('Link copied');
});

test('makes way for a link to another room, and for another tab', () => {
  open(room(0, [ana, cleo]));
  part('#begin').click();
  address.hash = '#ABCDEF';
  window.dispatchEvent(new Event('hashchange'));
  expect([lobby.hidden, part('#sure').open]).toEqual([true, false]); // An open dialog would block the page.
  say({ type: 'error', code: 'wrongCode' }); // The start screen shows this.
  address.hash = '';
  window.dispatchEvent(new Event('hashchange'));
  expect([lobby.hidden, part('#waiting').textContent]).toEqual([false, '']);
  say({ type: 'error', code: 'openedElsewhere' });
  expect(lobby.hidden).toBe(true);
});
