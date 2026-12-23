import { WATER_LEVEL } from './shared';

/** The viewpoint they are spread out for. Moving it would shuffle them all. */
export const VIEWPOINT = { y: 5.9, z: 9 };

export interface Boat {
  x: number;
  z: number;
  size: number;
}

/** How far a lantern wanders from its place, and half its own width and height at the largest size. */
export const WANDER = { x: 0.25, z: 0.2 };
const HALF = 0.26;
const EYE = VIEWPOINT.y - WATER_LEVEL;
/** Clear space left between two lanterns' patches, as a share of the view's depth. */
const GAP = 0.01;

/** The patch of the view that a lantern can ever cover, as slopes from the camera. */
function patch({ x, z }: Boat): { x: number; y: number; halfWidth: number; halfHeight: number } {
  const near = VIEWPOINT.z - z - WANDER.z;
  const far = VIEWPOINT.z - z + WANDER.z;
  const [low, high] = [-EYE / near - 0.1 / near, -(EYE - 0.4) / far];
  return { x: x / near, y: (low + high) / 2, halfWidth: (WANDER.x + HALF) / near + Math.abs(x) * (1 / near - 1 / far), halfHeight: (high - low) / 2 };
}

/**
 * Places lanterns in a loose, uneven stream that wanders from the near left out to the middle
 * distance. They may bunch up, but never touch or cover one another, wherever they drift.
 */
export function placeBoats(count: number, random: () => number): Boat[] {
  const boats: Boat[] = [];
  while (boats.length < count) {
    const away = 7 + random() ** 1.5 * 62;
    const x = Math.sin(away * 0.085 + 2.5) * (2.5 + away * 0.16) + (random() - 0.5) * (3 + away * 0.24);
    const boat = { x, z: -away, size: 0.85 + random() * 0.5 };
    const mine = patch(boat);
    const clear = boats.every((other) => {
      const theirs = patch(other);
      return (
        Math.abs(mine.x - theirs.x) > mine.halfWidth + theirs.halfWidth + GAP ||
        Math.abs(mine.y - theirs.y) > mine.halfHeight + theirs.halfHeight + GAP
      );
    });
    if (clear) boats.push(boat);
  }
  return boats;
}
