import { gameEventSchema, variantRulesSchema } from '@hanabi-live/game';
import { Group, MeshStandardNodeMaterial, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod';
// A rainbow game of 3, as the player in seat 1 saw it. See connection.test.ts.
import type { People } from './clues.ts';
import recorded from './connection.game.json';
import { type Connection, connect } from './connection.ts';
import games from './ending.games.json';
import { showGame } from './game-screen.ts';
import type { ServerMessage } from './messages.ts';
import { PAUSE, type Queue } from './queue.ts';
import { LIFETIME, RISE } from './scene/fireworks.ts';
import { FLIGHT } from './scene/flights.ts';
import { WAIT } from './scene/hands.ts';
import { FLIP } from './scene/table-flip.ts';
import type { GameScene } from './scene/scene.ts';
import type { Frame } from './scene/setting.ts';

/** What the parts on the page were given. The hands, the table and the connection are the real ones. */
const { hear, hold, low, bomb, launch, arrange, seat, setTurn, setTime, setAway, play, watch, rest, allCry, pour, throwAt, throwFromAside, comesAt, warn, stopSnow, parts } = vi.hoisted(() => ({
  hear: vi.fn(),
  hold: vi.fn(),
  low: vi.fn(),
  bomb: { strikes: 0, secret: false, burning: false, exploded: false, group: undefined as unknown, shake: undefined as unknown, place() {}, update() {}, strike: vi.fn(), show: vi.fn() },
  launch: vi.fn(),
  arrange: vi.fn(),
  seat: vi.fn((_players: unknown, _walk?: boolean) => 0),
  setTurn: vi.fn(),
  setTime: vi.fn(),
  setAway: vi.fn(),
  play: vi.fn(),
  watch: vi.fn(),
  rest: vi.fn(),
  allCry: vi.fn(() => false),
  pour: vi.fn(),
  throwAt: vi.fn(),
  throwFromAside: vi.fn(),
  comesAt: vi.fn((_: number) => false),
  warn: vi.fn(),
  stopSnow: vi.fn(),
  parts: {} as Record<'actions' | 'panels' | 'turns' | 'ending', Connection> & { leave: () => void; act: (place: number, action: string) => void; people: People; thrown: (place: number, to: number) => void; ducked: (place: number) => void; look: (turns?: number) => void; queue: Queue },
}));
vi.mock('./scene/bomb/bomb.ts', () => ({ STRIKES: 3, makeBomb: () => bomb }));
vi.mock('./scene/animals/seats.ts', () => ({ makeSeats: () => ({ show: seat, setTurn, setTime, setAway, play, watch, rest, allCry, solids: () => [] }) }));
vi.mock('./scene/rain.ts', () => ({ makeRain: () => ({ pour, stop() {} }) }));
vi.mock('./scene/snowball.ts', () => ({ makeSnowballs: () => ({ throwAt, throwFromAside, comesAt, stop: stopSnow }) }));
vi.mock('./scene/fireworks.ts', async (original) => ({ ...(await original<object>()), makeFireworks: () => ({ launch, arrange }) }));
vi.mock('./scene/pointer.ts', () => ({ makePointer: () => ({ point() {} }) }));
vi.mock('./scene/clue-arrows.ts', () => ({ makeClueArrows: () => ({ show() {} }) }));
vi.mock('./scene/table-pieces.ts', async (original) => ({
  ...(await original<object>()),
  makeTablePieces: () => ({ group: new Group(), show() {}, dispose() {} }),
}));
vi.mock('./pinch-zoom.ts', () => ({ makePinchZoom: () => ({ showWhole() {}, showHint() {} }) }));
vi.mock('./card-notes.ts', () => ({ showCardNotes() {} }));
vi.mock('./clues.ts', () => ({ showClues: (...all: unknown[]) => (parts.people = all[7] as People) }));
vi.mock('./past.ts', async (original) => ({ ...(await original<object>()), showPast: (_: unknown, __: unknown, ___: unknown, ____: unknown, look: typeof parts.look) => (parts.look = look) }));
vi.mock('./watching.ts', async (original) => ({ ...(await original<object>()), showWatching() {}, showChooser() {} }));
vi.mock('./ding.ts', () => ({ followName() {}, showDing() {} }));
vi.mock('./giving.ts', () => ({ showGiving: () => ({ hold }) }));
vi.mock('./avatar-actions.ts', () => ({ showAvatarActions: (_: unknown, __: unknown, act: typeof parts.act) => (parts.act = act) }));
vi.mock('./snowball.ts', () => ({
  showSnowball(_: unknown, __: unknown, ___: unknown, ____: unknown, thrown: typeof parts.thrown, ducked: typeof parts.ducked) {
    [parts.thrown, parts.ducked] = [thrown, ducked];
    return { warn };
  },
}));
vi.mock('./rules-panel.ts', () => ({ showRules() {} }));
vi.mock('./restart.ts', () => ({ showRestart() {} }));
vi.mock('./card-actions.ts', () => ({
  showCardActions(...given: unknown[]) {
    parts.actions = given[0] as Connection;
    parts.queue = given.at(-1) as Queue;
  },
}));
vi.mock('./queue.ts', async (original) => ({ ...(await original<object>()), showQueue() {} }));
vi.mock('./card-drag.ts', () => ({ showCardDrag() {} }));
vi.mock('./panels.ts', async (original) => ({ ...(await original<object>()), showPanels: (feed: Connection) => (parts.panels = feed), showTurns: (feed: Connection) => (parts.turns = feed) }));
vi.mock('./ending.ts', async (original) => ({
  ...(await original<object>()),
  showEnding(feed: Connection, _: unknown, __: unknown, leave: () => void) {
    [parts.ending, parts.leave] = [feed, leave];
  },
}));

const events = (list: unknown) => z.array(gameEventSchema).parse(list);
const moves = recorded.moves.map((move) => events(move.events));
const start = (rules: unknown, before: unknown, players = 3): ServerMessage => ({
  type: 'gameStarted',
  game: 7,
  variant: variantRulesSchema.parse(rules),
  players: ['Ana', 'Ben', 'Cleo', 'Dan', 'Eve'].slice(0, players),
  seat: 1,
  events: events(before),
});
/** The recorded game after some moves. */
const startAt = (move: number) => start(recorded.rules, moves.slice(0, move + 1).flat());
const goOn = (list: unknown): ServerMessage => ({ type: 'gameEvents', events: events(list) });

let socket: { onmessage(event: { data: string }): void; onclose(): void };
const say = (...messages: ServerMessage[]) => messages.forEach((message) => socket.onmessage({ data: JSON.stringify(message) }));
const enter = () => say({ type: 'hello', version: 1 }, { type: 'joined', code: 'H7KM2X', token: '0'.repeat(32) });
const trouble = { textContent: '' };
/** The moves that went to the server. */
let sent: object[];
let connection: Connection;
/** The panels at the top. Giving a clue is one line on someone else’s turn. */
const [discards, clues, turns, details] = [{ hidden: true }, { hidden: true }, { hidden: true }, { hidden: true }];
const at = (left: number, bottom: number) => ({ left, top: 16, right: left + 200, bottom, width: 200 });
const panels: Record<string, Pick<HTMLElement, 'hidden'> & { querySelector?: () => { hidden: boolean }; getBoundingClientRect: () => ReturnType<typeof at> }> = {
  '#discards': Object.assign(discards, { getBoundingClientRect: () => at(0, 60) }),
  '#clues': Object.assign(clues, { getBoundingClientRect: () => at(800, 60) }),
  '#turns': Object.assign(turns, { getBoundingClientRect: () => at(800, 90) }),
  '#giving': { hidden: true, querySelector: () => details, getBoundingClientRect: () => ({ ...at(400, details.hidden ? 50 : 150), top }) },
};
/** Of giving a clue. The turns push it down on a phone. */
let top = 16;
const settle = vi.fn();
/** Says that a panel has another size. */
let resize: () => void;
let step: (seconds: number) => void;
/** Of the scene. It only has snow, or no water, where a test says so. */
let setting: object;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(bomb, { strikes: 0, burning: false, exploded: false, update() {}, group: new Group(), shake: new Vector3() });
  bomb.strike.mockImplementation(() => bomb.strikes++);
  bomb.show.mockImplementation((strikes: number) => (bomb.strikes = strikes));
  trouble.textContent = '';
  sent = [];
  class Socket {
    static readonly OPEN = 1;
    readonly readyState = 1;
    onmessage = () => {};
    onclose = () => {};
    constructor() {
      socket = this;
    }
    send(text: string) {
      if (JSON.parse(text).type === 'move') sent.push(JSON.parse(text));
    }
    close() {}
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { hash: '' });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('ResizeObserver', class {
    constructor(resized: () => void) {
      resize = resized;
    }
    observe() {}
  });
  for (const panel of Object.values(panels)) panel.hidden = true;
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  const button = { addEventListener() {}, setAttribute() {} };
  const element = { hidden: true, dataset: {}, querySelectorAll: () => [button, button, button], classList: { toggle: low, add() {}, remove() {} }, querySelector: () => element, getBoundingClientRect: () => at(700, 40) };
  vi.stubGlobal('getComputedStyle', () => ({ maxHeight: '240px' }));
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {}, querySelector: (id: string) => (id === '#trouble' ? trouble : (panels[id] ?? element)) });

  const steps: ((frame: Frame) => void)[] = [];
  const place = { darkWood: new MeshStandardNodeMaterial(), arrange: settle, table: [], landing: { water: 0 } };
  setting = place;
  const [camera, cards, effects] = [new PerspectiveCamera(), new Group(), new Group()];
  const scene = { camera, cards, effects, setting: place, onFrame: (each: (frame: Frame) => void) => steps.push(each) } as unknown as GameScene;
  step = (seconds) => {
    vi.advanceTimersByTime(seconds * 1000);
    const viewport = { width: 1280, height: 800, pixelRatio: 1 };
    for (const each of steps) each({ viewport, seconds: 0, delta: seconds, still: false } as Frame);
  };
  connection = connect('wss://hanabi.test/socket');
  showGame(connection, scene, {} as HTMLCanvasElement, { play: hear, call() {}, hush() {}, loop() {}, background: () => true, setBackground() {}, celebrate() {}, position: () => undefined });
  enter();
});
afterEach(() => vi.useRealTimers());

/** Long enough for all cards to arrive. */
const ARRIVED = (WAIT + FLIGHT) / 1000 + 0.01;
const discarded = () => parts.panels.view().game!.state.discardStacks.flat().length;

test('a firework goes off only once a completed stack’s last card has landed', () => {
  say(startAt(0));
  step(0);
  moves.forEach((move, i) => {
    if (i === 0) return;
    say(goOn(move));
    const completes = [14, 22, 28, 40, 45].includes(i);
    expect(launch).not.toHaveBeenCalled();
    step(ARRIVED);
    expect(launch).toHaveBeenCalledTimes(completes ? 1 : 0);
    launch.mockClear();
  });
});

test('a wrong card burns the fuse first, and then goes to the discards', () => {
  say(startAt(33));
  step(0);
  const before = discarded();
  say(goOn(moves[34]));
  step(0.1);
  expect([bomb.strikes, discarded()]).toEqual([0, before]);
  step(ARRIVED);
  expect([bomb.strikes, discarded()]).toEqual([1, before]);
  bomb.burning = true;
  step(ARRIVED);
  expect(discarded()).toBe(before);
  bomb.burning = false;
  step(0);
  step(ARRIVED);
  expect(discarded()).toBe(before + 1);
});

test('the end waits for the bomb, but not when coming back to a finished game', () => {
  const { rules, before, last } = games.strikes;
  say(start(rules, before, 2));
  step(0);
  expect(bomb.strikes).toBe(2);
  say(goOn(last));
  step(ARRIVED);
  expect(bomb.strikes).toBe(3);
  const unseen = connection.view().game!.state.discardStacks.flat().length - 1;
  expect(parts.ending.view().game).toBeUndefined();
  step(10);
  expect(parts.ending.view().game).toBeDefined();
  expect(discarded()).toBe(unseen); // The last wrong card blew up with the table.

  say(start(rules, [...before, ...last], 2));
  step(0);
  expect(bomb.strike).toHaveBeenCalledOnce();
  expect(parts.ending.view().game).toBe(connection.view().game);
});

test('the bomb hides the lives left in "Throw It in a Hole" only', () => {
  const rules = { ...recorded.rules, variant: { ...recorded.rules.variant, throwItInAHole: true } };
  say(start(rules, moves[0]));
  step(0);
  expect(bomb.secret).toBe(true);
  say(startAt(0));
  step(0);
  expect(bomb.secret).toBe(false);
});

test('the end never shows before the bomb when several strikes come at once', () => {
  const { rules, before, last } = games.strikes;
  const first = before.findIndex(({ type }) => type === 'misplay');
  say(start(rules, before.slice(0, first), 2));
  step(0);
  say(goOn([...before.slice(first), ...last]));
  for (let i = 0; i < 4; i++) {
    step(ARRIVED);
    expect(parts.ending.view().game).toBeUndefined();
  }
  expect(bomb.strikes).toBe(3);
});

test('the end waits for the last firework', () => {
  say(startAt(44));
  step(0);
  say(goOn(moves[45]));
  step(ARRIVED);
  expect(launch).toHaveBeenCalledOnce();
  step(1);
  expect(parts.ending.view().game).toBeUndefined();
  step(5);
  expect(parts.ending.view().game).toBeDefined();
});

/** The sounds since the last time. */
const heard = () => hear.mock.calls.splice(0).map(([effect]) => effect as string);

test('every move is heard, and a win has its own music', () => {
  say(startAt(0));
  step(ARRIVED);
  expect(heard()).toEqual(['deal']);
  const sounds = moves.slice(1).map((move) => {
    say(goOn(move));
    const atOnce = heard();
    step(ARRIVED);
    // A wrong card lands after the bomb.
    step(ARRIVED);
    step(ARRIVED);
    return [atOnce, heard()];
  });
  expect(sounds.slice(0, 45).map(([atOnce, later]) => [...atOnce!, '-', ...later!].join(' '))).toMatchInlineSnapshot(`
    [
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "clue -",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "clue -",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "card-draw - card-play",
      "card-draw blind - card-play firework",
      "card-draw blind - card-play",
      "clue -",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "clue -",
      "card-draw blind - card-play",
      "card-draw - card-play firework",
      "clue -",
      "card-draw - card-discard",
      "card-draw - card-play",
      "clue -",
      "clue -",
      "card-draw - card-play firework",
      "card-draw - card-discard",
      "clue -",
      "card-draw blind - card-play",
      "card-draw blind - card-play",
      "clue -",
      "card-draw - fuse card-discard",
      "clue -",
      "clue -",
      "clue -",
      "card-draw - card-discard",
      "clue -",
      "card-draw blind - card-play firework",
      "card-draw - card-discard",
      "clue -",
      "card-draw blind - card-play",
      "card-draw - card-discard",
      "card-draw blind - card-play win-fireworks win-music yay",
    ]
  `);
});

test('the deal is heard when a game starts or restarts, but not on coming back to one', () => {
  const game = (number: number, move: number) => say({ ...startAt(move), game: number } as ServerMessage);
  game(7, 0);
  expect(heard()).toEqual(['deal']);
  game(7, 0);
  expect(heard()).toEqual([]);
  game(8, 0);
  expect(heard()).toEqual(['deal']);
  game(9, 5);
  expect(heard()).toEqual([]);
});

/** Someone restarts, and the server deals game 8. */
const restart = (seat: 0 | 2) => say({ type: 'restarted', seat }, { ...startAt(0), game: 8 } as ServerMessage);
/** Seconds, in frames as long as the longest. */
const wait = (seconds: number) => {
  for (let i = 0; i < seconds * 10; i++) step(0.1);
};

test('a restart flips the table first, and then deals the new game', () => {
  say(startAt(3));
  step(0);
  hear.mockClear();
  restart(2); // Cleo, who is next to Ben.
  expect(heard()).toEqual(['table-flip']);
  expect(play.mock.calls).toEqual([[1, 'flip']]);
  expect(setTurn).toHaveBeenLastCalledWith(1);
  wait(FLIP.heave + 0.1);
  expect(play.mock.calls.slice(1)).toEqual([[0, 'startle'], [2, 'startle']]);
  // Nobody can move in the old game any more.
  expect(parts.actions.view().game!.number).toBe(7);
  expect(parts.actions.send({ type: 'move', game: 7, action: { type: 'discard', order: 0 } } as never)).toBe(false);
  expect(sent).toEqual([]);
  wait(FLIP.end - FLIP.heave - 0.3);
  expect(parts.panels.view().game!.number).toBe(7);
  expect(heard()).toEqual([]);
  wait(0.3);
  expect(parts.panels.view().game!.number).toBe(8);
  expect(parts.actions.view().game).toBe(connection.view().game);
  expect(heard()).toEqual(['deal']);
  expect(rest).toHaveBeenCalled();
});

test('the new game is dealt after a flip, also when someone has moved in it already', () => {
  say(startAt(3));
  step(0);
  restart(2);
  heard();
  say({ ...startAt(2), game: 8 } as ServerMessage);
  wait(FLIP.end + 0.1);
  expect(parts.actions.view().game!.number).toBe(8);
  expect(heard()).toEqual(['deal']);
});

test('the new game is dealt once everyone has walked to their new places', () => {
  const player = (name: string, avatar: 'fox' | 'bear' | 'dog') => ({ name, avatar, connected: true, holdsSeat: true });
  const players = [player('Cleo', 'dog'), player('Ana', 'fox'), player('Ben', 'bear')];
  const room = (seat: number): ServerMessage => ({ type: 'room', seat, players, watchers: [], host: 1, variant: 'r', setting: 'river' }) as ServerMessage;
  say(room(2), startAt(3));
  step(0);
  hear.mockClear();
  seat.mockReturnValue(2);
  // Others sit on both sides of you now.
  const game = startAt(0) as Extract<ServerMessage, { type: 'gameStarted' }>;
  say({ type: 'restarted', seat: 0 }, { ...game, game: 8, players: [game.players[1]!, game.players[0]!, game.players[2]!] } as ServerMessage);
  wait(FLIP.end + 0.1);
  seat.mockReturnValue(0);
  expect(seat.mock.lastCall![1]).toBe(true);
  expect(hear.mock.calls.filter(([sound]) => sound === 'deal')).toEqual([['deal', 2]]);
});

test('a restart after the end of a game flips nothing', () => {
  const { rules, players, before, last } = games.deck;
  say(start(rules, before, players));
  say(goOn(last));
  step(0);
  hear.mockClear();
  play.mockClear();
  restart(0);
  expect(parts.actions.view().game!.number).toBe(8);
  expect(heard()).toEqual(['deal']);
  expect(play).not.toHaveBeenCalled();
});

test('losing the connection or going back to the lobby ends the flip at once', () => {
  say(startAt(3));
  step(0);
  restart(0);
  step(0.1);
  say({ type: 'returnedToLobby', seat: 0 });
  expect(parts.actions.view().game).toBe(undefined);
  say(startAt(3));
  step(0);
  restart(0);
  step(0.1);
  expect(parts.actions.view().game!.number).toBe(7);
  socket.onclose();
  expect(parts.actions.view().game!.number).toBe(8);
});

test('a game that ends without a blast or the highest score has a nope and then sad music', () => {
  const list = Object.entries(games).map(([name, { rules, players, before, last }]) => {
    say(start(rules, before, players));
    step(0);
    heard();
    say(goOn(last));
    for (let i = 0; i < 18; i++) step(1);
    const live = heard();
    say(start(rules, [...before, ...last], players));
    for (let i = 0; i < 18; i++) step(1);
    return [name, live.join(' '), heard().join(' ')];
  });
  expect(list).toMatchInlineSnapshot(`
    [
      [
        "deck",
        "blind card-play firework nope imperfect-end",
        "",
      ],
      [
        "strikes",
        "card-draw blind fuse",
        "",
      ],
      [
        "noPoints",
        "card-draw card-play firework nope imperfect-end",
        "",
      ],
      [
        "hole",
        "blind card-play",
        "",
      ],
    ]
  `);
});

test('after a score that isn’t perfect, everyone is angry and then says nope before the score, but not on coming back later', () => {
  const { rules, players, before, last } = games.deck;
  say(start(rules, before, players));
  step(0);
  say(goOn(last));
  while (!play.mock.calls.length) step(0.1);
  const all = (action: string) => Array.from({ length: players }, (_, place) => [place, action, false]);
  expect(play.mock.calls).toEqual(all('angry'));
  step(3.5);
  expect(play).toHaveBeenCalledTimes(players); // The slowest is still angry.
  step(0.3);
  expect(play.mock.calls).toEqual([...all('angry'), ...all('nope')]);
  step(2.5);
  expect(parts.ending.view().game).toBeUndefined();
  expect(heard()).not.toContain('imperfect-end');
  step(0.5);
  step(0);
  expect(parts.ending.view().game).toBeDefined();
  expect(heard()).toEqual(['imperfect-end']);
  for (let i = 0; i < 9; i++) step(1);
  expect(play).toHaveBeenCalledTimes(2 * players);

  play.mockClear();
  say(start(rules, [...before, ...last], players));
  for (let i = 0; i < 18; i++) step(1);
  expect(play).not.toHaveBeenCalled();
  expect(parts.ending.view().game).toBeDefined();
});

test('nobody goes on being angry in a new game', () => {
  const { rules, players, before, last } = games.deck;
  say(start(rules, before, players));
  step(0);
  say(goOn(last));
  while (!play.mock.calls.length) step(0.1);
  play.mockClear();
  say({ ...start(rules, before, players), game: 8 } as ServerMessage);
  heard();
  for (let i = 0; i < 18; i++) step(1);
  expect(play).not.toHaveBeenCalled();
  expect(heard()).toEqual([]);
});

test('a trumpet for each discard that lowers the best score still possible', () => {
  const { rules, players, before, last } = games.noPoints;
  const list = [...before, ...last];
  const first = list.findIndex(({ type }) => type === 'turn');
  say(start(rules, list.slice(0, first), players));
  step(0);
  const best = () => connection.view().game!.state.stats.maxScore;
  let lost = 0;
  for (let from = first; from < list.length; ) {
    const next = list.findIndex(({ type }, i) => i > from && type === 'turn');
    const to = next < 0 ? list.length : next;
    const old = best();
    say(goOn(list.slice(from, to)));
    for (let i = 0; i < 3; i++) step(ARRIVED);
    expect(heard().includes('danger-discard')).toBe(best() < old);
    lost += Number(best() < old);
    from = to;
  }
  expect(lost).toBe(1);
});

test('a win is heard as one even while a wrong card waits for the bomb', () => {
  say(startAt(44));
  step(0);
  heard();
  bomb.burning = true;
  // Your own card, which isn't the one that wins.
  const { state, seat: you } = connection.view().game!;
  const winning = moves[45]!.find(({ type }) => type === 'play') as { order: number };
  const [holder, order] = state.hands.flatMap((hand, player) => hand.map((each) => [player, each] as const)).find(([, each]) => each !== winning.order)!;
  expect(you).toBe(1);
  const identity = { suitIndex: 0, rank: 1 };
  say(goOn([{ type: 'misplay', playerIndex: holder, order, identity }]));
  say(goOn(moves[45]));
  step(ARRIVED);
  step(ARRIVED);
  step(RISE);
  expect(heard().filter((effect) => /^win|yay/.test(effect))).toEqual(['win-fireworks', 'win-music', 'yay']);
});

test('the bomb is heard once it blows up, and everyone sobs over it, but not on coming back later', () => {
  const { rules, before, last } = games.strikes;
  say(start(rules, before, 2));
  step(0);
  say(goOn(last));
  bomb.update = () => void (bomb.exploded = bomb.strikes === 3);
  for (let i = 0; i < 9; i++) step(ARRIVED);
  expect(hear).toHaveBeenLastCalledWith('sob', 3); // Again as the first one ends.
  expect(heard()).toEqual(['card-draw', 'blind', 'fuse', 'explosion', 'sob', 'sob']);
  const { players } = connection.view().game!;
  expect(play.mock.calls).toEqual(players.map((_, place) => [place, 'sob', true]));
  expect(pour).not.toHaveBeenCalled();

  play.mockClear();
  bomb.exploded = false;
  say(start(rules, [...before, ...last], 2));
  for (let i = 0; i < 9; i++) step(ARRIVED);
  expect(bomb.exploded).toBe(true);
  expect(heard()).toEqual([]);
  expect(play).not.toHaveBeenCalled();
});

test('the explosion has no splashes in a setting without water', () => {
  Object.assign(setting, { dry: true });
  const { rules, before, last } = games.strikes;
  say(start(rules, before, 2));
  step(0);
  say(goOn(last));
  bomb.update = () => void (bomb.exploded = bomb.strikes === 3);
  for (let i = 0; i < 9; i++) step(ARRIVED);
  expect(heard().filter((effect) => effect.startsWith('explosion'))).toEqual(['explosion-dry']);
});

test('it rains once everyone cries, on what is left of the table after the bomb', () => {
  say(startAt(0));
  step(0);
  parts.act(0, 'sob');
  expect(pour).not.toHaveBeenCalled();
  allCry.mockReturnValue(true);
  parts.act(1, 'yay');
  expect(pour).not.toHaveBeenCalled();
  parts.act(1, 'sob');
  expect(pour.mock.calls).toEqual([[false, false]]);
  bomb.exploded = true;
  parts.act(2, 'sob');
  expect(pour.mock.calls).toEqual([[false, false], [true, false]]);
  allCry.mockReturnValue(false);
});

test('nobody sobs over the bomb in a new game, or once you leave', () => {
  const { rules, before, last } = games.strikes;
  for (const next of [() => say(start(rules, before, 2)), () => connection.forgetSeat()]) {
    enter();
    say(start(rules, before, 2));
    step(0);
    say(goOn(last));
    bomb.exploded = false;
    bomb.update = () => void (bomb.exploded = bomb.strikes === 3);
    while (!bomb.exploded) step(ARRIVED);
    expect(heard()).toContain('explosion');
    rest.mockClear();
    next();
    // Nor do they go on with what they were doing.
    expect(rest).toHaveBeenCalledOnce();
    for (let i = 0; i < 9; i++) step(ARRIVED);
    expect(play).not.toHaveBeenCalled();
  }
});

test('the start screen replaces the game after a link to another room', () => {
  say(startAt(5));
  step(0);
  location.hash = '#ABCDEF';
  window.dispatchEvent(new Event('hashchange'));
  step(0);
  expect(parts.panels.view().game).toBeUndefined();
  location.hash = '';
  window.dispatchEvent(new Event('hashchange'));
  step(0);
  expect(parts.panels.view().game).toBe(connection.view().game);
});

test('a tab whose seat is in use elsewhere shows no game and can’t give up the seat', () => {
  say(startAt(5));
  step(0);
  const forget = vi.spyOn(connection, 'forgetSeat');
  say({ type: 'error', code: 'openedElsewhere' });
  step(0);
  expect([parts.actions, parts.panels].map((part) => part.view().game)).toEqual([undefined, undefined]);
  parts.leave();
  expect(forget).not.toHaveBeenCalled();
});

test('seats everyone’s own animal clockwise from you, whatever order the room has', () => {
  const player = (name: string, avatar: 'fox' | 'bear' | 'dog') => ({ name, avatar, connected: true, holdsSeat: true });
  const players = [player('Cleo', 'dog'), player('Ana', 'fox'), player('Ben', 'bear')];
  say({ type: 'room', seat: 2, players, watchers: [], host: 1, variant: 'r', setting: 'river' }, startAt(0));
  expect(seat.mock.lastCall![0]).toEqual([{ avatar: 'bear', name: 'Ben' }, { avatar: 'dog', name: 'Cleo' }, { avatar: 'fox', name: 'Ana' }]);
  expect(setTurn).toHaveBeenLastCalledWith(2); // Ana starts.
  say(goOn(moves[1]));
  expect(setTurn).toHaveBeenLastCalledWith(0);
  expect(seat).toHaveBeenCalledOnce();
  expect(setAway).toHaveBeenLastCalledWith([]);
  const [cleo, ...others] = players;
  say({ type: 'room', seat: 2, players: [{ ...cleo!, connected: false }, ...others], watchers: [], host: 1, variant: 'r', setting: 'river' });
  expect(setAway).toHaveBeenLastCalledWith([1]);
  expect(seat).toHaveBeenCalledOnce();
  parts.act(1, 'wave');
  expect(play).toHaveBeenLastCalledWith(1, 'wave', false);
  expect(hear).toHaveBeenLastCalledWith('wave');
  // Each is angry in its own voice.
  parts.act(1, 'angry');
  expect(hear).toHaveBeenLastCalledWith('angry-dog');
  // Someone who watches also sees when the player in front of them is away.
  const { seat: _, ...watched } = startAt(0) as Extract<ServerMessage, { type: 'gameStarted' }>;
  say({ type: 'room', players: [cleo!, others[1]!, { ...others[0]!, connected: false }], watchers: [{ name: 'Dan', avatar: 'sheep' }, { name: 'Eve', avatar: 'cow' }, { name: 'Fay' }], watcher: 1, host: 1, variant: 'r', setting: 'river' }, watched);
  expect(setAway).toHaveBeenLastCalledWith([0]);
  // Those who watch are there too, once they have an animal.
  expect(watch).toHaveBeenLastCalledWith([{ name: 'Eve', avatar: 'cow' }, { name: 'Dan', avatar: 'sheep' }]);
  parts.act(4, 'angry');
  expect(play).toHaveBeenLastCalledWith(4, 'angry', false);
  expect(hear).toHaveBeenLastCalledWith('angry-sheep');
});

test('says when a move was refused, and when the connection is lost', () => {
  say(startAt(1));
  const error: ServerMessage = { type: 'error', code: 'illegalMove' };
  say(error);
  expect(trouble.textContent).toBe(''); // About something else.
  const move = { type: 'move', game: 7, action: { type: 'play', order: 5 } } as unknown as Parameters<Connection['send']>[0];
  parts.actions.send(move);
  say(error);
  expect(trouble.textContent).toMatch('didn’t go through');
  parts.actions.send(move);
  expect(trouble.textContent).toBe('');
  say(error);
  vi.advanceTimersByTime(7000);
  expect(trouble.textContent).toBe('');
  socket.onclose();
  expect(trouble.textContent).toBe('Reconnecting…');
  const forget = vi.spyOn(connection, 'forgetSeat');
  parts.leave(); // Another tab may be in the seat.
  expect(forget).not.toHaveBeenCalled();
});

test('says when a move got lost with the connection, but not when it arrived', () => {
  const reconnect = (move: number) => {
    socket.onclose();
    vi.advanceTimersByTime(60_000);
    enter();
    say(startAt(move));
  };
  const move = { type: 'move', game: 7, action: { type: 'play', order: 5 } } as unknown as Parameters<Connection['send']>[0];
  say(startAt(1));
  reconnect(1);
  expect(trouble.textContent).toBe('');
  parts.actions.send(move);
  reconnect(1);
  expect(trouble.textContent).toMatch('didn’t go through');
  parts.actions.send(move);
  reconnect(2);
  expect(trouble.textContent).toBe('');
});

test('fireworks keep clear of the panels as they are, and the moon of the most room they take', () => {
  say(startAt(0));
  for (const panel of Object.values(panels)) panel.hidden = false;
  const seen = (hidden: boolean) => {
    details.hidden = hidden;
    resize();
    step(0);
    return [arrange, settle].map((mock) => mock.mock.lastCall![0]);
  };
  const longest = [0, 800].map((left) => ({ left, top: 16, right: left + 200, bottom: 256 }));
  expect(seen(true)).toEqual([[at(0, 60), at(800, 60), at(800, 90), at(400, 50)], expect.objectContaining({ panels: longest })]);
  const moon = expect.objectContaining({ panels: [...longest, { left: 400, top: 16, right: 600, bottom: 150 }] });
  expect(seen(false)).toEqual([[at(0, 60), at(800, 60), at(800, 90), at(400, 150)], moon]);
  top = 90;
  expect(seen(false)[1]).toEqual(moon); // What is above it is covered as well.
  top = 16;
  expect(seen(true)[1]).toEqual(moon); // It doesn't move with the turns.
  window.dispatchEvent(new Event('resize'));
  step(0);
  expect(settle.mock.lastCall![0]).toMatchObject({ panels: longest });
});

test('the moon keeps clear of the turns too where they are beside the clues', () => {
  say(startAt(0));
  for (const panel of Object.values(panels)) panel.hidden = false;
  const beside = vi.spyOn(panels['#turns']!, 'getBoundingClientRect').mockReturnValue(at(1008, 40));
  window.dispatchEvent(new Event('resize'));
  step(0);
  expect(settle.mock.lastCall![0].panels[1]).toEqual({ left: 800, top: 16, right: 1208, bottom: 256 });
  beside.mockRestore();
});

test('the moon keeps clear of the tabs of the clues and turns, even folded up', () => {
  say(startAt(0));
  for (const panel of Object.values(panels)) panel.hidden = false;
  const nowhere = { left: 0, top: 0, right: 0, bottom: 0, width: 0 };
  const folded = ['#clues', '#turns'].map((id) => vi.spyOn(panels[id]!, 'getBoundingClientRect').mockReturnValue(nowhere));
  window.dispatchEvent(new Event('resize'));
  step(0);
  expect(settle.mock.lastCall![0].panels[1]).toEqual({ left: 700, top: 16, right: 900, bottom: 256 });
  expect(arrange.mock.lastCall![0]).not.toContain(nowhere); // Or a corner of the sky would have no fireworks.
  for (const list of folded) list.mockRestore();
});

test('giving a clue waits until the firework of a completed stack is out', () => {
  say(startAt(13));
  step(0);
  expect(hold).toHaveBeenLastCalledWith(false);
  say(goOn(moves[14])); // It completes a stack.
  expect(hold).toHaveBeenLastCalledWith(true); // At once.
  expect(low).toHaveBeenLastCalledWith('low', true);
  step(ARRIVED);
  step(LIFETIME - 1);
  expect(hold).toHaveBeenLastCalledWith(true);
  step(1);
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(low).toHaveBeenLastCalledWith('low', false);

  say(startAt(13));
  step(0);
  say(goOn(moves[14]));
  step(ARRIVED);
  say({ ...startAt(0), game: 8 } as ServerMessage);
  expect(hold).toHaveBeenLastCalledWith(false);
});

test('a queued move waits until the last one has come to rest, and while you look back', () => {
  say(startAt(18));
  step(0);
  const action = { type: 'play', order: connection.view().game!.state.hands[1]![0]! } as const;
  parts.queue.add(action);
  say(goOn(moves[19])); // Then it is your turn.
  expect(parts.queue.view()?.state).toBe('going');
  step(0);
  parts.look(4);
  step(ARRIVED);
  step(PAUSE / 1000);
  step(PAUSE / 1000);
  expect(sent).toEqual([]);
  parts.look();
  for (let i = 0; i < 5; i++) step(ARRIVED);
  expect(sent).toEqual([{ type: 'move', game: 7, action }]);
});

test('a win starts with the firework of the last stack, even if another one is overdue', () => {
  // As the last stack is that of the first suit in the recorded game, the first two change places.
  const swapped = (list: unknown) => JSON.parse(JSON.stringify(list), (key, value) => (key === 'suitIndex' && value < 2 ? 1 - value : value));
  say(start(recorded.rules, swapped(moves.slice(0, 40).flat())));
  step(0);
  say(goOn(swapped(moves[40])));
  vi.advanceTimersByTime(ARRIVED * 1000);
  say(goOn(swapped(moves.slice(41).flat())));
  hear.mockClear();
  for (let i = 0; i < 5; i++) step(1);
  expect(launch.mock.calls.map(([, suit]) => suit).slice(0, 4)).toEqual([3, 1, 2, 3]);
  expect(hear.mock.calls.filter(([name]) => name === 'win-music')).toHaveLength(1);
});

test('a win sets off many fireworks and everyone cheers once, but not for someone who comes back later, and a new game ends them', () => {
  say(startAt(45));
  for (let i = 0; i < 5; i++) step(1);
  expect(launch).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalled();

  say(startAt(0));
  say(startAt(44));
  step(0);
  say(goOn(moves[45]));
  while (!heard().includes('win-fireworks')) step(0.1);
  step(RISE - 0.2);
  expect(play).not.toHaveBeenCalled(); // Only once the first firework bursts.
  for (let i = 0; i < 5; i++) step(1);
  expect(launch.mock.calls.length).toBeGreaterThan(4);
  expect(play.mock.calls).toEqual([0, 1, 2].map((place) => [place, 'yay', false]));
  expect(parts.ending.view().game).toBeDefined();
  launch.mockClear();
  say({ ...startAt(0), game: 8 } as ServerMessage);
  for (let i = 0; i < 5; i++) step(1);
  expect(launch).not.toHaveBeenCalled();
});

test('the time of a player’s turns goes on at their place, also while someone looks back', () => {
  say(startAt(0), { type: 'turnTimes', times: [5000, 0, 61_000] });
  step(0);
  expect(setTime).toHaveBeenLastCalledWith(undefined);
  parts.people.time(0); // It is Ana's turn. You are in seat 1, so she is the last clockwise.
  step(3);
  expect(setTime).toHaveBeenLastCalledWith({ seat: 2, time: '0:08' });
  say(goOn(moves[1]), { type: 'turnTimes', times: [8200, 0, 61_000] });
  step(4);
  expect(setTime).toHaveBeenLastCalledWith({ seat: 2, time: '0:08' });
  parts.look(0);
  parts.people.time(1);
  step(1);
  expect(setTime).toHaveBeenLastCalledWith({ seat: 0, time: '0:05' });
  parts.people.time(2);
  step(1);
  expect(setTime).toHaveBeenLastCalledWith({ seat: 1, time: '1:01' });
});

test.each(['a win', ...Object.keys(games)] as const)('nobody’s time goes on once the game is over: %s', (ending) => {
  const { rules, players, before, last } = ending === 'a win'
    ? { rules: recorded.rules, players: 3, before: moves.slice(0, 45).flat(), last: moves[45] }
    : games[ending as keyof typeof games];
  const times = Array<number>(players).fill(60_000);
  say(start(rules, before, players), { type: 'turnTimes', times });
  step(0);
  say(goOn(last), { type: 'turnTimes', times });
  for (let seat = 0; seat < players; seat++) {
    parts.people.time(seat);
    step(5);
    expect(setTime).toHaveBeenLastCalledWith({ seat: (seat - 1 + players) % players, time: '1:00' });
  }
});

test('looking back shows the table as it was, while the turns go on', () => {
  say(startAt(10));
  step(0);
  const now = connection.view().game!;
  parts.look(4);
  const then = parts.panels.view().game!;
  expect(then.past).toBe(4);
  expect(then.state).toBe(now.earlier[4]!.state);
  expect(parts.actions.view().game).toBe(then);

  say(goOn(moves[11]));
  step(ARRIVED);
  expect(parts.panels.view().game).toBe(then);
  expect(parts.turns.view().game).toBe(connection.view().game);

  parts.look();
  expect(parts.panels.view().game).toBe(connection.view().game);
  // The table is as it is now after the last turn.
  parts.look(11);
  expect(parts.panels.view().game!.past).toBeUndefined();
  expect(launch).not.toHaveBeenCalled();
});

test('the last move ends looking back, so that everyone sees the bomb blow up', () => {
  const { rules, before, last } = games.strikes;
  say(start(rules, before, 2));
  step(0);
  parts.look(1);
  expect(bomb.strikes).toBe(0);
  say(goOn(last));
  expect(bomb.strikes).toBe(2);
  step(ARRIVED);
  expect(bomb.strike).toHaveBeenCalledOnce();
  step(10);
  const ended = parts.ending.view();
  expect(ended.game).toBe(connection.view().game);

  // Afterwards the bomb and the table are whole again for as long as someone looks back.
  parts.look(1);
  step(1);
  expect(bomb.strikes).toBe(0);
  expect(parts.ending.view()).toBe(ended);
  parts.look();
  expect(bomb.strikes).toBe(3);
  expect(bomb.strike).toHaveBeenCalledOnce();
});

test('a new game ends looking back', () => {
  say(startAt(10));
  step(0);
  parts.look(4);
  say(startAt(0));
  expect(parts.actions.view().game).toBe(connection.view().game);
});

test('a snowball is thrown and heard as its snow is scooped up, and a new game ends it', () => {
  say(startAt(0));
  parts.thrown(1, 2);
  expect(throwAt.mock.calls).toEqual([[1, 2]]);
  expect(hear).toHaveBeenCalledWith('snowball-scoop', expect.any(Number));
  stopSnow.mockClear();
  say({ ...startAt(0), game: 8 } as ServerMessage);
  step(0);
  expect(stopSnow).toHaveBeenCalled();
});

test('a duck is shown, and the button for it knows of what is on its way', () => {
  say(startAt(0));
  parts.ducked(2);
  expect(play.mock.calls).toEqual([[2, 'duck']]);
  step(0);
  expect(comesAt).toHaveBeenLastCalledWith(0);
  expect(warn).toHaveBeenLastCalledWith(false);
  comesAt.mockReturnValueOnce(true);
  step(0);
  expect(warn).toHaveBeenLastCalledWith(true);
});

test('in the snow, whoever plays a wrong card gets a snowball from the snowman once the bomb is quiet', () => {
  const wrong = moves[34]!.find(({ type }) => type === 'misplay') as { playerIndex: number };
  for (const snowballs of [undefined, {}]) {
    Object.assign(setting, { snowballs });
    say(startAt(33));
    step(0);
    say(goOn(moves[34]));
    step(ARRIVED);
    bomb.burning = true;
    step(1);
    expect(throwFromAside).not.toHaveBeenCalled();
    bomb.burning = false;
    step(0);
    step(ARRIVED);
  }
  expect(throwFromAside.mock.calls).toEqual([[(wrong.playerIndex - 1 + 3) % 3]]);
});

test('nobody throws anything for the last life, or on coming back to a game', () => {
  Object.assign(setting, { snowballs: {} });
  const { rules, before, last } = games.strikes;
  say(start(rules, before, 2));
  step(0);
  step(ARRIVED);
  say(goOn(last));
  for (let i = 0; i < 4; i++) step(ARRIVED);
  expect(bomb.strikes).toBe(3);
  expect(throwFromAside).not.toHaveBeenCalled();
});
