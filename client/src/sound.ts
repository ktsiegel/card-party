// Everything that can be heard. The recordings are in sounds/, one file for each name here.

import { useStorage } from './connection';
import type { Avatar, AvatarAction } from './messages';

/**
 * Heard once. `deal` is for a new game. The firework bursts when the one in the picture does. The fuse is for a wrong
 * card, as it burns shorter. The table's pieces splash in `explosion`, and land on the ground in `explosion-dry`.
 * `danger-discard` is for a card that was still needed and had no copy left. A game that ends without the highest score
 * has `imperfect-end`; one with it has both `win-` sounds, which start together. `ding` is for someone who may have
 * forgotten that it's their turn. `blind` is an "ooh" for playing a card that no clue touched. `table-flip` is for
 * someone who flips the table over a game to restart it, up to the crash as it lands and the cards that gather after
 * it. The five with `snowball-` are for one that an animal makes, throws and hits another with, who shakes it off, or
 * that goes over its head and into the snow. The rest are the animals' actions, and last as long. Each animal is angry
 * in its own voice.
 */
export const EFFECTS = [
  'deal', 'card-draw', 'card-play', 'card-discard', 'clue', 'firework', 'fuse', 'explosion', 'explosion-dry',
  'danger-discard', 'imperfect-end', 'win-fireworks', 'win-music', 'ding', 'blind', 'table-flip',
  'nope', 'yay', 'golf', 'sob', 'wave', 'hmm', 'floss', 'sweat', 'facepalm', 'gangnam', 'spin', 'macarena', 'twerk',
  'curls', 'lunge', 'press', 'deadlift', 'squat', 'flex',
  'snowball-scoop', 'snowball-throw', 'snowball-hit', 'snowball-shake', 'snowball-miss',
  'angry-penguin', 'angry-bear', 'angry-bunny', 'angry-dog', 'angry-reindeer', 'angry-tRex', 'angry-hippo', 'angry-sheep', 'angry-fox', 'angry-cow',
] as const;
export type Effect = (typeof EFFECTS)[number];

/** Undefined if it depends on the animal, and that isn't known. */
export const soundOf = (action: AvatarAction, avatar: Avatar | undefined): Effect | undefined => (action === 'angry' ? avatar && `angry-${avatar}` : action);

/** The rate of the lake's and the river's files. Unpacked at an iPhone's own rate they would take twice the memory, some 65 MB each. */
const LOOP_RATE = 24_000;
/** Seconds in a beat of the rave's music. The lights and the crowd keep to the same tempo, in scene/rave/beat.ts. */
const BEAT = 60 / 124;
/** Heard over and over until turned off: how many seconds one round takes, how loud it is from 0 to 1, and the rate that it is unpacked at. */
export const LOOPS = {
  lake: { seconds: 170, volume: 0.35, rate: LOOP_RATE },
  river: { seconds: 170, volume: 0.35, rate: LOOP_RATE },
  rave: { seconds: 128 * BEAT, volume: 0.3, rate: 32_000 },
  snow: { seconds: 170, volume: 0.35, rate: LOOP_RATE },
  gym: { seconds: (160 * 60) / 108, volume: 0.35, rate: LOOP_RATE },
} as const;
/** Takes the place of the rave's music for a while after a completed stack: how many beats it is meant to last, and how many more it has. */
export const PARTY = { file: 'rave-party', beats: 32, spare: 4 } as const;
export type Loop = keyof typeof LOOPS;

/**
 * Where a round starts in its file. Its files start before that and go on after it, as MP3 adds a little silence at both
 * ends. The sound there is that of the other end of the round, so a loop has no gap even if a browser leaves some in.
 */
const LOOP_START = 0.2;
/** Seconds for a loop to come and go. */
const FADE = 1.5;
/** The same sound again within this many seconds only makes it louder, as when a hidden tab catches up. */
const TOO_SOON = 0.08;
/** Coming back to the tab, the sound takes a moment to go on. What plays within this many milliseconds waits for it. */
const WAKING = 500;
/** A clock that shows the same after this many milliseconds has stopped. An iPhone's can, while it says that it runs: https://bugs.webkit.org/show_bug.cgi?id=263627 */
const STOPPED = 250;
const MUTED_KEY = 'hanabi-muted';
const NO_BACKGROUND_KEY = 'hanabi-no-background-sound';

const files = import.meta.glob<string>('./sounds/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' });

export interface Sounds {
  /**
   * Plays a sound now, or some seconds from now. Nothing happens while the sound is off, or before the first tap or key,
   * as browsers don't allow it.
   */
  play(effect: Effect, delay?: number): void;
  /** Plays a sound now, also while the tab is hidden, where the browser allows it. */
  call(effect: Effect): void;
  /** Ends every sound but the loops, as for a new game. */
  hush(): void;
  /** Turns a loop on or off. It may be called as often as you like, and before the first tap: the loop starts with it. */
  loop(name: Loop, on: boolean): void;
  /** Whether the loops can be heard at all, as chosen in the settings. The other sounds don't depend on it. */
  background(): boolean;
  /** This browser remembers it. */
  setBackground(on: boolean): void;
  /** Turns the rave's music celebratory for a while, from its next beat on. Another one while that lasts starts it again where it is loudest. */
  celebrate(): void;
  /** How many seconds into its round a loop is, as heard now. Undefined while it can't be heard. */
  position(name: Loop): number | undefined;
}

/**
 * `button` turns all sound off and on, and this browser remembers which. It shows whether there is sound now, so before
 * the first tap it shows none, and is one way to start it. Nothing is downloaded before `after` is done, even if it fails.
 */
export function makeSounds(button: HTMLButtonElement, after?: Promise<unknown>): Sounds {
  let muted = useStorage((storage) => storage.getItem(MUTED_KEY)) === 'yes';
  let background = useStorage((storage) => storage.getItem(NO_BACKGROUND_KEY)) !== 'yes';
  /** Made by the first tap or key. */
  let context: AudioContext | undefined;
  type File = Effect | Loop | typeof PARTY.file;
  const loaded = new Map<File, Promise<AudioBuffer | undefined>>();
  const ready = new Map<Effect, AudioBuffer>();
  const lastPlayed = new Map<Effect, number>();
  /** The effects that can be heard now. */
  const sounding = new Set<AudioBufferSourceNode>();
  /** Done once the sound goes on. */
  let waking: Promise<void> | undefined;
  /** The loops that were turned on, also while the background is off. */
  const wanted = new Set<Loop>();
  const playing = new Map<Loop, { source: AudioBufferSourceNode; gain: GainNode; since: number }>();
  /** The celebration that is heard now, and when it started and ends, by the context's clock. */
  let party: { source: AudioBufferSourceNode; gain: GainNode; since: number; end: number } | undefined;

  /** Undefined if it can't be loaded or played. The game goes on without it. Another tap tries again. */
  function load(name: File, decoder: BaseAudioContext): Promise<AudioBuffer | undefined> {
    const known = loaded.get(name);
    if (known) return known;
    const loading = (async () => {
      await after?.catch(() => {});
      try {
        const response = await fetch(files[`./sounds/${name}.mp3`]!);
        if (!response.ok) throw new Error(`${response.status}`);
        return await decoder.decodeAudioData(await response.arrayBuffer());
      } catch {
        loaded.delete(name);
        return undefined;
      }
    })();
    loaded.set(name, loading);
    return loading;
  }

  async function startLoop(name: Loop, audio: AudioContext): Promise<void> {
    const { seconds, volume, rate } = LOOPS[name];
    const decoder = new OfflineAudioContext(1, 1, rate);
    if (name === 'rave') void load(PARTY.file, decoder);
    const buffer = await load(name, decoder);
    // It may have been turned off, or started by another call, in the meantime.
    if (!buffer || !background || !wanted.has(name) || playing.has(name) || muted || document.hidden) return;
    const [source, gain] = [audio.createBufferSource(), audio.createGain()];
    Object.assign(source, { buffer, loop: true, loopStart: LOOP_START, loopEnd: LOOP_START + seconds });
    gain.gain.setValueAtTime(0, audio.currentTime);
    gain.gain.setTargetAtTime(volume, audio.currentTime, FADE / 5);
    source.connect(gain).connect(audio.destination);
    source.start(0, LOOP_START);
    playing.set(name, { source, gain, since: audio.currentTime });
  }

  function stopLoop(name: Loop, audio: AudioContext): void {
    const found = playing.get(name);
    if (!found) return;
    playing.delete(name);
    if (name === 'rave') endParty();
    // While the clock stands still, nothing fades, and many of them could pile up.
    if (audio.state !== 'running') return found.gain.disconnect();
    const { gain } = found.gain;
    gain.cancelScheduledValues(audio.currentTime);
    gain.setTargetAtTime(0, audio.currentTime, FADE / 5);
    found.source.stop(audio.currentTime + FADE);
  }

  function endParty(): void {
    party?.source.disconnect();
    party = undefined;
  }

  async function celebrate(): Promise<void> {
    const audio = background ? context : undefined;
    const buffer = audio && (await load(PARTY.file, audio));
    const music = playing.get('rave');
    if (!buffer || !music || audio.state !== 'running') return;
    const now = audio.currentTime;
    const beats = (at: number): number => (at - music.since) / BEAT;
    const start = music.since + Math.ceil(beats(now + 0.03)) * BEAT;
    // After the first two bars, which only build up to the rest.
    const from = party && now < party.end ? 8 * BEAT : 0;
    // Back at the start of a bar.
    const end = music.since + Math.ceil(beats(start + PARTY.beats * BEAT - from) / 4 - 0.01) * 4 * BEAT;
    if (party) party.source.stop(start);
    const [source, gain] = [audio.createBufferSource(), audio.createGain()];
    source.buffer = buffer;
    source.connect(gain).connect(audio.destination);
    const { volume } = LOOPS.rave;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.setTargetAtTime(0, end, 0.012);
    source.start(start, LOOP_START + from);
    source.stop(end + 0.1);
    const { gain: level } = music.gain;
    level.cancelScheduledValues(now);
    level.setTargetAtTime(0, start, 0.012);
    level.setTargetAtTime(volume, end, 0.012);
    party = { source, gain, since: start, end };
  }

  function hush(): void {
    if (party && context) {
      endParty();
      playing.get('rave')?.gain.gain.cancelScheduledValues(0);
      playing.get('rave')?.gain.gain.setTargetAtTime(LOOPS.rave.volume, context.currentTime, FADE / 5);
    }
    for (const source of sounding) source.disconnect();
    sounding.clear();
  }

  function start(effect: Effect, buffer: AudioBuffer, audio: AudioContext, delay: number): void {
    const begin = audio.currentTime + delay;
    if (Math.abs(begin - (lastPlayed.get(effect) ?? -Infinity)) < TOO_SOON) return;
    lastPlayed.set(effect, begin);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.onended = () => {
      sounding.delete(source);
      if (document.hidden && !sounding.size) void audio.suspend().catch(() => {}); // After a `call`.
    };
    source.start(begin);
    sounding.add(source);
  }

  /** Runs only while there is something to hear, which also saves a phone's battery. */
  function update(): void {
    if (!context) return;
    if (muted || document.hidden) {
      hush(); // Or the rest would come much later.
      return void context.suspend().catch(() => {});
    }
    waking = context.resume().catch(() => {}); // Not allowed yet. The next tap tries again.
    const audio = context;
    for (const { gain } of playing.values()) gain.connect(audio.destination); // Again, after a `call`.
    for (const name of EFFECTS) void load(name, audio).then((buffer) => buffer && ready.set(name, buffer));
    if (background) for (const name of wanted) void startLoop(name, audio);
  }

  /** What the context's clock last showed, and when it first did, by the page's. */
  let clock = { shows: -1, since: 0 };
  /** Whether the context's clock stands still, as far as can be told from when this was asked before. */
  function stopped({ currentTime }: AudioContext): boolean {
    if (clock.shows !== currentTime) clock = { shows: currentTime, since: performance.now() };
    return performance.now() - clock.since > STOPPED;
  }

  const audible = (): boolean => !muted && context?.state === 'running';
  function show(): void {
    button.setAttribute('aria-pressed', `${audible()}`);
    button.title = audible() ? 'Turn sound off' : 'Turn sound on';
  }
  show();
  button.addEventListener('click', () => {
    if (!muted && !audible()) return; // The listener below starts it.
    muted = !muted;
    useStorage((storage) => (muted ? storage.setItem(MUTED_KEY, 'yes') : storage.removeItem(MUTED_KEY)));
    show();
    update();
  });
  // Browsers allow sound only from a tap or key on. An iPhone also stops it for a call, and then needs another.
  for (const type of ['touchend', 'click', 'keydown']) {
    addEventListener(type, ({ target }) => {
      // The button's own click comes later, and would turn off what this starts.
      if (type !== 'click' && target === button) return;
      if (context && audible() && stopped(context)) {
        hush(); // Or all that waited would come at once.
        return void context.suspend().catch(() => {}).then(update);
      }
      if (muted || (context?.state === 'running' && ready.size === EFFECTS.length && (!background || [...wanted].every((name) => playing.has(name))))) return;
      if (!context && typeof AudioContext !== 'undefined') {
        context = new AudioContext();
        context.onstatechange = () => {
          clock.since = performance.now(); // It stood still until now, as it should.
          show();
        };
      }
      update();
    });
  }
  document.addEventListener('visibilitychange', update);

  function play(effect: Effect, delay = 0): void {
    const buffer = ready.get(effect);
    const audio = context;
    if (!buffer || !audio || muted || document.hidden) return;
    if (audio.state === 'running') return start(effect, buffer, audio, delay);
    // A sound that has to wait longer would come long after what it belongs to.
    const asked = performance.now();
    void waking?.then(() => {
      if (performance.now() - asked < WAKING && audio.state === 'running' && !muted && !document.hidden) start(effect, buffer, audio, delay);
    });
  }

  return {
    play,
    call(effect) {
      const buffer = ready.get(effect);
      const audio = context;
      if (!document.hidden) return play(effect);
      if (!buffer || !audio || muted) return;
      // Without the loops, which stand still in a hidden tab.
      for (const { gain } of playing.values()) gain.disconnect();
      void audio.resume().then(() => !muted && start(effect, buffer, audio, 0)).catch(() => {});
    },
    hush,
    celebrate: () => void celebrate(),
    position(name) {
      const found = playing.get(name);
      if (!found || !context || !audible() || stopped(context)) return undefined;
      const heard = context.currentTime - (context.outputLatency || 0) - found.since;
      return heard < 0 ? undefined : heard % LOOPS[name].seconds;
    },
    loop(name, on) {
      if (on === wanted.has(name)) return;
      if (on) wanted.add(name);
      else wanted.delete(name);
      if (!context) return;
      if (!on) stopLoop(name, context);
      else if (background && !muted) void startLoop(name, context);
    },
    background: () => background,
    setBackground(on) {
      if (on === background) return;
      background = on;
      useStorage((storage) => (on ? storage.removeItem(NO_BACKGROUND_KEY) : storage.setItem(NO_BACKGROUND_KEY, 'yes')));
      if (!context) return;
      for (const name of wanted) {
        if (!on) stopLoop(name, context);
        else if (!muted) void startLoop(name, context);
      }
    },
  };
}
