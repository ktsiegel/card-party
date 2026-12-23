/** How much work goes into the picture. */
export interface Quality {
  /** The most device pixels drawn for each CSS pixel, across and down. */
  pixelRatio: number;
  /** The width and height of the reflections, as a share of the picture's. */
  reflections: number;
  /** Shadows and reflections are each redrawn once in this many frames, and take turns. */
  every: number;
  /** The width and height of the shadow map. */
  shadows: number;
}

/** From the look test's own quality down. The levels are close enough that a change doesn't show. */
export const LEVELS = {
  high: { pixelRatio: 2, reflections: 0.5, every: 1, shadows: 2048 },
  medium: { pixelRatio: 1.75, reflections: 0.4, every: 2, shadows: 1024 },
  low: { pixelRatio: 1.5, reflections: 0.35, every: 3, shadows: 1024 },
} as const satisfies Record<string, Quality>;

export type Level = keyof typeof LEVELS;

/** Phones and tablets start a level down. */
export const firstLevel = (): Level => (matchMedia('(pointer: coarse)').matches ? 'medium' : 'high');

/**
 * Says in which frames to redraw something. Things with another `turn`, from 0 up, are redrawn in other
 * frames, so that the work is spread evenly. After a change of quality, all are redrawn at once.
 */
export function takeTurns(turn: number): { setQuality(quality: Quality): void; next(): boolean } {
  let every = 1;
  let frame = 0;
  return {
    setQuality(quality) {
      every = quality.every;
      frame = 0;
    },
    next: () => frame++ === 0 || (frame - 1) % every === turn % every,
  };
}

/** Slower than this many milliseconds a frame, about 48 a second, is slow. */
const SLOW = 21;
/** How many frames are judged together. The middle one counts, so a few hiccups don't. */
const BATCH = 120;
/** How many slow batches in a row it takes. */
const PATIENCE = 2;

/**
 * Watches frame times, in milliseconds, and answers with a lower level when they stay slow. It never goes back
 * up: a screen shows no more than 60 frames a second, so nothing tells whether there is time to spare.
 */
export function watchFrames(level: Level): (time: number) => Level | null {
  let batch: number[] = [];
  // The first batch doesn't count, as things are still being set up.
  let slow = -1;
  return (time) => {
    batch.push(time);
    if (batch.length < BATCH) return null;
    const middle = batch.sort((a, b) => a - b)[BATCH / 2]!;
    batch = [];
    slow = slow < 0 || middle <= SLOW ? 0 : slow + 1;
    if (slow < PATIENCE || level === 'low') return null;
    slow = -1;
    level = level === 'high' ? 'medium' : 'low';
    return level;
  };
}
