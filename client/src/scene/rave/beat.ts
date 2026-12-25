import { uniform } from 'three/tsl';

/** The music's tempo, in beats a minute. The loop in sounds/ is made at the same. */
export const TEMPO = 124;
/** The lights repeat after this many beats, so that the count stays small enough for a shader. */
const ROUND = 64;

/** Beats since the start of the round. Whole numbers fall on the kick drum. */
export const beat = uniform(0);

/**
 * Counts on, and answers with the count. With `heard`, the seconds into the music, it keeps to that, though not all at once,
 * as a browser tells the time of its music in small jumps. It never slows to less than half, so that nobody stops dancing.
 */
export function keepTime(delta: number, heard?: number): number {
  const step = (delta * TEMPO) / 60;
  let next = beat.value + step;
  if (heard !== undefined) {
    const off = ((((heard * TEMPO) / 60 - next) % ROUND) + ROUND * 1.5) % ROUND - ROUND / 2;
    next += Math.abs(off) > 1 ? off : Math.max(-step / 2, Math.min(step / 2, off * Math.min(1, delta * 3)));
  }
  beat.value = (next + ROUND) % ROUND;
  return beat.value;
}

/** 1 on the kick, dying away before the next. */
export const kick = beat.fract().mul(-3.2).exp();

/** How a completed stack is celebrated, in beats: the lights grow, are at their brightest, and are back to normal. The music does the same. */
export const PARTY = { grown: 8, over: 24, end: 32 };
/** Beats since the last stack was completed. */
export const partyAge = uniform(PARTY.end);
/** How far the celebration has got hold of the crowd and the screen, from 0 to 1. */
export const cheer = uniform(0);
/** How bright the light from the stage is. 1 is ordinary. */
export const power = uniform(1);
