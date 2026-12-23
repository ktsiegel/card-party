import { expect, test } from 'vitest';
import { seededRandom } from '../shared';
import { type Boat, placeBoats, VIEWPOINT, WANDER } from './fleet';
import { WATER_LEVEL } from './lake';

/** Every corner of the area a lantern can drift over, and its middle. */
const drift = ({ x, z }: Boat) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => ({ x: x + i * WANDER.x, z: z + j * WANDER.z })));

test('floating lanterns stay apart as they drift, on the water and on screen', () => {
  const boats = placeBoats(15, seededRandom(5));
  boats.forEach((boat, i) => {
    for (const other of boats.slice(0, i)) {
      for (const a of drift(boat)) {
        for (const b of drift(other)) {
          // Slopes from the camera to each lantern.
          const [near, far] = [VIEWPOINT.z - a.z, VIEWPOINT.z - b.z];
          const across = Math.abs(a.x / near - b.x / far) - 0.26 * (1 / near + 1 / far);
          const down = (VIEWPOINT.y - WATER_LEVEL - 0.2) * Math.abs(1 / near - 1 / far) - 0.25 * (1 / near + 1 / far);
          expect(Math.max(across, down)).toBeGreaterThan(0);
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1.8);
        }
      }
    }
  });
});
