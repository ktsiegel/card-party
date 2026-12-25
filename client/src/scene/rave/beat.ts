import { uniform } from 'three/tsl';

/** The music's tempo, in beats a minute. The loop in sounds/ is made at the same. */
export const TEMPO = 124;
/** The lights repeat after this many beats, so that the count stays small enough for a shader. */
const ROUND = 64;

/** Beats since the start of the round. Whole numbers fall on the kick drum. */
export const beat = uniform(0);

export function keepTime(seconds: number): number {
  beat.value = ((seconds * TEMPO) / 60) % ROUND;
  return beat.value;
}

/** 1 on the kick, dying away before the next. */
export const kick = beat.fract().mul(-3.2).exp();
