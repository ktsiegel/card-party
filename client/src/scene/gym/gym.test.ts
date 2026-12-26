import { Group, PerspectiveCamera } from 'three/webgpu';
import { expect, test } from 'vitest';
import type { GameScene } from '../scene';
import type { Frame } from '../setting';
import { makeTableView } from '../table-view';
import { FOOTPRINTS, makeGear } from './gear';
import { ROOM, WINDOW } from './light';

/** The table and the camera on a screen of this size. */
function show(width: number, height: number, players: number) {
  const camera = new PerspectiveCamera();
  let step = (_: Frame): void => {};
  const table = makeTableView({ camera, setting: { group: new Group(), arrange() {} }, onFrame: (added: typeof step) => (step = added) } as unknown as GameScene);
  table.show(players);
  camera.aspect = width / height;
  step({ viewport: { width, height, pixelRatio: 1 }, seconds: 0, still: false } as Frame);
  return { camera, layout: table.layout };
}

test('on every screen the camera is inside the room, and nobody stands in its gear, also not to lift', () => {
  for (const [width, height] of [[1440, 860], [390, 844], [320, 700], [844, 390], [768, 1024], [2560, 1080]] as const) {
    for (const players of [2, 3, 4, 5]) {
      const { camera, layout } = show(width, height, players);
      expect(camera.position.y).toBeLessThan(ROOM.height - 1);
      expect(camera.position.z).toBeLessThan(ROOM.front);
      for (const { x, z, turn, size } of layout.players.slice(1)) {
        // Where they step back to for their dumbbells, with a foot behind them in a lunge.
        const [back, wide] = [2.4 * size, 0.9 * size];
        for (const away of [0, back]) {
          const at = { x: x - Math.sin(turn) * away, z: z - Math.cos(turn) * away };
          expect(at.z).toBeGreaterThan(ROOM.back + 1);
          for (const gear of FOOTPRINTS) {
            const apart = Math.max(Math.abs(at.x - gear.x) - gear.wide / 2, Math.abs(at.z - gear.z) - gear.deep / 2);
            expect(apart, `${width}x${height}, ${players} players`).toBeGreaterThan(away ? 0.2 : wide);
          }
        }
      }
    }
  }
});

test('the gear stands on the floor, inside the room, and leaves the window free', () => {
  const { geometry } = makeGear();
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  expect(min.y).toBeGreaterThan(-0.03);
  expect(max.y).toBeLessThan(WINDOW.high / 2);
  expect(Math.max(-min.x, max.x)).toBeLessThan(ROOM.side);
  expect(min.z).toBeGreaterThan(ROOM.back);
  // Together with the table and the animals, for a phone.
  expect(geometry.getAttribute('position').count / 3).toBeLessThan(110_000);
});
