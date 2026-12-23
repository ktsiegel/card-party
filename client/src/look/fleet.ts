export interface Boat {
  x: number;
  z: number;
  size: number;
}

/** How far a lantern wanders from its place, and half its own width and height at the largest size. */
export const WANDER = { x: 0.7, z: 0.6 };
const HALF = 0.26;
/** The camera's distance from the table's center, and its height above the water. */
const CAMERA = { z: 7.9, height: 4.35 };
/** Clear space left between two lanterns' patches, as a share of the view's depth. */
const GAP = 0.02;

/** The patch of the view that a lantern can ever cover, as slopes from the camera. */
function patch({ x, z }: Boat): { x: number; y: number; halfWidth: number; halfHeight: number } {
  const near = CAMERA.z - z - WANDER.z;
  const far = CAMERA.z - z + WANDER.z;
  const [low, high] = [-CAMERA.height / near - 0.1 / near, -(CAMERA.height - 0.4) / far];
  return { x: x / near, y: (low + high) / 2, halfWidth: (WANDER.x + HALF) / near + Math.abs(x) * (1 / near - 1 / far), halfHeight: (high - low) / 2 };
}

/**
 * Places lanterns in a loose stream that wanders from the near left out to the middle distance.
 * No two patches overlap, so lanterns never touch or cover one another, wherever they drift.
 */
export function placeBoats(count: number, random: () => number): Boat[] {
  const boats: Boat[] = [];
  for (let tries = 0; boats.length < count && tries < 20000; tries++) {
    const away = 5.5 + random() ** 1.5 * 62;
    const spread = 1 + tries / 2000;
    const x = Math.sin(away * 0.085 + 2.5) * (2.5 + away * 0.16) + (random() - 0.5) * (3 + away * 0.24) * spread;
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
