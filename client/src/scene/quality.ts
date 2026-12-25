import { type Limits, SHARPEST } from '../viewport';

/** How much work goes into the picture. */
export interface Quality extends Limits {
  /** The width and height of the reflections, as a share of the picture's. */
  reflections: number;
  /** Reflections are each redrawn once in this many frames, and take turns. */
  every: number;
  /** The width and height of the shadow map. */
  shadows: number;
  /** The share of an effect's particles that is drawn. */
  particles: number;
}

/** From the look test's own quality down. Each looks nearly like the one above at arm's length. */
export const LEVELS = {
  high: { ...SHARPEST, reflections: 0.5, every: 2, shadows: 2048, particles: 1 },
  medium: { pixelRatio: 1.75, pixels: 5e6, reflections: 0.4, every: 2, shadows: 1024, particles: 0.6 },
  low: { pixelRatio: 1.5, pixels: 3e6, reflections: 0.35, every: 3, shadows: 1024, particles: 0.35 },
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

/**
 * The least time between two frames, in milliseconds: about 60 a second while something moves, and 30 while all is calm.
 * Below the exact times, as frames wait for the screen and a hair too early would skip one more.
 */
export const PACE = { busy: 10.5, calm: 29 };
/** While all is calm, shadows are redrawn once in this many frames, as they hardly change. */
export const CALM_SHADOWS = 4;
/** Seconds at the full rate after a change of what is drawn, for `watchFrames` to find out whether the device can keep up. */
export const TRIAL = 20;

/**
 * A frame that takes longer than this many milliseconds is slow. Phones aim for 30 frames a second, and the
 * rest for 60. Frame times alone can't tell a slow device from a screen that is held at a lower rate, for
 * example to save power, so such a computer also ends up at a lower level.
 */
const SLOW = { phone: 36, other: 21 };
/** How many frames are judged together. The middle one counts, so a few hiccups don't. */
const BATCH = 120;
/** How many slow batches in a row it takes. */
const PATIENCE = 3;

/**
 * Watches the times of frames at the full rate, in milliseconds, and answers with a lower level when they stay slow. It never goes back
 * up: frames wait for the screen, so their times don't tell whether there is time to spare.
 */
export function watchFrames(level: Level): (time: number) => Level | null {
  // Only phones and tablets start below the highest level.
  const limit = level === 'high' ? SLOW.other : SLOW.phone;
  let batch: number[] = [];
  // The first batch doesn't count, as things are still being set up.
  let slow = -1;
  return (time) => {
    batch.push(time);
    if (batch.length < BATCH) return null;
    const middle = batch.sort((a, b) => a - b)[BATCH / 2]!;
    batch = [];
    slow = middle <= limit ? 0 : slow + 1;
    if (slow < PATIENCE || level === 'low') return null;
    slow = -1;
    level = level === 'high' ? 'medium' : 'low';
    return level;
  };
}
