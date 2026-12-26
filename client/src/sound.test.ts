import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EFFECTS, LOOPS, makeSounds, PARTY } from './sound';

/** What was started: the file, when, and whether it loops. */
let started: { file: string; at: number; loop: boolean; stopped?: number }[];
let contexts: FakeContext[];
/** Ends the last effect. */
let ended: () => void;
let stored: Map<string, string>;
let missing: Set<string>;
let page: EventTarget & { hidden: boolean };

class FakeContext {
  onstatechange = () => {};
  #state = 'suspended';
  get state() {
    return this.#state;
  }
  set state(state) {
    this.#state = state;
    this.onstatechange();
  }
  currentTime = 10;
  destination = {};
  constructor(...offline: unknown[]) {
    if (!offline.length) contexts.push(this);
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  async decodeAudioData(file: string) {
    return { file };
  }
  createGain() {
    const gain = { setValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} };
    const node = { gain, connect: (to: unknown) => to, ended() {}, disconnect: () => node.ended() };
    return node;
  }
  createBufferSource() {
    let mine: (typeof started)[number] | undefined;
    return {
      buffer: undefined as unknown as { file: string },
      loop: false,
      set onended(listener: () => void) {
        ended = listener;
      },
      connect(to: { ended?: () => void }) {
        if (to.ended) to.ended = () => (mine!.stopped = 0);
        return to;
      },
      disconnect: () => (mine!.stopped = 0),
      start(at: number) {
        mine = { file: this.buffer.file, at, loop: this.loop };
        started.push(mine);
      },
      stop: (at: number) => (mine!.stopped = at),
    };
  }
}

class FakeButton extends EventTarget {
  title = '';
  pressed = '';
  setAttribute(_: string, value: string) {
    this.pressed = value;
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve));
const nameOf = (url: string) => /([\w-]+)\.mp3/.exec(url)![1]!;

beforeEach(() => {
  [started, contexts, stored, missing] = [[], [], new Map(), new Set()];
  page = Object.assign(new EventTarget(), { hidden: false });
  const events = new EventTarget();
  vi.stubGlobal('document', page);
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  vi.stubGlobal('dispatchEvent', events.dispatchEvent.bind(events));
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('OfflineAudioContext', FakeContext);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal('fetch', async (url: string) => ({ ok: !missing.has(nameOf(url)), arrayBuffer: async () => nameOf(url) }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setUp(after?: Promise<unknown>) {
  const button = new FakeButton();
  return { button, sounds: makeSounds(button as unknown as HTMLButtonElement, after) };
}
async function tap(on?: EventTarget) {
  on?.dispatchEvent(new Event('click'));
  dispatchEvent(new Event('click'));
  await settle();
}

test('every sound has a file, and there are no others', () => {
  const names = [...EFFECTS, ...Object.keys(LOOPS), PARTY.file].map((name) => `./sounds/${name}.mp3`);
  expect(Object.keys(import.meta.glob('./sounds/*.mp3')).sort()).toEqual(names.sort());
});

test.each(['loads', 'fails'])('nothing is downloaded until the table %s, and then what was asked for plays', async (how) => {
  const asked = vi.spyOn(globalThis, 'fetch');
  let finish = () => {};
  const table = new Promise<void>((resolve, reject) => (finish = how === 'loads' ? resolve : () => reject(new Error('offline'))));
  const { sounds } = setUp(table);
  sounds.loop('lake', true);
  await tap();
  expect(asked).not.toHaveBeenCalled();
  finish();
  await settle();
  expect(asked).toHaveBeenCalledTimes(EFFECTS.length + 1);
  expect(started).toEqual([{ file: 'lake', at: 0, loop: true }]);
});

test('nothing plays before the first tap, and loops asked for earlier start with it', async () => {
  const { sounds } = setUp();
  sounds.loop('lake', true);
  sounds.play('clue');
  await settle();
  expect([contexts, started]).toEqual([[], []]);
  await tap();
  expect(started).toEqual([{ file: 'lake', at: 0, loop: true }]);
  sounds.play('clue');
  sounds.play('firework', 0.4);
  expect(started.slice(1)).toEqual([{ file: 'clue', at: 10, loop: false }, { file: 'firework', at: 10.4, loop: false }]);
});

test('a loop runs once however often it is asked for, and stops', async () => {
  const { sounds } = setUp();
  await tap();
  for (let i = 0; i < 3; i++) sounds.loop('lake', true);
  await settle();
  await tap();
  sounds.loop('lake', false);
  expect(started).toEqual([{ file: 'lake', at: 0, loop: true, stopped: 11.5 }]);
  // Off again before it has loaded.
  sounds.loop('river', true);
  sounds.loop('river', false);
  await settle();
  expect(started).toHaveLength(1);
});

test('at the rave a completed stack brings other music, which starts on a beat and gives way to the loop on a bar', async () => {
  const beat = LOOPS.rave.seconds / 128;
  const { sounds } = setUp();
  sounds.celebrate(); // Nothing plays yet.
  sounds.loop('rave', true);
  await tap();
  // Started at 10.
  contexts[0]!.currentTime = 10 + 5.3 * beat;
  expect(sounds.position('rave')).toBeCloseTo(5.3 * beat);
  sounds.celebrate();
  await settle();
  const [, first] = started;
  expect(first).toMatchObject({ file: 'rave-party', loop: false });
  expect(first!.at).toBeCloseTo(10 + 6 * beat);
  expect((first!.stopped! - 0.1 - 10) / beat).toBeCloseTo(40);
  // Another stack goes on with it, without a second build-up.
  contexts[0]!.currentTime = 10 + 20.5 * beat;
  sounds.celebrate();
  await settle();
  expect(first!.stopped).toBeCloseTo(10 + 21 * beat);
  expect((started[2]!.stopped! - 0.1 - 10) / beat).toBeCloseTo(48);
  sounds.loop('rave', false);
  expect([started[2]!.stopped, sounds.position('rave')]).toEqual([0, undefined]);
});

test('when the clock of the sound stands still though it says that it runs, nothing keeps to it, and the next tap starts it again', async () => {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const { sounds } = setUp();
  sounds.loop('rave', true);
  await tap();
  const [audio] = contexts;
  const states: string[] = [];
  const show = audio!.onstatechange;
  audio!.onstatechange = () => {
    states.push(audio!.state);
    show();
  };
  audio!.currentTime = 11;
  expect(sounds.position('rave')).toBeCloseTo(1);
  now += 100;
  expect(sounds.position('rave')).toBeCloseTo(1);
  await tap();
  expect(states).not.toContain('suspended');
  now += 1000;
  expect(sounds.position('rave')).toBeUndefined();
  await tap();
  expect(states.slice(-2)).toEqual(['suspended', 'running']);
  // Given time to start again.
  expect(sounds.position('rave')).toBeCloseTo(1);
  audio!.currentTime = 11.5;
  now += 500;
  expect(sounds.position('rave')).toBeCloseTo(1.5);
});

test('the same sound many times at once plays once', async () => {
  const { sounds } = setUp();
  await tap();
  for (let i = 0; i < 5; i++) sounds.play('card-draw');
  contexts[0]!.currentTime += 0.2;
  sounds.play('card-draw');
  expect(started.map(({ at }) => at)).toEqual([10, 10.2]);
});

test('the same sound can be asked for now and again later', async () => {
  const { sounds } = setUp();
  await tap();
  sounds.play('sob');
  sounds.play('sob', 3);
  expect(started.map(({ at }) => at)).toEqual([10, 13]);
});

test('the button turns everything off and on, and is remembered', async () => {
  const { button, sounds } = setUp();
  sounds.loop('lake', true);
  await tap();
  expect(button.pressed).toBe('true');
  await tap(button);
  sounds.play('clue');
  expect([button.pressed, contexts[0]!.state, started.length]).toEqual(['false', 'suspended', 1]);

  const again = setUp();
  await tap();
  expect([again.button.pressed, contexts.length]).toEqual(['false', 1]);
  await tap(again.button);
  again.sounds.play('clue');
  expect([again.button.pressed, started.at(-1)!.file, stored.size]).toEqual(['true', 'clue', 0]);
});

test.each(['touchend', 'keydown'])('the button shows no sound until there is some, and starts it if it is the first thing pressed (%s)', async (type) => {
  const { button, sounds } = setUp();
  sounds.loop('lake', true);
  expect([button.pressed, button.title]).toEqual(['false', 'Turn sound on']);
  const press = async () => {
    // Before the click that it causes.
    dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: button }));
    await settle();
    await tap(button);
  };
  await press();
  expect([button.pressed, button.title, started.map(({ file }) => file)]).toEqual(['true', 'Turn sound off', ['lake']]);
  await press();
  expect([button.pressed, contexts[0]!.state]).toEqual(['false', 'suspended']);
});

test('a hidden tab is silent', async () => {
  setUp();
  await tap();
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(contexts[0]!.state).toBe('suspended');
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(contexts[0]!.state).toBe('running');
});

test('nothing piles up in a hidden tab, and what plays on coming back waits for the sound to go on', async () => {
  const { sounds } = setUp();
  sounds.loop('lake', true);
  await tap();
  sounds.play('win-music');
  const show = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  show(true);
  for (let i = 0; i < 9; i++) {
    sounds.loop('river', i % 2 === 0);
    sounds.loop('lake', i % 2 === 1);
    sounds.play('clue');
    await settle();
  }
  expect(started.map(({ file, stopped }) => [file, stopped])).toEqual([['lake', 0], ['win-music', 0]]);
  vi.spyOn(contexts[0]!, 'resume').mockImplementation(async function (this: FakeContext) {
    await settle();
    contexts[0]!.state = 'running';
  });
  show(false);
  sounds.play('explosion');
  expect(started).toHaveLength(2);
  await settle();
  await settle();
  expect(started.slice(2).map(({ file }) => file).sort()).toEqual(['explosion', 'river']);
});

test('a call is heard in a hidden tab, without the ambience, and then it is silent again', async () => {
  const { button, sounds } = setUp();
  sounds.loop('lake', true);
  await tap();
  const show = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  show(true);
  sounds.call('ding');
  await settle();
  expect([contexts[0]!.state, started.map(({ file, stopped }) => [file, stopped])]).toEqual(['running', [['lake', 0], ['ding', undefined]]]);
  ended();
  expect(contexts[0]!.state).toBe('suspended');
  show(false);
  await tap(button); // Off.
  show(true);
  sounds.call('ding');
  await settle();
  expect([contexts[0]!.state, started.length]).toEqual(['suspended', 2]);
});

test('a new game ends the effects of the last one, but not the ambience', async () => {
  const { sounds } = setUp();
  sounds.loop('lake', true);
  await tap();
  sounds.play('win-music');
  sounds.play('sob', 3);
  sounds.hush();
  expect(started.map(({ stopped }) => stopped)).toEqual([undefined, 0, 0]);
});

test('the background can be turned off without the other sounds, and this is remembered', async () => {
  const { sounds } = setUp();
  sounds.loop('rave', true);
  await tap();
  sounds.setBackground(false);
  expect(started).toEqual([{ file: 'rave', at: 0, loop: true, stopped: 11.5 }]);
  expect(sounds.position('rave')).toBeUndefined();
  // Another scenery doesn't bring it back, nor does a completed stack.
  sounds.loop('rave', false);
  sounds.loop('lake', true);
  sounds.celebrate();
  await tap();
  sounds.play('clue');
  expect(started.slice(1).map(({ file }) => file)).toEqual(['clue']);
  sounds.setBackground(true);
  await settle();
  expect(started.slice(2)).toEqual([{ file: 'lake', at: 0, loop: true }]);
  expect(stored.size).toBe(0);

  sounds.setBackground(false);
  const asked = vi.spyOn(globalThis, 'fetch');
  const again = setUp();
  again.sounds.loop('river', true);
  await tap();
  expect(again.sounds.background()).toBe(false);
  expect(asked).toHaveBeenCalledTimes(EFFECTS.length);
});

test('a sound that fails to load is only missing', async () => {
  missing.add('clue').add('lake');
  const { sounds } = setUp();
  sounds.loop('lake', true);
  await tap();
  sounds.play('clue');
  sounds.play('card-play');
  expect(started.map(({ file }) => file)).toEqual(['card-play']);
  missing.clear();
  await tap();
  sounds.play('clue');
  expect(started.map(({ file }) => file)).toEqual(['card-play', 'lake', 'clue']);
});
