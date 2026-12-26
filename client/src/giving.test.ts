import { cardOrderSchema, gameEventSchema, getVariantByRecipe, type KnownCardIdentity, variantRulesSchema } from '@hanabi-live/game';
import { beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
// A rainbow game of 3 from the Rust engine, as the player in seat 1 saw it. See connection.test.ts.
import recorded from './connection.game.json';
import { connect, type Game, type View } from './connection.ts';
import { cluesFor, showGiving } from './giving.ts';
import type { Queued } from './queue.ts';

/** The little of the DOM that the panel uses. It has no way to read HTML. */
class FakeElement {
  hidden = true;
  open = false;
  checked = false;
  disabled = false;
  title = '';
  name = '';
  readonly style = {};
  readonly classes = new Set<string>();
  readonly classList = { toggle: (name: string, on: boolean) => void (on ? this.classes.add(name) : this.classes.delete(name)) };
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (event: object) => void>();
  readonly found = new Map<string, FakeElement>();
  children: (FakeElement | string)[] = [];
  textContent = '';
  focus() {}
  constructor(readonly tag = 'div') {}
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
  querySelector(selector: string) {
    if (!this.found.has(selector)) this.found.set(selector, new FakeElement());
    return this.found.get(selector)!;
  }
  addEventListener(name: string, listener: (event: object) => void) {
    this.listeners.set(name, listener);
  }
  get text(): string {
    return this.children.map((child) => (typeof child === 'string' ? child : child.text)).join('');
  }
  get inputs(): FakeElement[] {
    return this.children.flatMap((child) => (typeof child === 'string' ? [] : child.tag === 'input' ? child : child.inputs));
  }
}

let socket: { onmessage(event: { data: string }): void };
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  vi.stubGlobal('document', {
    hidden: false, addEventListener() {},
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_: string, tag: string) => new FakeElement(tag),
  });
  vi.stubGlobal('WebSocket', class {
    constructor() {
      socket = this as never;
    }
  });
});

const moves = recorded.moves.map(({ events }) => z.array(gameEventSchema).parse(events));
const YOU = 1;
/** The real store's game after some of the recorded moves. */
function gameAfter(count: number): Game {
  const { view } = connect('wss://hanabi.test/socket');
  const say = (message: object) => socket.onmessage({ data: JSON.stringify(message) });
  say({ type: 'hello', version: 1 });
  say({ type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
  const events = moves.slice(0, count + 1).flat();
  say({ type: 'gameStarted', game: 7, variant: variantRulesSchema.parse(recorded.rules), players: ['Ana', 'Ben', '<b>Cleo</b>'], seat: YOU, events });
  return view().game!;
}

function open(game?: Game) {
  let view: View = { status: 'connected', game };
  let listener = () => {};
  const send = vi.fn(() => true);
  const panel = new FakeElement();
  const point = vi.fn();
  let queued: Queued | undefined;
  let queueListener = () => {};
  const add = vi.fn((action: Queued['action']) => {
    queued = { action, state: 'waiting' };
    queueListener();
  });
  const cancel = () => {
    queued = undefined;
    queueListener();
  };
  const queue = { view: () => queued, subscribe: (added: () => void) => ((queueListener = added), () => {}), add, cancel };
  const ahead = new FakeElement('button');
  const { hold } = showGiving({ view: () => view, subscribe: (added) => ((listener = added), () => {}), send }, panel as never, ahead as never, point, queue);
  const [people, options, give] = ['.people', '.options', 'form button'].map((name) => panel.querySelector(name)) as [FakeElement, FakeElement, FakeElement];
  const details = panel.querySelector('details');
  return {
    add,
    ahead,
    panel, hold, send, people, options, give, details,
    change(changes: Partial<View>) {
      view = { ...view, ...changes };
      listener();
    },
    pick: (group: FakeElement, i: number) => group.inputs[i]!.listeners.get('change')!({}),
    submit: () => panel.querySelector('form').listeners.get('submit')!({ preventDefault() {} }),
    note: () => panel.querySelector('p').text,
    pointed: () => point.mock.lastCall![0] as number[],
  };
}

test('it says when the player whose turn it is has lost their connection', () => {
  const { change, note } = open(gameAfter(0)); // Ana starts.
  const room = (...away: string[]) => ({ players: ['Ben', 'Ana'].map((name) => ({ name, connected: !away.includes(name) })) }) as unknown as View['room'];
  expect(note()).toBe('Ana’s turn');
  change({ room: room('Ana') });
  expect(note()).toBe('Ana’s turn (away)');
  change({ room: room('Ben') });
  expect(note()).toBe('Ana’s turn');
});

test('someone who watches gives no clues, also on the turn of the player in front of them', () => {
  const { change, details, note } = open({ ...gameAfter(4), watching: true });
  expect([details.hidden, note()]).toEqual([true, 'Ben’s turn']);
  change({ game: gameAfter(4) });
  expect(details.hidden).toBe(false);
});

test('between your turns, a button opens it to queue a clue, and what you began stays when your turn comes', () => {
  const { change, details, note, ahead, give, pick, people, options, submit, send, add, pointed } = open(gameAfter(2));
  expect([details.hidden, ahead.disabled, note()]).toEqual([true, false, '<b>Cleo</b>’s turn']);
  const press = () => ahead.listeners.get('click')!({ stopPropagation() {} });
  press();
  expect([details.hidden, details.open, ahead.textContent, give.textContent]).toEqual([false, true, 'Cancel', 'Queue clue']);
  expect(note()).toBe('Nothing queued yet. Pick a clue or a card.');

  // The same button closes it, with nothing queued.
  press();
  expect([details.hidden, ahead.textContent, add.mock.calls.length]).toEqual([true, 'Queue move', 0]);

  // So does folding it up.
  press();
  details.open = false;
  details.listeners.get('toggle')!({});
  expect([details.hidden, ahead.textContent]).toEqual([true, 'Queue move']);

  press();
  pick(people, 0);
  change({ game: gameAfter(3) }); // Ana's turn.
  expect(note()).toBe('Nothing queued yet. Pick a clue or a card.');
  const choices = cluesFor(gameAfter(3), 2);
  const i = choices.findIndex(({ allowed }) => allowed);
  pick(options, i);
  expect(pointed()).toEqual(choices[i]!.touched);
  submit();
  expect(send).not.toHaveBeenCalled();
  expect(add.mock.calls).toEqual([[{ type: 'clue', receiverIndex: 2, clue: choices[i]!.clue }]]);
  expect([details.hidden, ahead.textContent, pointed()]).toEqual([true, 'Cancel move', []]);
  press();
  expect([details.hidden, ahead.textContent, give.disabled]).toEqual([true, 'Queue move', true]);
  expect(ahead.hidden).toBe(false); // It keeps its place among the buttons at the bottom.

  press();
  pick(people, 0);
  pick(options, i);
  change({ game: gameAfter(4) });
  expect([details.hidden, give.textContent, ahead.disabled, ahead.textContent]).toEqual([false, 'Give clue', true, 'Queue move']);
  submit();
  expect([send.mock.calls.length, add.mock.calls.length]).toEqual([1, 1]);
});

test('it makes way while someone looks back, also on your turn', () => {
  const { change, panel, pointed } = open(gameAfter(4));
  expect(panel.hidden).toBe(false);
  change({ game: { ...gameAfter(4), past: 4 } });
  expect([panel.hidden, pointed()]).toEqual([true, []]);
});

test('it waits while a firework is in the air', () => {
  const { hold, change, details, note } = open(gameAfter(3));
  hold(true);
  change({ game: gameAfter(4) });
  expect([details.hidden, note()]).toEqual([true, 'Your turn']);
  hold(false);
  expect([details.hidden, details.open, note()]).toEqual([false, true, '']);
});

test('in a whole game, each of your clues shows the cards that the engine then touched, and is sent once', () => {
  let clues = 0;
  for (let move = 1; move < moves.length; move++) {
    const event = moves[move]!.find(({ type }) => type === 'clue');
    if (event?.type !== 'clue' || event.playerIndex !== YOU || !event.clue) continue;
    clues++;
    const { change, pick, people, options, give, submit, send, note, pointed, panel, details } = open(gameAfter(move - 1));
    expect([panel.hidden, details.hidden, details.open, give.disabled, note()]).toEqual([false, false, true, true, '']);
    submit();
    expect(send).not.toHaveBeenCalled();
    // The next player comes first.
    pick(people, event.receiverIndex === 2 ? 0 : 1);
    expect(note()).toBe('Pick a color or number');
    pick(options, event.clue.type === 'color' ? event.clue.color! : 3 + event.clue.rank!);
    expect(pointed()).toEqual(event.orders);
    expect(note()).toBe(`Touches ${event.orders.length} of ${event.receiverIndex === 2 ? '<b>Cleo</b>' : 'Ana'}’s cards`);
    submit();
    submit();
    expect(send.mock.calls).toEqual([[{ type: 'move', game: 7, action: { type: 'clue', receiverIndex: event.receiverIndex, clue: event.clue } }]]);

    change({ game: gameAfter(move) });
    expect([details.hidden, pointed(), note()]).toEqual([true, [], '<b>Cleo</b>’s turn']);

    // Your next turn starts afresh.
    change({ game: gameAfter(move - 1) });
    expect([note(), give.disabled]).toEqual(['', true]);
    pick(people, event.receiverIndex === 2 ? 0 : 1);
    pick(options, event.clue.type === 'color' ? event.clue.color! : 3 + event.clue.rank!);
    expect(give.disabled).toBe(false);
  }
  expect(clues).toBeGreaterThan(3);
});

/** A game of two, at your turn, with these cards in your teammate's hand. */
function deal(recipe: string, hand: [suitIndex: number, rank: number][], clueTokens = 8): Game {
  const shown = Object.fromEntries(hand.map(([suitIndex, rank], i) => [i, { suitIndex, rank } as KnownCardIdentity]));
  const orders = hand.map((_, i) => cardOrderSchema.parse(i));
  const state = { hands: [[], orders], clueTokens, turn: { currentPlayerIndex: 0 } };
  return { number: 1, seat: 0, players: ['Ana', 'Ben'], variant: getVariantByRecipe(recipe)!, shown, state } as unknown as Game;
}

// Red 1, Yellow 2, Green 5 and a 3 of the last suit. The whole engine is compared in rules-agreement.js.
test.each([
  ['r-y-g-b-p', 'Red 0, Yellow 1, Green 2, Blue -, Purple 3, 1 0, 2 1, 3 3, 4 -, 5 2'],
  ['r-y-g-b-ra', 'Red 03, Yellow 13, Green 23, Blue 3, 1 0, 2 1, 3 3, 4 -, 5 2'],
  ['r-y-g-b-p_5ra', 'Red 02, Yellow 12, Green 2, Blue 2, Purple 23, 1 0, 2 1, 3 3, 4 -, 5 2'],
  ['r-y-g-b-p_5nu', 'Red 0, Yellow 1, Green -, Blue -, Purple 3, 1 0, 2 1, 3 3, 4 -'],
  ['r-y-g-b-p_oe', 'Red 0, Yellow 1, Green 2, Blue -, Purple 3, Odd 023, Even 1'],
  ['r-y-g-b-p_duck', 'Red 0, Yellow 1, Green 2, Blue -, Purple 3, 1 0, 2 1, 3 3, 4 -, 5 2'],
  ['r-y-g-b-p_cowpig', 'Red 0, Yellow 1, Green 2, Blue -, Purple 3, 1 0, 2 1, 3 3, 4 -, 5 2'],
  ['r-y-g-b-p_cb', 'Red none, Yellow none, Green none, Blue -, Purple none, 1 0, 2 1, 3 3, 4 -, 5 2'],
  ['r-y-g-b-p_nb', 'Red 0, Yellow 1, Green 2, Blue -, Purple 3, 1 none, 2 none, 3 none, 4 -, 5 none'],
])('%s: names its own clues, and what each touches', (recipe, expected) => {
  const suits = getVariantByRecipe(recipe)!.suits.length;
  const game = deal(recipe, [[0, 1], [1, 2], [2, 5], [suits - 1, 3]]);
  const { options } = open(game);
  const names = options.inputs.map((input) => input.attributes.get('aria-label'));
  const touched = cluesFor(game, 1).map(({ touched, allowed }) => (allowed ? touched.join('') || 'none' : '-'));
  expect(names.map((name, i) => `${name} ${touched[i]}`).join(', ')).toBe(expected);
});

test('says why a clue can’t be given, and doesn’t send it', () => {
  const { change, options, pick, submit, give, note, pointed, send, details } = open(deal('r-y-g-b-p_cb', [[0, 1]]));
  expect(note()).toBe('Pick a color or number'); // There is only one teammate.
  pick(options, 1);
  submit();
  expect([note(), give.disabled, pointed()]).toEqual(['None of Ben’s cards match', true, []]);
  expect(options.inputs.map((input) => input.classes.has('blocked'))).toEqual([false, true, true, true, true, false, true, true, true, true]);
  // Blind to color, but the engine accepts it.
  pick(options, 0);
  expect([note(), give.disabled, pointed()]).toEqual(['Touches no cards in this variant', false, []]);

  pick(options, 5);
  expect(pointed()).toEqual([0]);
  details.open = false;
  details.listeners.get('toggle')!({});
  expect(pointed()).toEqual([]);
  details.open = true;
  change({ status: 'connecting' });
  expect(give.disabled).toBe(true);

  change({ status: 'connected', game: deal('r-y-g-b-p', [[0, 1]], 0) });
  expect([note(), options.disabled]).toEqual(['Not enough clues left. Discard to get more.', true]);
  pick(options, 0);
  submit();
  expect([give.disabled, pointed()]).toEqual([true, []]);
  expect(send).not.toHaveBeenCalled();
});

test('can give a clue again after a refusal, and goes away without a turn to take', () => {
  const { change, options, pick, submit, give, send, panel, details } = open();
  expect(panel.hidden).toBe(true);
  const game = deal('r-y-g-b-p', [[0, 1]]);
  change({ game });
  pick(options, 0);
  submit();
  change({ room: undefined });
  expect(give.disabled).toBe(true);
  change({ latest: { type: 'error', code: 'serverError' } });
  expect(give.disabled).toBe(false);
  submit();
  expect(send).toHaveBeenCalledTimes(2);

  // Your next turn opens what you had folded.
  details.open = false;
  change({ game: { ...game } });
  expect([details.open, give.disabled]).toEqual([true, true]);
  change({ game: { ...game, state: { ...game.state, turn: { ...game.state.turn, currentPlayerIndex: undefined } } } });
  expect(panel.hidden).toBe(true);
});
