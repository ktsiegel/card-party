// The many fireworks for a win. Their sounds begin with the first launch and last 16 seconds.

import type { Variant } from '@hanabi-live/game';
import type { Fireworks } from './scene/fireworks.ts';
import type { Frame } from './scene/setting.ts';

/**
 * Seconds from one launch to the next, over and over. Uneven, as people light them, but any five of them take longer than
 * a firework needs until another may take its place (`SPENT`).
 */
export const GAPS = [0.6, 1.1, 0.7, 0.9, 0.5, 1, 0.8];
/** No launch comes later, in seconds. */
export const LAST = 13;
/**
 * For someone who prefers reduced motion, each picture of a firework fades out before another takes its place. Turning
 * that on during the show ends it, as the pictures that are there already come too fast for that.
 */
export const STILL_GAP = 1.6;

export interface WinShow {
  /** `first` is the suit of the stack that won the game. Its firework is the first of the show. */
  start(variant: Variant, first: number): void;
  stop(): void;
  /** Call it once a frame. */
  update(frame: Pick<Frame, 'delta' | 'still'>): void;
}

export function makeWinShow({ launch }: Pick<Fireworks, 'launch'>): WinShow {
  let show: { variant: Variant; suit: number; launches: number; time: number; next: number; still?: boolean } | undefined;
  return {
    start(variant, first) {
      show = { variant, suit: first, launches: 0, time: 0, next: 0 };
    },
    stop() {
      show = undefined;
    },
    update({ delta, still }) {
      if (!show) return;
      if (still && show.still === false) return this.stop();
      show.still = still;
      if (show.time >= show.next) {
        launch(show.variant, show.suit);
        show.suit = (show.suit + 1) % show.variant.suits.length;
        // From now, so that a hidden tab doesn't catch up all at once.
        show.next = show.time + (still ? STILL_GAP : GAPS[show.launches % GAPS.length]!);
        show.launches++;
        if (show.next > LAST) return this.stop();
      }
      show.time += delta;
    },
  };
}
