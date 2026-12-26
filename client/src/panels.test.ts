import { cardOrderSchema, gameEventSchema, getVariantByRecipe, variantRulesSchema } from '@hanabi-live/game';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import curated from '../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import recorded from './connection.game.json';
import { connect } from './connection.ts';
import type { ServerMessage } from './messages.ts';
import { showPanels, showTurns } from './panels.ts';
import { discardWidth } from './scene/table-view.ts';
import { suitLook } from './suits.ts';

// Node has no canvas.
vi.mock('./card-face.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), drawCard: () => new FakeElement('canvas'), dim: (picture: object) => picture }));

/** The little of the DOM that the panels use. It has no way to read HTML, so using one fails. */
class FakeElement {
  hidden = true; // As in index.html.
  className = '';
  readonly scrollHeight = 500;
  clientHeight = 100;
  private at = 0;
  readonly style = { setProperty: (name: string, value: string) => this.styles.set(name, value) };
  readonly styles = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly classes = new Set<string>();
  readonly classList = { toggle: (name: string, on: boolean) => this.classes[on ? 'add' : 'delete'](name), add: (name: string) => this.classes.add(name), remove: (name: string) => this.classes.delete(name), contains: (name: string) => this.classes.has(name) };
  readonly scrollIntoView = vi.fn();
  readonly attributes = new Map<string, string>();
  children: (FakeElement | string)[] = [];
  readonly listeners = new Map<string, () => void>();
  constructor(readonly tag: string) {}
  set innerHTML(_: string) {
    throw new Error('Names must never be HTML.');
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
  querySelector(selector: string): FakeElement | undefined {
    const inside = this.children.flatMap((child) => (typeof child === 'string' ? [] : [child, child.querySelector(selector)]));
    return inside.find((child) => child?.tag === selector || child?.classes.has(selector.slice(1)));
  }
  querySelectorAll(tag: string): FakeElement[] {
    return this.children.flatMap((child) => (typeof child === 'string' ? [] : [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]));
  }
  getBoundingClientRect() {
    return { left: 30, top: this.top, bottom: 140, width: 60, height: 100 };
  }
  top = 40;
  readonly animation = { onfinish() {} };
  frames: Keyframe[] = [];
  animate(frames: Keyframe[]) {
    this.frames = frames;
    return this.animation;
  }
  remove() {
    onPage.delete(this);
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, listener);
  }
  get scrollTop() {
    return Math.min(this.at, this.scrollHeight - this.clientHeight);
  }
  set scrollTop(to: number) {
    this.at = Math.min(to, this.scrollHeight - this.clientHeight);
    this.listeners.get('scroll')?.();
  }
  /** Like a browser, which scrolls only a list that would otherwise show space below its end. */
  resize(height: number) {
    this.clientHeight = height;
    if (this.at !== this.scrollTop) this.scrollTop = this.at;
    onSize.get(this)?.();
  }
  /** What a screen reader says. */
  get text(): string {
    const text = this.children.map((child) => (typeof child === 'string' ? child : child.text));
    return this.attributes.get('aria-label') ?? text.join(/^(button|span)$/.test(this.tag) ? ' ' : '');
  }
}

const rules = variantRulesSchema.parse(recorded.rules);
const moves = recorded.moves.map(({ events }) => z.array(gameEventSchema).parse(events));
const start = (events: typeof moves, more: object = {}): ServerMessage => ({
  type: 'gameStarted',
  game: 7,
  variant: rules,
  players: ['Ana', 'Ben', '<b>Cleo</b>'],
  seat: 1,
  events: events.flat(),
  ...more,
});

let socket: { onmessage(event: { data: string }): void; onclose(): void };
const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
const enter = () => say({ type: 'hello', version: 1 }, { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });

const onWindow = new Map<string, () => void>();
const onPage = new Set<FakeElement>();
/** Where cards were in the picture. */
const seen = new Map(Array.from({ length: 50 }, (_, order) => [order, { x: 600, y: 300, width: 90 }]));
const onSize = new Map<unknown, () => void>();

function open() {
  const [discards, turns, list, clues] = [new FakeElement('div'), new FakeElement('details'), new FakeElement('ol'), new FakeElement('div')];
  discards.append(new FakeElement('div'));
  turns.append(list);
  const connection = connect('wss://hanabi.test/socket');
  showPanels(connection, discards as never, clues as never, seen);
  showTurns(connection, turns as never);
  enter();
  return { connection, discards, turns, clues, list, lines: () => list.children.map((row) => (row as FakeElement).text.replace(/\s+/g, ' ')) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('addEventListener', (name: string, listener: () => void) => onWindow.set(name, listener));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly changed: () => void) {}
    observe(element: unknown) {
      onSize.set(element, this.changed);
    }
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('document', {
    hidden: false, addEventListener() {},
    body: { append: (child: FakeElement) => onPage.add(child) },
    removeEventListener() {},
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_: string, tag: string) => new FakeElement(tag),
  });
  vi.stubGlobal('WebSocket', class {
    static readonly OPEN = 1;
    readyState = 1;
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

const SUITS = ['Red', 'Yellow', 'Green', 'Blue', 'Rainbow'];
/** What the panels should say after some moves, from the recorded events and the engine's own state. */
function expected(count: number) {
  const events = moves.slice(0, count + 1).flat();
  const cards = new Map(
    events.flatMap((event) =>
      'identity' in event && event.identity ? [[event.order as number, event.identity]] : [],
    ),
  );
  const { discarded, misplayed, clueTokens } = recorded.moves[count]!.state;
  const newest = events.flatMap((event) => (event.type === 'discard' || event.type === 'misplay' ? event.order : [])).at(-1);
  const gone = [...discarded, ...misplayed]
    .map((order) => ({ ...cards.get(order)!, note: order === newest ? ' (newest)' : '' }))
    .sort((a, b) => a.suitIndex - b.suitIndex || a.rank - b.rank);
  return {
    discards: `Discards: ${gone.map(({ suitIndex, rank, note }) => `${SUITS[suitIndex]} ${rank}${note}`).join(', ') || 'none'}`,
    turns: count,
    clues: `${clueTokens} of 8 clues left`,
  };
}

/** Which discards are safe has its own test. */
const withoutSafe = (text: string) => text.replaceAll(/, safe| \(safe\)/g, '');

test('the panels are right after every move, and after a reconnect', () => {
  const { connection, discards, turns, clues, lines } = open();
  expect([discards.hidden, turns.hidden, clues.hidden]).toEqual([true, true, true]);
  say(start(moves.slice(0, 1)));
  expect([discards.hidden, turns.hidden, clues.hidden]).toEqual([false, false, false]);
  for (let move = 0; move < moves.length; move++) {
    if (move > 0) {
      say({ type: 'gameEvents', events: moves[move]! });
    }
    expect({ discards: withoutSafe(discards.text), turns: lines().length, clues: clues.text }).toEqual(expected(move));
  }
  expect(withoutSafe(discards.text)).toBe('Discards: Red 1 (newest), Red 2, Green 1, Green 2, Blue 1, Rainbow 2');
  const all = lines();
  expect(all).toMatchInlineSnapshot(`
    [
      "1 Ana played (blind) Red 1",
      "2 You played (blind) Blue 1",
      "3 <b>Cleo</b> played (blind) Rainbow 1",
      "4 Ana played (blind) Blue 2",
      "5 You told Ana 4 ×1",
      "6 <b>Cleo</b> played (blind) Red 2",
      "7 Ana played (blind) Rainbow 2",
      "8 You played (blind) Red 3",
      "9 <b>Cleo</b> told Ana Blue ×1",
      "10 Ana played (blind) Yellow 1",
      "11 You played (blind) Rainbow 3",
      "12 <b>Cleo</b> played (blind) Yellow 2",
      "13 Ana played Rainbow 4",
      "14 You played (blind) Rainbow 5",
      "15 <b>Cleo</b> played (blind) Yellow 3",
      "16 Ana told you Green ×1",
      "17 You played (blind) Yellow 4",
      "18 <b>Cleo</b> played (blind) Green 1",
      "19 Ana played (blind) Green 2",
      "20 You told Ana Yellow ×1",
      "21 <b>Cleo</b> played (blind) Green 3",
      "22 Ana played Yellow 5",
      "23 You told Ana Green ×3",
      "24 <b>Cleo</b> discarded Rainbow 2",
      "25 Ana played Green 4",
      "26 You told <b>Cleo</b> Yellow ×2",
      "27 <b>Cleo</b> told you Red ×2",
      "28 Ana played Green 5",
      "29 You discarded Green 2",
      "30 <b>Cleo</b> told Ana Green ×2",
      "31 Ana played (blind) Blue 3",
      "32 You played (blind) Blue 4",
      "33 <b>Cleo</b> told you 2 ×1",
      "34 Ana failed to play Green 1",
      "35 You told Ana 3 ×2",
      "36 <b>Cleo</b> told you Green ×1",
      "37 Ana told you Blue ×3",
      "38 You discarded Red 2",
      "39 <b>Cleo</b> told you Red ×3",
      "40 Ana played (blind) Blue 5",
      "41 You discarded Blue 1",
      "42 <b>Cleo</b> told you 1 ×3",
      "43 Ana played (blind) Red 4",
      "44 You discarded Red 1",
      "45 <b>Cleo</b> played (blind) Red 5",
    ]
  `);

  // Back in the middle of the game, then the rest of it at once.
  socket.onclose();
  expect(lines()).toEqual(all);
  vi.advanceTimersToNextTimer();
  enter();
  say(start(moves.slice(0, 36)));
  expect({ discards: withoutSafe(discards.text), turns: lines() }).toEqual({ discards: expected(35).discards, turns: all.slice(0, 35) });
  expect(clues.text).toBe(expected(35).clues);
  say({ type: 'gameEvents', events: moves.slice(36).flat() });
  expect({ discards: withoutSafe(discards.text), turns: lines() }).toEqual({ discards: expected(45).discards, turns: all });

  // A restart begins with empty panels.
  say(start(moves.slice(0, 1), { game: 8 }));
  expect([discards.text, lines(), clues.text]).toEqual(['Discards: none', [], '8 of 8 clues left']);

  connection.forgetSeat();
  expect([discards.hidden, turns.hidden, clues.hidden]).toEqual([true, true, true]);
});

test('a discard flies from the table to its place, and grows a little as it lands, but not one that was there already', () => {
  const { discards } = open();
  const coming = () => discards.querySelectorAll('canvas').filter(({ classes }) => classes.has('coming')).length;
  const grown = (copy: FakeElement) => copy.frames.map(({ transform }) => transform);
  onPage.clear();
  // Rainbow 2 was discarded before, on turn 24.
  say(start(moves.slice(0, 29)));
  expect(discards.querySelectorAll('canvas')).toHaveLength(1);
  expect(onPage.size).toBe(0);
  const land = (from: number, to: number) => say({ type: 'gameEvents', events: moves.slice(from, to).flat() });
  land(29, 30); // A discard. Its place stays empty until it is there.
  const [copy] = onPage;
  expect(copy).toMatchObject({ className: 'landing', ariaHidden: 'true', style: { left: '30px', top: '40px', width: '60px' } });
  expect(copy!.frames[0]).toEqual({ transform: 'translate(540px, 210px) scale(1.5)' });
  expect(copy!.frames.at(-1)).toEqual({ transform: 'none' });
  expect([coming(), copy!.classes.has('landed')]).toEqual([1, false]);
  land(30, 34);
  land(34, 35); // A wrong card, which draws all of them again.
  expect([coming(), onPage.size]).toEqual([2, 2]);
  copy!.animation.onfinish();
  expect([coming(), copy!.classes.has('landed'), onPage.size]).toEqual([1, false, 2]); // Only the newest has the ring.
  expect(grown(copy!)).toEqual(['none', 'scale(1.2)', 'none']);
  copy!.animation.onfinish();
  expect([coming(), onPage.size]).toEqual([1, 1]);

  // Coming back to the game, all are in their places.
  say(start(moves.slice(0, 35)));
  expect([coming(), onPage.size]).toEqual([0, 0]);
  land(35, 39);
  const [newest] = onPage;
  newest!.animation.onfinish();
  expect([coming(), newest!.classes.has('landed')]).toEqual([0, true]);
  newest!.animation.onfinish();

  // Scrolled above the panel.
  discards.top = 50;
  land(39, 42);
  expect(discards.querySelectorAll('canvas')).toHaveLength(5);
  expect([coming(), onPage.size]).toEqual([0, 0]);

  discards.top = 40;
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  land(42, 45);
  expect(discards.querySelectorAll('canvas')).toHaveLength(6);
  expect([coming(), onPage.size]).toEqual([0, 0]);
});

test('a discard is gray while losing one more like it would do no harm', () => {
  const { discards } = open();
  const move = (type: string, order: number, suitIndex: number, rank: number) =>
    say({ type: 'gameEvents', events: z.array(gameEventSchema).parse([{ type, playerIndex: 0, order, identity: { suitIndex, rank } }, { type: 'turn', turn: order + 1, currentPlayerIndex: 0 }]) });
  const bright = () => discards.querySelectorAll('canvas').filter(({ classes }) => !classes.has('safe')).map(({ dataset }) => Number(dataset.order));
  say(start(moves.slice(0, 1)));
  move('discard', 0, 0, 1);
  expect([discards.text, bright()]).toEqual(['Discards: Red 1 (newest, safe)', []]); // Two are left.
  move('discard', 1, 1, 4);
  expect([discards.text, bright()]).toEqual(['Discards: Red 1 (safe), Yellow 4 (newest)', [1]]);
  move('misplay', 2, 0, 1); // The other one isn't safe any more either.
  expect(bright()).toEqual([0, 2, 1]);
  const before = discards.querySelectorAll('canvas');
  move('play', 3, 2, 1);
  expect(discards.querySelectorAll('canvas')).toEqual(before); // Nothing here has changed.
  move('play', 4, 0, 1);
  expect([discards.text, bright()]).toEqual(['Discards: Red 1 (safe), Red 1 (newest, safe), Yellow 4', [1]]);
  move('discard', 5, 1, 4); // The last one was needed, and both stay bright.
  expect(bright()).toEqual([1, 5]);
  move('discard', 6, 1, 5); // Can't be played any more.
  expect(bright()).toEqual([1, 5]);
});

test('the discards are as big as your own cards, also after the window changes', () => {
  const { discards } = open();
  say(start(moves));
  expect(discards.styles.get('--card')).toBe(`${discardWidth(1280, 800, 3)}px`);
  expect(discards.classes).toContain('many'); // They don't fit side by side.
  // The newest stays in sight when there is less room, as when it is your turn on a phone.
  const newest = discards.querySelector('.newest')!;
  expect(newest.dataset).toEqual({ order: '38' });
  newest.scrollIntoView.mockClear();
  discards.resize(90);
  expect(newest.scrollIntoView).toHaveBeenCalled();
  discards.resize(500);
  expect(discards.classes).not.toContain('many');
  vi.stubGlobal('innerWidth', 390);
  onWindow.get('resize')!();
  expect(discards.styles.get('--card')).toBe(`${discardWidth(390, 800, 3)}px`);
  // To their upper edges. In the middle, they are 68 and 34 pixels wide.
  expect([discardWidth(1280, 800, 3), discardWidth(390, 800, 3)]).toEqual([62, 36]);
});

test('the clues left are a number and as many lit lanterns, with halves in "Clue Starved"', () => {
  const { clues } = open();
  const shown = () => {
    const [number, noun, lanterns] = clues.children as [FakeElement, string, FakeElement];
    return [clues.text, number.text + noun, lanterns.children.map((lantern) => (lantern as FakeElement).className[0] ?? '-').join('')];
  };
  const clue = z.array(gameEventSchema).parse([{ type: 'clue', playerIndex: 0, receiverIndex: 1, orders: [5], clue: { type: 'rank', rank: 1 } }]);
  say(start(moves.slice(0, 1)));
  for (let i = 0; i < 7; i++) say({ type: 'gameEvents', events: clue });
  expect(shown()).toEqual(['1 of 8 clues left', '1 clue left', 'l-------']);
  say({ type: 'gameEvents', events: clue });
  expect(shown()).toEqual(['0 of 8 clues left', '0 clues left', '--------']);

  say(start(moves.slice(0, 1), { variant: { ...rules, variant: { ...rules.variant, clueStarved: true } } }));
  expect(shown()).toEqual(['8 of 8 clues left', '8 clues left', 'llllllll']);
  const discard = z.array(gameEventSchema).parse([{ type: 'discard', playerIndex: 0, order: 0, identity: { suitIndex: 0, rank: 1 } }]);
  say({ type: 'gameEvents', events: [...clue, ...discard] });
  expect(shown()).toEqual(['7.5 of 8 clues left', '7.5 clues left', 'lllllllh']);
});

test('new turns scroll into view, unless you are reading older ones', () => {
  const { turns } = open();
  let turn = 20;
  const next = () => {
    say({ type: 'gameEvents', events: moves[turn++]! });
    return turns.scrollTop;
  };
  say(start(moves.slice(0, turn)));
  turns.listeners.get('toggle')!();
  expect(next()).toBe(400);
  // A lower window, and one that was higher in between, as when a phone turns.
  turns.resize(60);
  expect([turns.scrollTop, next()]).toEqual([440, 440]);
  turns.resize(150);
  turns.resize(60);
  expect([turns.scrollTop, next()]).toEqual([440, 440]);
  turns.scrollTop = 150;
  expect(next()).toBe(150);
  turns.resize(100);
  expect(turns.scrollTop).toBe(150);
});

test('earlier turns keep their rows, and a new game or a reconnect replaces them', () => {
  const { list } = open();
  say(start(moves.slice(0, 20)));
  const before = [...list.children];
  say({ type: 'gameEvents', events: moves[20]! });
  expect(list.children).toHaveLength(20);
  expect(before.every((row, i) => row === list.children[i])).toBe(true);
  say(start(moves.slice(0, 20)));
  expect(list.children).toHaveLength(19);
  expect(list.children[0]).not.toBe(before[0]);
});

test('a color clue shows a symbol only if one suit has just that color', () => {
  const { lines } = open();
  const variant = {
    ...rules,
    suits: [
      ...rules.suits,
      { id: 'tomato', name: 'Tomato', pip: 'auto', clueColors: ['Red'] },
      { id: 'mahogany', name: 'Mahogany', fill: '#660000', pip: 'auto', clueColors: ['Red'] },
      { id: 'lime', name: 'Lime', fill: '#00ff00', pip: 'auto', clueColors: ['Yellow', 'Green'] },
    ],
    variant: { ...rules.variant, suits: ['Tomato', 'Mahogany', 'Lime', 'Blue', 'Rainbow'] },
  };
  say(start(moves.slice(0, 1), { variant }));
  const clue = (color: number) => ({ type: 'clue', playerIndex: 0, receiverIndex: 1, orders: [5], clue: { type: 'color', color } });
  say({ type: 'gameEvents', events: z.array(gameEventSchema).parse([0, 1, 2, 3].map(clue)) });
  const told = lines().map((line) => line.replace(/^\d+ Ana told you (\w+) ×1$/, '$1'));
  expect(told).toEqual(['Red', 'Yellow', 'Green', 'Blue']);
});

test('a card is one number on its color, with a sun or a moon only where two suits share their colors', () => {
  const { list } = open();
  const card = (names: string[], suitIndex: number) => {
    const suits = [...rules.suits, ...[['Tangerine', 'Yellow'], ['Peach', 'Yellow']].map(([name, other]) => ({ id: name!.toLowerCase(), name, pip: 'auto', clueColors: ['Red', other] }))];
    say(start(moves.slice(0, 1), { variant: { ...rules, suits, variant: { ...rules.variant, suits: names } } }));
    say({ type: 'gameEvents', events: z.array(gameEventSchema).parse([{ type: 'play', playerIndex: 0, order: 0, identity: { suitIndex, rank: 1 } }]) });
    return list.querySelectorAll('svg').map(({ text, children }) => [text, children.map((child) => (child as FakeElement).tag).join()]);
  };
  expect(card(['Red', 'Yellow', 'Green', 'Blue', 'Tangerine'], 0)).toEqual([['Red 1', 'text']]);
  expect(card(['Red', 'Yellow', 'Green', 'Blue', 'Tangerine'], 4)).toEqual([['Tangerine 1', 'text']]);
  expect(card(['Red', 'Yellow', 'Green', 'Tangerine', 'Peach'], 4)).toEqual([['Peach 1', 'text,path']]);
});

test('says only what the server said', () => {
  const { lines } = open();
  const variant = (more: object) => ({ ...rules, variant: { ...rules.variant, ...more } });
  const order = cardOrderSchema.parse;
  const orders = [order(5), order(6)];
  say(start(moves.slice(0, 1), { variant: variant({ throwItInAHole: true }) }));
  say({ type: 'gameEvents', events: [{ type: 'play', playerIndex: 1, order: order(5) }] });
  expect(lines()).toEqual(['1 You played (blind) ?']); // Everyone sees that no clue touched it.

  say(start(moves.slice(0, 1), { variant: variant({ duck: true }) }));
  say({ type: 'gameEvents', events: [{ type: 'clue', playerIndex: 0, receiverIndex: 1, orders }] });
  expect(lines()).toEqual(['1 Ana told you Quack ×2']);

  for (const [clue, sound] of [[{ type: 'color' }, 'Moo'], [{ type: 'rank' }, 'Oink']] as const) {
    say(start(moves.slice(0, 1), { variant: variant({ cowAndPig: true }) }));
    say({ type: 'gameEvents', events: [{ type: 'clue', playerIndex: 0, receiverIndex: 1, orders, clue }] });
    expect(lines()).toEqual([`1 Ana told you ${sound} ×2`]);
  }
});

test('every suit of every variant has its own symbols, so that it can be told apart without color', () => {
  const recipes = curated.flatMap((group) => group.recipes);
  expect(recipes).toHaveLength(62);
  for (const recipe of recipes) {
    const variant = getVariantByRecipe(recipe);
    const looks = variant.suits.map((_, i) => suitLook(variant, i));
    expect(new Set(looks.map(({ symbols }) => symbols.join())).size, recipe).toBe(looks.length);
    for (const color of looks.flatMap(({ colors }) => colors)) {
      expect(color).toMatch(/^#[0-9a-f]{6}$/i); // The drawing adds two digits for how clear it is.
    }
    // One for each color, or a firework has none.
    for (const { colors, hearts } of looks) expect(hearts, recipe).toHaveLength(colors.length);
  }
});
