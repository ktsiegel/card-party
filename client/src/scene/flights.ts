import { MathUtils, type Matrix4, type Mesh, Object3D } from 'three/webgpu';

/** How long a move takes, in milliseconds. */
export const FLIGHT = 550;
/** The same for one that lingers. */
export const LONG_FLIGHT = 1400;

export interface Motion {
  /** How high it rises on its way, unless it only moves over by a place or so. */
  lift: number;
  /** When it starts to turn and when it is done, as shares of the way. */
  turn: readonly [number, number];
  /** How long it stays where it is first, in milliseconds. */
  wait?: number;
  /** It takes longer, and almost stops after a third of the way, so that everyone sees what it is. */
  lingers?: boolean;
}

export interface Flights {
  /** Some card isn't in its place yet. */
  readonly moving: boolean;
  /**
   * Moves a card from where it is now, instead of wherever it was going. One that is there or on its way already is
   * left alone. `landed` runs once it lies in its place, unless it is sent elsewhere before.
   */
  send(card: Mesh, to: Matrix4, motion: Motion, landed?: () => void): void;
  /** Moves every card on, or puts them all in place. Returns whether there were any. */
  update(finish?: boolean): boolean;
  /** Forgets all moves, and leaves the cards where they are. */
  clear(): void;
}

interface Flight extends Pick<Motion, 'lift' | 'turn' | 'lingers'> {
  from: Object3D;
  to: Object3D;
  start: number;
  landed: (() => void) | undefined;
}

/** Moves cards by the clock and not by frames, as a page in the background gets none. */
export function makeFlights(): Flights {
  const flights = new Map<Mesh, Flight>();
  return {
    get moving() {
      return flights.size > 0;
    },
    send(card, place, { lift, turn, wait = 0, lingers }, landed) {
      const to = new Object3D();
      place.decompose(to.position, to.quaternion, to.scale);
      if ((flights.get(card)?.to ?? card).position.equals(to.position)) return;
      const from = new Object3D().copy(card, false);
      const far = from.position.distanceTo(to.position);
      flights.delete(card); // Or it would keep its old turn to land.
      flights.set(card, { from, to, lift: MathUtils.clamp(far - 1, 0, lift), turn, lingers, start: performance.now() + wait, landed });
    },
    update(finish) {
      const any = flights.size > 0;
      for (const [card, { from, to, lift, turn, lingers, start, landed }] of flights) {
        const passed = finish ? 1 : MathUtils.clamp((performance.now() - start) / (lingers ? LONG_FLIGHT : FLIGHT), 0, 1);
        const t = lingers ? ((3.6 * passed - 4.8) * passed + 2.2) * passed : passed;
        // Straight up at first and straight down at last, or it would brush the cards beside it.
        const eased = MathUtils.smoothstep(t, 0.1, 0.9);
        card.position.lerpVectors(from.position, to.position, eased);
        card.position.y += lift * 4 * t * (1 - t);
        card.quaternion.slerpQuaternions(from.quaternion, to.quaternion, MathUtils.smoothstep(t, ...turn));
        card.scale.lerpVectors(from.scale, to.scale, eased);
        if (passed < 1) continue;
        card.position.copy(to.position); // Exactly, so that it is known to be there.
        flights.delete(card);
        landed?.();
      }
      return any;
    },
    clear: () => flights.clear(),
  };
}
