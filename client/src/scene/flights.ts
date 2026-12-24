import { MathUtils, type Matrix4, type Mesh, Object3D } from 'three/webgpu';

/** How long a move takes, in milliseconds. */
export const FLIGHT = 550;

export interface Flights {
  /**
   * Moves a card from where it is now, instead of wherever it was going. One that is there or on its way already is
   * left alone. It rises by `lift` on its way, unless it only moves over by a place or so. `landed` runs once it lies in
   * its place, unless it is sent elsewhere before.
   */
  send(card: Mesh, to: Matrix4, lift: number, landed?: () => void): void;
  /** Moves every card on, or puts them all in place. Returns whether there were any. */
  update(finish?: boolean): boolean;
  /** Forgets all moves, and leaves the cards where they are. */
  clear(): void;
}

interface Flight {
  from: Object3D;
  to: Object3D;
  lift: number;
  start: number;
  landed: (() => void) | undefined;
}

/** Moves cards by the time of day and not by frames, as a page in the background gets none. */
export function makeFlights(): Flights {
  const flights = new Map<Mesh, Flight>();
  return {
    send(card, place, lift, landed) {
      const to = new Object3D();
      place.decompose(to.position, to.quaternion, to.scale);
      if ((flights.get(card)?.to ?? card).position.equals(to.position)) return;
      const from = new Object3D().copy(card, false);
      const far = from.position.distanceTo(to.position);
      flights.set(card, { from, to, lift: MathUtils.clamp(far - 1, 0, lift), start: performance.now(), landed });
    },
    update(finish) {
      const any = flights.size > 0;
      for (const [card, { from, to, lift, start, landed }] of flights) {
        const t = finish ? 1 : Math.min(1, (performance.now() - start) / FLIGHT);
        // Straight up at first and straight down at last, or it would brush the cards beside it.
        const eased = MathUtils.smoothstep(t, 0.1, 0.9);
        card.position.lerpVectors(from.position, to.position, eased);
        card.position.y += lift * 4 * t * (1 - t);
        card.quaternion.slerpQuaternions(from.quaternion, to.quaternion, eased);
        card.scale.lerpVectors(from.scale, to.scale, eased);
        if (t < 1) continue;
        card.position.copy(to.position); // Exactly, so that it is known to be there.
        flights.delete(card);
        landed?.();
      }
      return any;
    },
    clear: () => flights.clear(),
  };
}
