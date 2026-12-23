import { expect, test } from 'vitest';
import { type Boat, placeBoats, WANDER } from './fleet';
import { seededRandom } from './shared';

/** Every corner of the area a lantern can drift over, and its middle. */
const drift = ({ x, z }: Boat) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => ({ x: x + i * WANDER.x, z: z + j * WANDER.z })));

test('floating lanterns stay apart as they drift, on the water and on screen', () => {
  const boats = placeBoats(26, seededRandom(5));
  expect(boats).toHaveLength(26);
  boats.forEach((boat, i) => {
    for (const other of boats.slice(0, i)) {
      for (const a of drift(boat)) {
        for (const b of drift(other)) {
          // Seen from the camera: the table's center is 7.9 in front of it and the water 4.35 below.
          const [near, far] = [7.9 - a.z, 7.9 - b.z];
          const across = Math.abs(a.x / near - b.x / far) - 0.26 * (1 / near + 1 / far);
          const down = Math.abs(4.15 / near - 4.15 / far) - 0.25 * (1 / near + 1 / far);
          expect(Math.max(across, down)).toBeGreaterThan(0);
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1.2);
        }
      }
    }
  });
});
