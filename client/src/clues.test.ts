import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import { showClues } from './clues.ts';
import recorded from './connection.game.json';
import { connect, type Connection, type View } from './connection.ts';
import games from './ending.games.json';
import type { ServerMessage } from './messages.ts';
import { showPanels, showTurns } from './panels.ts';
import { pastOf } from './past.ts';

// Node has no canvas.
vi.mock('./card-face.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), drawCard: () => new FakeElement('canvas') }));

/** The little of the DOM that the panel uses. It has no way to read HTML. */
class FakeElement {
  parent: FakeElement | undefined;
  hidden = false;
  open = false;
  scrollTop = 0;
  scrollHeight = 500;
  clientHeight = 100;
  value = '';
  readonly dataset: Record<string, string> = {};
  offsetHeight = 90;
  readonly parentElement = { offsetHeight: 150 };
  readonly style = { minHeight: '', cursor: '', setProperty() {} };
  readonly scrollIntoView = vi.fn();
  readonly classes = new Set<string>();
  readonly classList = {
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
  };
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (event: object) => void>();
  nodes: (FakeElement | string)[] = [];
  constructor(readonly tag: string, ...nodes: (FakeElement | string)[]) {
    this.append(...nodes);
  }
  get children() {
    return this.nodes.filter((node) => typeof node !== 'string');
  }
  get firstElementChild() {
    return this.children[0];
  }
  get options() {
    return this.children;
  }
  set textContent(text: string) {
    this.nodes = [text];
  }
  append(...nodes: (FakeElement | string)[]) {
    this.nodes.push(...nodes);
    for (const node of nodes) if (typeof node !== 'string') node.parent = this;
  }
  appendChild(node: FakeElement) {
    this.append(node);
    return node;
  }
  replaceChildren(...nodes: (FakeElement | string)[]) {
    this.nodes = [];
    this.append(...nodes);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, listener);
  }
  matches(selector: string): boolean {
    return selector === this.tag || selector === ':focus-visible' || selector.split(', ').some((name) => this.classes.has(name.slice(1)));
  }
  closest(selector: string): FakeElement | undefined {
    return (selector === 'summary' ? this.tag === selector : (this.dataset.clue ?? this.dataset.turn ?? this.dataset.order)) ? this : this.parent?.closest(selector);
  }
  contains(other: FakeElement): boolean {
    return other === this || (!!other.parent && this.contains(other.parent));
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0];
  }
  get text(): string {
    return this.nodes.map((node) => (typeof node === 'string' ? node : (node.attributes.get('aria-label') ?? node.text))).join(' ');
  }
}

type Rules = object & { variant: object };
const events = (list: unknown) => z.array(gameEventSchema).parse(list);
const moves = recorded.moves.map((move) => events(move.events));
const start = (list: unknown, rules: Rules = recorded.rules, players = 3): ServerMessage => ({
  type: 'gameStarted',
  game: 7,
  variant: variantRulesSchema.parse(rules),
  players: ['Ana', 'Ben', '<b>Cleo</b>', 'Dee', 'Eli'].slice(0, players),
  seat: 1,
  events: events(list),
});

let socket: { onmessage(event: { data: string }): void; onclose(): void };
const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
const enter = () => say({ type: 'hello', version: 1 }, { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
let page: Map<string, (event: object) => void>;
const empathize = vi.fn();

/** `change` stands between the store and the panel. */
function open(change = (view: View) => view) {
  const discards = new FakeElement('div', new FakeElement('div'));
  const summary = new FakeElement('summary');
  const clear = new FakeElement('button');
  clear.classes.add('clear');
  const panel = new FakeElement('details', summary, ...['button', 'select', 'button', 'p'].map((tag) => new FakeElement(tag)), clear, new FakeElement('ol'));
  panel.querySelector('select')!.append(new FakeElement('option'));
  panel.hidden = true; // As in index.html.
  const turns = new FakeElement('details', new FakeElement('ol'));
  const canvas = new FakeElement('canvas');
  const pointer = { point: vi.fn(), look: vi.fn(), at: vi.fn(), covers: () => false };
  const notes = { show: vi.fn() };
  const people = { at: vi.fn(), highlight: vi.fn(), time: vi.fn() };
  const store = connect('wss://hanabi.test/socket');
  const connection = { ...store, view: () => change(store.view()) } as Connection;
  showPanels(connection, discards as never, new FakeElement('div') as never, new Map());
  showTurns(connection, turns as never);
  showClues(connection, panel as never, turns as never, discards as never, canvas as never, pointer, empathize, people, notes);
  enter();
  const [list, choice, status] = ['ol', 'select', 'p'].map((tag) => panel.querySelector(tag)!) as [FakeElement, FakeElement, FakeElement];
  const clean = (text: string) => text.replace(/[\u2068\u2069]/g, '');
  const mouse = (type: string, target: FakeElement, pointerType = 'mouse') => page.get(type)!({ target, pointerType, clientX: 1, clientY: 2, preventDefault() {} });
  return {
    connection, notes, panel, turns, summary, canvas, pointer, people, clear, discards, list, choice, mouse,
    pick(order?: number) {
      choice.value = `${order ?? ''}`;
      choice.listeners.get('change')!({});
    },
    row: (i: number) => list.children[i]!.firstElementChild!,
    /** What a screen reader says for each clue. */
    lines: () => list.children.map((row) => clean(row.text)),
    /** The numbers of the clues that are in sight, or only of those that stand out. */
    inSight: (name?: string) => list.children.flatMap(({ hidden, classes }, i) => (hidden || (name && !classes.has(name)) ? [] : i)),
    /** The names of all cards, by their order in the deck. */
    names: () => new Map(choice.options.filter(({ value }) => value && !value.startsWith('player')).map((option) => [Number(option.value), clean(option.text)])),
    status: () => status.text,
    pointed: () => pointer.look.mock.lastCall,
    marked: (name: string) => discards.querySelectorAll('canvas').flatMap(({ classes, dataset }) => (classes.has(name) ? Number(dataset.order) : [])),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  page = new Map();
  vi.stubGlobal('addEventListener', (name: string, listener: () => void) => page.set(name, listener));
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('matchMedia', () => ({ matches: true })); // Nothing grows.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('document', {
    hidden: false, addEventListener() {},
    removeEventListener() {},
    documentElement: new FakeElement('html'),
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_: string, tag: string) => new FakeElement(tag),
  });
  vi.stubGlobal('WebSocket', class {
    onmessage() {}
    onclose() {}
    constructor() {
      socket = this;
    }
    send() {}
    close() {}
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Clue = { orders: number[]; playerIndex: number; receiverIndex: number; at: number };
const cluesIn = (list: unknown) => events(list).flatMap((event, at) => (event.type === 'clue' ? { ...event, at } : [])) as unknown as Clue[];
/** The place of what happened to a card among the events. */
function when(list: unknown, type: string, order: number): number | undefined {
  const at = events(list).findIndex((event) => event.type === type && 'order' in event && Number(event.order) === order);
  return at < 0 ? undefined : at;
}
/** Checks each clue, each turn and each card against the events. */
function check(list: unknown, { row, turns, connection, canvas, pointer, people, mouse, pointed, marked, pick, inSight, status, names, lines, discards }: ReturnType<typeof open>) {
  const clues = cluesIn(list);
  expect(lines()).toHaveLength(clues.length);
  const discarded = discards.querySelectorAll('canvas').map(({ dataset }) => Number(dataset.order));
  expect(discarded.toSorted()).toEqual(events(list).flatMap((event) => (event.type === 'discard' || event.type === 'misplay' ? Number(event.order) : [])).sort());
  clues.forEach(({ orders }, i) => {
    mouse('pointermove', row(i));
    expect(pointed()).toEqual([orders, 'clued']);
    expect(marked('clued').sort()).toEqual(orders.filter((order) => discarded.includes(order)).sort());
  });
  const played = events(list).flatMap((event) =>
    event.type === 'clue' ? [event.orders.map(Number)] : event.type === 'play' || event.type === 'discard' || event.type === 'misplay' ? [[Number(event.order)]] : [],
  );
  const rows = turns.querySelectorAll('button');
  expect(rows).toHaveLength(played.length);
  played.forEach((orders, i) => {
    mouse('pointermove', rows[i]!);
    expect(pointed()).toEqual([orders, 'clued']);
    expect(marked('clued').sort()).toEqual(orders.filter((order) => discarded.includes(order)).sort());
    expect(rows.flatMap(({ attributes }, j) => (attributes.get('aria-pressed') === 'true' ? j : []))).toEqual([i]);
  });
  const drawn = events(list).flatMap((event) => (event.type === 'draw' ? Number(event.order) : []));
  expect([...names().keys()].sort((a, b) => a - b)).toEqual(drawn);
  for (const order of drawn) {
    // Its holder's clues while they had it, by the order of the events alone.
    const [from, to] = [when(list, 'draw', order), when(list, 'play', order) ?? when(list, 'discard', order) ?? when(list, 'misplay', order) ?? Infinity];
    const holder = (events(list)[from!] as unknown as Clue).playerIndex;
    const inHand = clues.flatMap(({ receiverIndex, at }, i) => (receiverIndex === holder && at > from! && at < to ? i : []));
    const own = clues.flatMap(({ orders }, i) => (orders.includes(order) ? i : []));
    pick(order);
    expect(pointed()).toEqual([[order], 'picked']);
    expect(marked('picked')).toEqual(discarded.filter((other) => other === order));
    // A discard that is marked is in sight.
    for (const face of discards.querySelectorAll('.picked')) expect(face.scrollIntoView).toHaveBeenCalled();
    expect(inSight()).toEqual(own);
    expect(status()).toBe(own.length ? `Clues that touched this card: ${own.length}` : 'No clues have touched this card');
    // Under the mouse, also those that say something about it without touching it.
    pick();
    pointer.at.mockReturnValueOnce(order);
    mouse('pointermove', canvas);
    expect([inSight(), inSight('touches')]).toEqual([inHand, own]);
    expect(status()).toBe(inHand.length ? `Clues that touched this card: ${own.length} of ${inHand.length}` : 'No clues while this card was in hand');
  }
  pick();
  const { game } = connection.view();
  game!.players.forEach((name, seat) => {
    people.at.mockReturnValueOnce(seat);
    mouse('click', canvas);
    const given = clues.flatMap(({ receiverIndex }, i) => (receiverIndex === seat ? i : []));
    const who = seat === game!.seat ? 'you' : name;
    expect([inSight(), people.highlight.mock.lastCall]).toEqual([given, [seat]]);
    expect(status().replace(/[\u2068\u2069]/g, '')).toBe(given.length ? `Clues given to ${who}: ${given.length}` : `No clues given to ${who} yet`);
  });
  pick();
  expect(inSight()).toHaveLength(clues.length);
}

test('every clue points to its cards, and every card shows its clues, after each move and a reconnect', () => {
  const opened = open();
  expect(opened.panel.hidden).toBe(true);
  say(start(moves[0]));
  expect(opened.panel.hidden).toBe(false);
  check(moves[0], opened);
  for (let move = 1; move < moves.length; move++) {
    say({ type: 'gameEvents', events: moves[move]! });
    check(moves.slice(0, move + 1).flat(), opened);
  }
  const all = opened.lines();
  expect(all.slice(4, 6)).toEqual([
    'You told Ana Green, 3 cards: Ana’s card 5: Green 3, Played: Green 4, Played: Green 5',
    'You told <b>Cleo</b> Yellow, 2 cards: <b>Cleo</b>’s card 4: Yellow 1, <b>Cleo</b>’s card 2: Yellow 1',
  ]);
  const names = opened.names();

  socket.onclose();
  expect(opened.lines()).toEqual(all);
  vi.advanceTimersToNextTimer();
  enter();
  say(start(moves.slice(0, 36).flat()));
  check(moves.slice(0, 36).flat(), opened);
  say({ type: 'gameEvents', events: moves.slice(36).flat() });
  expect([opened.lines(), opened.names()]).toEqual([all, names]);

  // A restart begins with an empty list.
  opened.pick(3);
  say(start(moves[0]));
  expect([opened.lines(), opened.choice.value, opened.pointed()]).toEqual([[], '', [[], 'clued']]);
  opened.connection.forgetSeat();
  expect(opened.panel.hidden).toBe(true);
});

test.each(['deck', 'strikes', 'noPoints', 'hole'] as const)('the same in a whole other game: %s', (name) => {
  const { rules, players, before, last } = games[name];
  const opened = open();
  say(start([...before, ...last], rules, players));
  check([...before, ...last], opened);
});

test('cards are named by their place as you see it, and never by what only the rules worked out', () => {
  let known = 0;
  const play = (change?: (view: View) => View) => {
    const { connection, names, lines } = open(change);
    return moves.map((events, move) => {
      say(move ? { type: 'gameEvents', events } : start(events));
      const { state } = connection.view().game!;
      known += state.hands[1]!.filter((order) => state.deck[order]?.suitIndex !== undefined).length;
      return [...names().values(), ...lines()];
    });
  };
  const seen = play();
  expect(known).toBeGreaterThan(0);
  expect(play((view) => (view.game ? { ...view, game: { ...view.game, state: { ...view.game.state, deck: [] } } } : view))).toEqual(seen);

  const { names } = open();
  say(start([...moves[0]!, ...moves[1]!, { type: 'discard', playerIndex: 1, order: 9, identity: { suitIndex: 1, rank: 4 } }]));
  expect([...names().values()].join()).toMatchInlineSnapshot(`"Your card 1,Your card 2,Your card 3,Your card 4,<b>Cleo</b>’s card 1: Rainbow 1,<b>Cleo</b>’s card 2: Red 1,<b>Cleo</b>’s card 3: Red 2,<b>Cleo</b>’s card 4: Rainbow 2,<b>Cleo</b>’s card 5: Green 3,Ana’s card 1: Rainbow 2,Ana’s card 2: Blue 2,Ana’s card 3: Green 4,Ana’s card 4: Green 3,Ana’s card 5: Green 2,Played: Red 1,Discarded: Yellow 4"`);
});

const clue = (more: object) => events([{ type: 'clue', playerIndex: 0, receiverIndex: 1, orders: [5, 6], ...more }]);
test.each([
  [{ duck: true }, clue({}), 'Quack, 2 cards: Your card 1, Your card 2', 'Quack'],
  [{ cowAndPig: true }, clue({ clue: { type: 'color' } }), 'Moo, 2 cards: Your card 1, Your card 2', 'Moo'],
  [{ cowAndPig: true }, clue({ clue: { type: 'rank' } }), 'Oink, 2 cards: Your card 1, Your card 2', 'Oink'],
  [{ colorCluesTouchNothing: true }, clue({ orders: [], clue: { type: 'color', color: 0 } }), 'Red, no cards', 'Red'],
])('says no more than the server did in a variant with %o', (more, given, told, icon) => {
  const { lines, row } = open();
  say(start(moves[0], { ...recorded.rules, variant: { ...recorded.rules.variant, ...more } }));
  say({ type: 'gameEvents', events: given });
  expect(lines()).toEqual([`Ana told you ${told}`]);
  const { length } = (given[0] as unknown as Clue).orders;
  expect(row(0).text.replace(/\s+/g, ' ')).toBe(`1 Ana → You ${icon} ×${length}`);
});

test('in "Throw It in a Hole", a played card is only in the hole, and one of yours is unknown', () => {
  const { rules, before, players } = games.hole;
  const { names, connection, pick, status } = open();
  say(start(before, rules, players));
  const { shown, state } = connection.view().game!;
  const holes = state.hole.map((order) => names().get(order)!);
  expect(holes.length).toBeGreaterThan(20);
  expect(holes.every((name) => name.startsWith('In the hole: '))).toBe(true);
  const yours = state.hole.filter((order) => !shown[order]);
  expect(new Set(yours.map((order) => names().get(order)))).toEqual(new Set(['In the hole: unknown']));
  pick(yours[0]);
  expect(status()).toMatch(/this card/);
});

test('a tap keeps the nearest card, and another tap on it, elsewhere or Escape lets go', () => {
  const { mouse, canvas, pointer, pointed, connection, choice, panel, discards } = open();
  say(start(moves.slice(0, 20).flat()));
  const tap = (order?: number) => {
    pointer.at.mockReturnValueOnce(order);
    mouse('click', canvas, 'touch');
  };
  tap(3);
  const { hands, playStacks } = connection.view().game!.state;
  const tops = playStacks.flatMap((stack) => stack.at(-1) ?? []);
  expect(pointer.at).toHaveBeenLastCalledWith([...hands.flat(), ...tops], 1, 2, 24);
  mouse('click', panel, 'touch'); // Beside its buttons.
  expect([pointed(), choice.value]).toEqual([[[3], 'picked'], '3']);
  const elsewhere = () => mouse('click', discards, 'touch'); // Such as in the panel for giving a clue.
  for (const letGo of [() => tap(3), tap, elsewhere, () => page.get('keydown')!({ key: 'Escape' })]) {
    if (!choice.value) tap(3);
    expect(pointed()).toEqual([[3], 'picked']);
    letGo();
    expect([pointed(), choice.value]).toEqual([[[], 'clued'], '']);
  }
  // A mouse is precise, and a finger doesn't hover.
  mouse('click', canvas);
  expect(pointer.at).toHaveBeenLastCalledWith(expect.anything(), 1, 2, 0);
  pointer.at.mockReturnValue(3);
  mouse('pointermove', canvas, 'touch');
  expect(pointed()).toEqual([[], 'clued']);
});

test('a teammate’s view of their hand shows only while a card is held down', () => {
  const { mouse, canvas, pointer } = open();
  say(start(moves.slice(0, 20).flat()));
  empathize.mockClear();
  const press = (pointerType: string, how: object = {}) =>
    page.get('pointerdown')!({ target: canvas, pointerType, clientX: 1, clientY: 2, isPrimary: true, button: 0, ...how });
  pointer.at.mockReturnValue(3);
  mouse('pointermove', canvas);
  mouse('click', canvas);
  expect(empathize).not.toHaveBeenCalled();
  for (const [pointerType, end] of [['mouse', 'pointerup'], ['touch', 'pointercancel'], ['mouse', 'blur']] as const) {
    press(pointerType);
    expect(empathize.mock.lastCall).toEqual([3]);
    page.get(end)!({});
    expect(empathize.mock.lastCall).toEqual([]);
  }
  press('mouse', { button: 2 });
  expect(empathize.mock.lastCall).toEqual([undefined]);
  press('touch');
  press('touch', { isPrimary: false }); // To zoom.
  expect(empathize.mock.lastCall).toEqual([undefined]);
});

test('the mouse on a card lists only its clues, and then the list is as it was', () => {
  const { mouse, canvas, pointer, panel, summary, inSight } = open();
  say(start(moves.slice(0, 43).flat()));
  const all = inSight();
  for (const wasOpen of [true, false]) {
    [panel.open, panel.scrollTop] = [wasOpen, 120];
    panel.listeners.get('scroll')!({});
    pointer.at.mockReturnValueOnce(3);
    mouse('pointermove', canvas);
    expect(inSight().length).toBeLessThan(all.length);
    expect([panel.open, panel.scrollTop, panel.style.minHeight]).toEqual([true, 0, '90px']); // The turns below it stay in place.
    panel.listeners.get('focusout')!({}); // A clue that was clicked before isn't in the list now.
    vi.advanceTimersByTime(200);
    expect(inSight().length).toBeLessThan(all.length);
    mouse('pointermove', canvas); // Between two cards.
    expect(inSight().length).toBeLessThan(all.length);
    vi.advanceTimersByTime(100);
    mouse('pointermove', canvas); // Still moving, off the cards.
    vi.advanceTimersByTime(60);
    expect([inSight(), panel.open, panel.scrollTop, panel.style.minHeight]).toEqual([all, wasOpen, 120, '']);
  }
  // The heading does the same for a card that was tapped.
  pointer.at.mockReturnValueOnce(3);
  mouse('click', canvas, 'touch');
  mouse('click', summary, 'touch');
  expect([inSight(), panel.open]).toEqual([all, false]);
});

test('the clues of one card take the room of the turns where those give way', () => {
  const { mouse, canvas, pointer, panel, turns } = open();
  say(start(moves.slice(0, 43).flat()));
  turns.offsetHeight = 0;
  pointer.at.mockReturnValueOnce(3);
  mouse('pointermove', canvas);
  expect(panel.style.minHeight).toBe('150px');
});

test('a clue in the list of a card points to all its cards, without losing the card', () => {
  const { mouse, pick, pointed, choice, row, inSight } = open();
  const played = moves.slice(0, 43).flat();
  say(start(played));
  const clues = cluesIn(played);
  const index = clues.findIndex(({ orders }) => orders.length === 3);
  const { orders } = clues[index]!;
  pick(orders[0]);
  const own = inSight();
  mouse('click', row(index), 'touch');
  expect([pointed(), choice.value, inSight(), row(index).attributes.get('aria-pressed')]).toEqual([[orders, 'clued'], `${orders[0]}`, own, 'true']);
  mouse('click', row(index), 'touch');
  expect([pointed(), row(index).attributes.get('aria-pressed')]).toEqual([[[orders[0]], 'picked'], 'false']);
});

test('the mouse on a card shows its note, and a click or a tap also offers to write it', () => {
  const { mouse, canvas, pointer, notes, choice } = open();
  say(start(moves.slice(0, 20).flat()));
  pointer.at.mockReturnValue(3);
  mouse('pointermove', canvas);
  expect(notes.show).toHaveBeenLastCalledWith(3, false);
  mouse('click', canvas);
  expect(notes.show).toHaveBeenLastCalledWith(3, true);
  // Let go by another click, but the mouse is still there.
  mouse('click', canvas);
  mouse('pointermove', canvas);
  expect(choice.value).toBe('');
  expect(notes.show).toHaveBeenLastCalledWith(3, false);
  pointer.at.mockReturnValue(undefined);
  mouse('pointermove', canvas);
  expect(notes.show).toHaveBeenLastCalledWith(undefined, false);

  pointer.at.mockReturnValue(3);
  mouse('click', canvas, 'touch');
  expect(notes.show).toHaveBeenLastCalledWith(3, true);
  mouse('click', canvas, 'touch');
  expect(notes.show).toHaveBeenLastCalledWith(undefined, false);
});

test('a turn points to its cards under the mouse or the focus, and a click keeps that', () => {
  const { mouse, pick, pointed, choice, turns, canvas, connection } = open();
  say(start(moves.slice(0, 25).flat()));
  const row = (i: number) => turns.querySelectorAll('button')[i]!;
  const cards = (i: number) => {
    const entry = connection.view().game!.state.log.filter(({ type }) => type === 'clue' || type === 'play' || type === 'discard')[i]!;
    return entry.type === 'clue' ? entry.action.orders : 'action' in entry && 'order' in entry.action ? [entry.action.order] : [];
  };
  mouse('pointermove', row(22));
  expect(pointed()).toEqual([cards(22), 'clued']);
  mouse('pointermove', canvas);
  expect(pointed()).toEqual([[], 'clued']);
  turns.listeners.get('focusin')!({ target: row(3) });
  expect(pointed()).toEqual([cards(3), 'clued']);
  turns.listeners.get('focusout')!({});
  expect(pointed()).toEqual([[], 'clued']);

  mouse('click', row(23), 'touch');
  say({ type: 'gameEvents', events: moves[25]! }); // A new turn changes nothing about that.
  expect([pointed(), row(23).attributes.get('aria-pressed')]).toEqual([[cards(23), 'clued'], 'true']);
  mouse('click', row(23), 'touch');
  expect(pointed()).toEqual([[], 'clued']);
  // The card whose clues are listed stays.
  pick(3);
  mouse('click', row(22), 'touch');
  expect([pointed(), choice.value]).toEqual([[cards(22), 'clued'], '3']);
  page.get('keydown')!({ key: 'Escape' });
  expect([pointed(), choice.value]).toEqual([[[], 'clued'], '']);
  // A new game lets go, before its own turns are there.
  mouse('click', row(22), 'touch');
  say(start(moves[0]));
  expect(pointed()).toEqual([[], 'clued']);
});

test('looking back marks the cards of that turn, and has the clues until then', () => {
  let past: number | undefined;
  const cache = new Map<string, ReturnType<typeof pastOf>>();
  const { connection, turns, list, pointed } = open((view) => {
    if (!view.game || past === undefined) return view;
    const key = `${past}`;
    if (!cache.has(key)) cache.set(key, pastOf(view.game, past));
    return { ...view, game: cache.get(key) };
  });
  say(start(moves.flat()));
  const { log, clues } = connection.view().game!.state;
  const all = clues.length;
  const first = log.findIndex(({ type }) => type === 'clue');
  past = (log[first] as { turn: number }).turn;
  say({ type: 'alive' }, { type: 'avatarAction', seat: 0, action: 'yay' });
  expect(list.children).toHaveLength(1);
  expect(all).toBeGreaterThan(1);
  expect(pointed()).toEqual([clues[0]!.list, 'clued']);
  const pressed = turns.querySelectorAll('button').filter(({ attributes }) => attributes.get('aria-pressed') === 'true');
  expect(pressed.map(({ dataset }) => dataset.turn)).toEqual([`${first}`]);
});

test('a click on a player filters the clues, and another one, the pill or Escape clears that', () => {
  const { mouse, canvas, pointer, people, pointed, choice, clear, inSight, row, connection } = open();
  say(start(moves.slice(0, 25).flat()));
  const all = inSight();
  const click = (who?: number, card?: number) => {
    people.at.mockReturnValueOnce(who);
    pointer.at.mockReturnValueOnce(card);
    mouse('click', canvas);
  };
  expect(clear.hidden).toBe(true);
  for (const letGo of [() => click(0), () => clear.listeners.get('click')!({}), () => page.get('keydown')!({ key: 'Escape' }), () => click()]) {
    click(0);
    expect(inSight().length).toBeGreaterThan(0);
    expect(inSight().length).toBeLessThan(all.length);
    expect([clear.hidden, choice.value, people.highlight.mock.lastCall, pointed()]).toEqual([false, 'player 0', [0], [[], 'clued']]);
    letGo();
    expect([inSight(), clear.hidden, choice.value, people.highlight.mock.lastCall]).toEqual([all, true, '', [undefined]]);
  }
  // The mouse on them shows only that they can be clicked.
  people.at.mockReturnValueOnce(0);
  mouse('pointermove', canvas);
  expect([inSight(), canvas.style.cursor]).toEqual([all, 'pointer']);
  canvas.style.cursor = 'grab'; // On a card that can be dragged.
  mouse('pointermove', canvas);
  expect(canvas.style.cursor).toBe('grab');
  canvas.style.cursor = '';

  // A clue points at its cards and leaves the filter. A card is in front of whoever holds it, and takes over.
  click(0);
  const [first] = inSight();
  mouse('click', row(first!));
  expect([choice.value, pointed()![1], row(first!).attributes.get('aria-pressed')]).toEqual(['player 0', 'clued', 'true']);
  const card = connection.view().game!.state.hands[0]![0]!;
  click(0, card);
  expect([choice.value, people.highlight.mock.lastCall, pointed()]).toEqual([`${card}`, [undefined], [[card], 'picked']]);
  click(0);
  say(start(moves[0]));
  expect([clear.hidden, people.highlight.mock.lastCall]).toEqual([true, [undefined]]);
});

test('the mouse on a player shows the time of their turns, and so does a tap until the next one', () => {
  const { mouse, canvas, people } = open();
  say(start(moves[0]));
  const timeAfter = (type: string, who?: number) => {
    people.at.mockReturnValueOnce(who);
    mouse(type, canvas, type === 'click' ? 'touch' : 'mouse');
    return people.time.mock.lastCall![0];
  };
  expect([2, 0, undefined].map((who) => timeAfter('pointermove', who))).toEqual([2, 0, undefined]);
  expect(timeAfter('click', 2)).toBe(2);
  expect([0, undefined].map((who) => timeAfter('pointermove', who))).toEqual([0, 2]);
  expect(timeAfter('click')).toBeUndefined();
  timeAfter('pointermove', 1);
  say(start(moves[0]));
  expect(people.time).toHaveBeenLastCalledWith(undefined);
});

test('a card that was let go stays so until the mouse leaves it', () => {
  const { mouse, canvas, pointer, pointed, clear } = open();
  say(start(moves.slice(0, 25).flat()));
  const on = (type: string, card?: number) => {
    pointer.at.mockReturnValueOnce(card);
    mouse(type, canvas);
  };
  on('pointermove', 3);
  on('click', 3);
  on('pointermove', 3);
  expect([pointed(), clear.hidden]).toEqual([[[3], 'picked'], false]);
  on('click', 3);
  on('pointermove', 3);
  expect([pointed(), clear.hidden]).toEqual([[[], 'clued'], true]);
  on('pointermove');
  on('pointermove', 3);
  expect([pointed(), clear.hidden]).toEqual([[[3], 'picked'], true]);
});
