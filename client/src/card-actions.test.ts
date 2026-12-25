import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { Group, MeshStandardNodeMaterial, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import { type CardMoves, showCardActions } from './card-actions.ts';
import { connect } from './connection.ts';
// A rainbow game of 3, as the player in seat 1 saw it. See connection.test.ts.
import recorded from './connection.game.json';
import type { ServerMessage } from './messages.ts';
import type { Queued } from './queue.ts';
import { type Cards, makeCards } from './scene/cards.ts';
import { makeHands } from './scene/hands.ts';
import type { GameScene } from './scene/scene.ts';
import type { Frame } from './scene/setting.ts';
import { makeTableView } from './scene/table-view.ts';

const [WIDTH, HEIGHT] = [1280, 800];
/** The popover. */
const size = { width: 96, height: 106 };

/** The little of the DOM that the popover uses. Events don't bubble by themselves. */
class FakeElement extends EventTarget {
  hidden = false;
  textContent = '';
  children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly classes = new Set<string>();
  readonly style = { translate: '', setProperty() {} };
  readonly classList = {
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
  };
  readonly [Symbol.toStringTag] = 'FakeElement';
  readonly clientWidth = WIDTH;
  readonly clientHeight = HEIGHT;
  get offsetWidth() {
    return size.width;
  }
  get offsetHeight() {
    return size.height;
  }
  get lastElementChild() {
    const last = this.children.at(-1);
    return last && { remove: () => this.children.pop() };
  }
  append(child: FakeElement) {
    this.children.push(child);
  }
  contains(other: unknown): boolean {
    return other === this || this.children.some((child) => child.contains(other));
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  querySelectorAll() {
    return [play, discard];
  }
  querySelector(selector: string) {
    if (selector === ':focus-visible') return this.contains(focused) ? focused : null;
    return selector === 'small' ? reason : note;
  }
  getBoundingClientRect() {
    const [left, top] = this.style.translate.split(' ').map(parseFloat) as [number, number];
    return { left, top, right: left + size.width, bottom: top + size.height };
  }
  focus() {
    const from = focused;
    focused = this;
    const parent = (element?: FakeElement) => [keys, menu].find((part) => part.contains(element));
    parent(from)?.dispatchEvent(event('focusout', { target: from, relatedTarget: this }));
    parent(this)?.dispatchEvent(event('focusin', { target: this }));
  }
}

/** An event with a target other than where it is dispatched, as if it had bubbled there. */
function event(type: string, more: object): Event {
  const made = new Event(type, { cancelable: true });
  for (const [name, value] of Object.entries(more)) Object.defineProperty(made, name, { value });
  return made;
}

type Seven<T> = [T, T, T, T, T, T, T];
let [canvas, keys, menu, play, discard, reason, note] = [] as unknown as Seven<FakeElement>;
let focused: FakeElement | undefined;
let page: EventTarget;
let sent: { type: string }[];
let socket: { onmessage(event: { data: string }): void; onclose(): void };
let frame: () => void;
let hands: ReturnType<typeof makeHands>;
let camera: PerspectiveCamera;
/** What style.css keeps free below the popover. */
let spare: number;
let connection: ReturnType<typeof connect>;
let moves: CardMoves;
let queued: Queued | undefined;
let queueListener: () => void;
let added: Queued['action'][];
const queue = {
  view: () => queued,
  subscribe: (listener: () => void) => ((queueListener = listener), () => {}),
  add: (action: Queued['action']) => void added.push(action),
};

const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
const enter = () => say({ type: 'hello', version: 1 }, { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
const events = recorded.moves.map((move) => z.array(gameEventSchema).parse(move.events));
/** The game after some moves. It is your turn after 1, 4, 7 and so on. */
const start = (moves: number, more: object = {}): ServerMessage => ({
  type: 'gameStarted',
  game: 7,
  variant: variantRulesSchema.parse({ ...recorded.rules, ...more }),
  players: ['Ana', 'Ben', 'Cleo'],
  seat: 1,
  events: events.slice(0, moves + 1).flat(),
});
const goOn = (move: number): ServerMessage => ({ type: 'gameEvents', events: events[move]! });

const hand = () => connection.view().game!.state.hands[1]!;
/** The middle of one of your cards, from the oldest. */
function middle(card: number): { x: number; y: number } {
  const point = hands.find(hand()[card]!)!.getWorldPosition(new Vector3()).project(camera);
  return { x: ((point.x + 1) / 2) * WIDTH, y: ((1 - point.y) / 2) * HEIGHT };
}
const inMenu = ({ x, y }: { x: number; y: number }) => {
  const { left, right, top, bottom } = menu.getBoundingClientRect();
  return !menu.hidden && x > left && x < right && y > top && y < bottom;
};
const pointer = (type: string, pointerType: string, { x, y }: { x: number; y: number }) =>
  page.dispatchEvent(event(type, { pointerType, clientX: x, clientY: y, target: inMenu({ x, y }) ? menu : canvas }));
const move = (to: { x: number; y: number }) => pointer('pointermove', 'mouse', to);
const tap = (at: { x: number; y: number }) => pointer('click', 'touch', at);
const click = (element: FakeElement) => (keys.contains(element) ? keys : element).dispatchEvent(event('click', { target: element }));
const press = (key: string, more = {}) => {
  const pressed = event('keydown', { key, target: focused, repeat: false, ...more });
  page.dispatchEvent(pressed);
  return !pressed.defaultPrevented;
};
/** What the popover is for, or undefined while it is hidden. */
const shown = () => (menu.hidden ? undefined : menu.attributes.get('aria-label'));
const wait = (time = 201) => vi.advanceTimersByTime(time);

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(size, { width: 96, height: 106 });
  [canvas, keys, menu, play, discard, reason, note] = Array.from({ length: 7 }, () => new FakeElement()) as Seven<FakeElement>;
  menu.children = [play, discard];
  menu.hidden = true;
  focused = undefined;
  [sent, added, queued] = [[], [], undefined];
  page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  spare = 0;
  vi.stubGlobal('getComputedStyle', () => ({ marginBottom: `${spare}px` }));
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('requestAnimationFrame', () => 0); // Cards wait for this to draw their pictures.
  vi.stubGlobal('document', {
    hidden: false, addEventListener() {},
    documentElement: new EventTarget(),
    get activeElement() {
      return focused;
    },
    removeEventListener() {},
    createElement: () => new FakeElement(),
    elementFromPoint: (x: number, y: number) => (inMenu({ x, y }) ? play : canvas),
  });
  vi.stubGlobal('WebSocket', class {
    static readonly OPEN = 1;
    readyState = 1;
    constructor() {
      socket = this as never;
    }
    send(text: string) {
      const message = JSON.parse(text);
      if (message.type === 'move') sent.push(message);
    }
    close() {}
  });

  camera = new PerspectiveCamera();
  const steps: ((frame: Frame) => void)[] = [];
  const setting = { darkWood: new MeshStandardNodeMaterial(), arrange() {} };
  const view = { camera, cards: new Group(), setting, onFrame: (step: never) => steps.push(step) } as unknown as GameScene;
  const table = makeTableView(view);
  table.show(3);
  hands = makeHands(view, table);
  const viewport = { width: WIDTH, height: HEIGHT, pixelRatio: 1 };
  camera.aspect = WIDTH / HEIGHT;
  frame = () => {
    for (const step of steps) step({ viewport, seconds: 0 } as Frame);
    camera.updateMatrixWorld();
  };
  connection = connect('wss://hanabi.test/socket');
  // Before the hands know about a new game, as the order of the listeners must not matter.
  moves = showCardActions(connection, view, hands, canvas as never, keys as never, menu as never, queue);
  let cards: Cards | undefined;
  connection.subscribe(() => {
    const { game } = connection.view();
    cards ??= game && makeCards(game.variant);
    hands.show(game && { game, cards: cards! });
  });
  enter();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const open = (moves: number, more?: object) => {
  say(start(moves, more));
  frame();
};
const sentMove = (type: string, order: number) => ({ type: 'move', game: 7, action: { type, order } });

test('someone who watches can choose no card', () => {
  const { seat: _, ...watched } = start(3) as Extract<ServerMessage, { type: 'gameStarted' }>;
  say(watched); // It is Ana's turn, whose cards are in front.
  frame();
  expect(connection.view().game!.state.turn.currentPlayerIndex).toBe(connection.view().game!.seat);
  tap(middle(0));
  expect([shown(), keys.children.length]).toEqual([undefined, 0]);
});

test('hovering shows the choice at once, sends nothing, and a press sends one move for that card', () => {
  open(7);
  for (const card of [0, 3, 1]) {
    move(middle(card));
    expect(shown()).toBe(`Your card ${card + 1}`);
  }
  const { left, right, top } = menu.getBoundingClientRect();
  expect((left + right) / 2).toBeCloseTo(middle(1).x, -1);
  expect(top).toBeGreaterThan(middle(1).y + 40); // Below the card, which is 84 pixels tall.
  click(play); // Too soon.
  expect(sent).toEqual([]);

  wait();
  const order = hand()[1]!;
  click(play);
  expect(sent).toEqual([sentMove('play', order)]);
  expect(shown()).toBeUndefined();
  click(play);
  click(discard);
  move(middle(2));
  frame();
  expect(shown()).toBeUndefined();
  expect(sent).toHaveLength(1);
});

test('offers nothing for a teammate’s card', () => {
  open(7);
  const theirs = hands.find(connection.view().game!.state.hands[0]![2]!)!.getWorldPosition(new Vector3()).project(camera);
  const at = { x: ((theirs.x + 1) / 2) * WIDTH, y: ((1 - theirs.y) / 2) * HEIGHT };
  expect(hands.at(at.x, at.y)).toBeDefined();
  move(at);
  tap(at);
  expect(shown()).toBeUndefined();
});

test('a mouse opens nothing while it is not your turn, but once your turn starts it appears by itself', () => {
  open(6);
  move(middle(2));
  frame();
  expect(shown()).toBeUndefined();
  say(goOn(7));
  frame();
  expect(shown()).toBe('Your card 3');
  say(goOn(8));
  expect(shown()).toBeUndefined();

  // Also straight after coming back, when all cards are new.
  open(6);
  say(start(7));
  frame();
  expect(shown()).toBe('Your card 3');
  press('Escape');
  frame();
  expect(shown()).toBeUndefined();
});

test('before your turn, a tap offers to queue a move, also while the others go on', () => {
  open(5);
  tap(middle(2));
  expect([shown(), menu.classes.has('next')]).toEqual(['Your card 3', true]);
  say(goOn(6));
  frame();
  expect(shown()).toBe('Your card 3');
  wait();
  const order = hand()[2]!;
  click(play);
  expect([added, sent, shown()]).toEqual([[{ type: 'play', order }], [], undefined]);
  // Someone can still give a clue until your turn.
  open(3);
  expect(moves.refusal).toBe('');

  // Once your turn comes, the same press plays the card, but not at that very moment.
  open(6);
  tap(middle(2));
  wait();
  say(goOn(7));
  frame();
  expect([shown(), menu.classes.has('next')]).toEqual(['Your card 3', false]);
  click(play);
  expect(sent).toEqual([]);
  wait();
  click(play);
  expect([sent, added.length]).toEqual([[sentMove('play', order)], 1]);
});

test('offers nothing while a queued move goes out', () => {
  open(7);
  queued = { action: { type: 'play', order: hand()[0]! }, state: 'going' };
  queueListener();
  tap(middle(1));
  expect(shown()).toBeUndefined();
  queued = { ...queued, state: 'stopped' };
  queueListener();
  tap(middle(1));
  expect(shown()).toBe('Your card 2');
});

test('stays open for a mouse on its way to the buttons, however slow, and closes for one that leaves', () => {
  size.width = 188; // As with the buttons side by side.
  open(7);
  const from = middle(1);
  move(from);
  // Across the corner of the next card, a pixel at a time, first across and then down.
  const to = { x: from.x + 80, y: menu.getBoundingClientRect().top + 2 };
  const crossed = new Set<number | undefined>();
  const steps = 60;
  const at = (axis: 'x' | 'y', step: number) => from[axis] + ((to[axis] - from[axis]) * step) / steps;
  for (let i = 1; i <= steps; i++) {
    move({ x: at('x', i), y: at('y', i - 1) });
    move({ x: at('x', i), y: at('y', i) });
    crossed.add(hands.at(at('x', i), at('y', i)));
    wait(20);
    expect(shown()).toBe('Your card 2');
  }
  expect(crossed).toEqual(new Set([hand()[1], hand()[2], undefined]));
  wait(5000);
  expect(shown()).toBe('Your card 2');

  move({ x: 100, y: 300 });
  wait(219);
  expect(shown()).toBe('Your card 2');
  wait(1);
  expect(shown()).toBeUndefined();
});

test('a mouse that stops on another card on its way gets that card', () => {
  size.width = 188;
  open(7);
  const { x, y } = middle(1);
  move({ x, y });
  move({ x: x + 48, y: y + 38 });
  expect(shown()).toBe('Your card 2');
  wait(130);
  expect(shown()).toBe('Your card 3');
});

test('a tap opens and closes it, also beside a small card, and a second tap changes nothing', () => {
  open(7);
  const { x, y } = middle(0);
  tap({ x, y });
  expect(shown()).toBe('Your card 1');
  tap(middle(4));
  expect(shown()).toBe('Your card 5');
  tap(middle(4));
  expect(shown()).toBeUndefined();
  tap(middle(4));
  tap({ x: 100, y: 300 });
  expect(shown()).toBeUndefined();
  expect(sent).toEqual([]);

  // From further away, cards are 12 pixels wide.
  camera.position.multiplyScalar(6);
  camera.updateMatrixWorld();
  const last = middle(4);
  tap({ x: last.x + 18, y: last.y });
  expect(shown()).toBe('Your card 5');
  tap({ x: last.x + 24, y: last.y });
  tap({ x: last.x + 24, y: last.y });
  expect(shown()).toBeUndefined();
});

test('puts the buttons side by side where one above the other would cover the cards', () => {
  open(7);
  move(middle(1));
  expect(menu.classes.has('row')).toBe(false);
  size.height = 150;
  move(middle(2));
  expect(menu.classes.has('row')).toBe(true);
});

test('stays clear of the home bar of a phone', () => {
  open(7);
  spare = HEIGHT - middle(1).y;
  move(middle(1));
  expect(menu.getBoundingClientRect().bottom).toBeCloseTo(HEIGHT - spare);
});

test('Discard is unavailable and says why when the rules forbid it', () => {
  open(4);
  move(middle(0));
  wait();
  expect([discard.attributes.get('aria-disabled'), reason.textContent, note.textContent]).toEqual(['true', 'Clues are full', '']);
  click(discard);
  expect(sent).toEqual([]);
  expect(shown()).toBe('Your card 1');

  open(7);
  move(middle(0));
  wait();
  expect([discard.attributes.get('aria-disabled'), reason.textContent]).toEqual(['false', '']);
  const order = hand()[0]!;
  click(discard);
  expect(sent).toEqual([sentMove('discard', order)]);
});

test('with orange cards it says what is swapped, and you can always discard', () => {
  const { rules } = recorded;
  open(4, { suits: rules.suits.map((suit, i) => (i === 4 ? { ...suit, inverted: true } : suit)) });
  expect([note.textContent, discard.attributes.get('aria-disabled')]).toEqual(['Swapped for orange cards', 'false']);
  open(4, { variant: { ...rules.variant, specialRanks: [{ rank: 5, inverted: true }] } });
  expect([note.textContent, discard.attributes.get('aria-disabled')]).toEqual(['Swapped for orange cards', 'false']);
  open(4);
  expect([note.textContent, discard.attributes.get('aria-disabled')]).toEqual(['', 'true']);
});

test('after a refused move you can choose again', () => {
  open(7);
  say({ type: 'error', code: 'tooManyAttempts' }); // About something else.
  move(middle(1));
  wait();
  click(play);
  say({ type: 'avatarAction', seat: 0, action: 'yay' });
  frame();
  expect(shown()).toBeUndefined();
  say({ type: 'error', code: 'illegalMove' });
  frame();
  expect(shown()).toBe('Your card 2'); // The mouse is still there.
  move(middle(2));
  wait();
  const order = hand()[2]!;
  click(play);
  expect(sent.at(-1)).toEqual(sentMove('play', order));
});

test('closes when the connection drops or another game starts, but not for other news', () => {
  open(7);
  tap(middle(1));
  say({ type: 'avatarAction', seat: 0, action: 'yay' });
  expect(shown()).toBe('Your card 2');
  wait();
  socket.onclose();
  expect(shown()).toBeUndefined();
  click(play);
  tap(middle(1));
  expect([shown(), sent]).toEqual([undefined, []]);

  vi.advanceTimersToNextTimer();
  enter();
  open(7);
  tap(middle(1));
  expect(shown()).toBe('Your card 2');
  say({ ...start(1), game: 8 } as ServerMessage);
  expect(shown()).toBeUndefined();
  wait();
  click(play);
  expect(sent).toEqual([]);

  tap(middle(1));
  connection.forgetSeat();
  expect(shown()).toBeUndefined();
  expect(keys.children).toHaveLength(0);
});

test('the keyboard: a button for each card, which leads to Play and back', () => {
  open(7);
  expect(keys.children.map((key) => key.textContent)).toEqual([1, 2, 3, 4, 5].map((n) => `Your card ${n}`));
  const key = keys.children[2]!;
  key.focus();
  expect(shown()).toBe('Your card 3');
  wait();
  click(key);
  expect(focused).toBe(play);
  // Still holding Enter from the card.
  expect(press('Enter', { repeat: true })).toBe(false);
  press('Escape');
  expect([shown(), focused]).toEqual([undefined, key]);

  click(key);
  wait();
  const order = hand()[2]!;
  expect(press('Enter')).toBe(true);
  click(play);
  expect(sent).toEqual([sentMove('play', order)]);
  expect([shown(), focused]).toEqual([undefined, key]);
  say(goOn(8), goOn(9), goOn(10));
  frame();
  expect(shown()).toBe('Your card 3');
  new FakeElement().focus();
  expect(shown()).toBeUndefined();
});

test('dragging a card goes by the same rules as the popover', () => {
  open(6); // Not your turn.
  const at = (touch = false) => moves.at(middle(1).x, middle(1).y, touch);
  const order = hand()[1]!;
  expect([at(), moves.can(order), moves.send('discard', order), moves.sending]).toEqual([order, true, true, false]);
  expect([sent, added]).toEqual([[], [{ type: 'discard', order }]]);
  open(4);
  expect([at(), moves.can(order), moves.refusal]).toEqual([order, true, 'Clues are full']);
  open(7);
  expect([at(true), moves.can(hand()[1]!), moves.refusal]).toEqual([hand()[1], true, '']);
  tap(middle(1));
  moves.close();
  expect(shown()).toBeUndefined();
  expect(moves.can(connection.view().game!.state.hands[0]![0]!)).toBe(false);

  const chosen = hand()[1]!;
  expect(moves.send('play', chosen)).toBe(true);
  expect([sent, moves.sending, moves.can(chosen)]).toEqual([[sentMove('play', chosen)], true, false]);
  say({ type: 'error', code: 'illegalMove' });
  expect([moves.sending, moves.can(chosen)]).toEqual([false, true]);
});
