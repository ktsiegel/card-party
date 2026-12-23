import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import type { Panel } from '../setting';
import { MOON, placeMoon } from './sky';

const viewport = { width: 1280, height: 800, pixelRatio: 1 };

/** Where the moon lands in the picture, in pixels. */
function moonWith(panels: Panel[]): { x: number; y: number } {
  const camera = new PerspectiveCamera(50, viewport.width / viewport.height, 0.3, 700);
  camera.position.set(0, 6.6, 10.46);
  camera.lookAt(0, 2.05, -4);
  camera.updateMatrixWorld();
  placeMoon(camera, viewport, panels);
  const { x, y } = new Vector3().copy(MOON.value).multiplyScalar(250).add(camera.position).project(camera);
  return { x: ((x + 1) / 2) * viewport.width, y: ((1 - y) / 2) * viewport.height };
}

test('the moon is in the picture, and moves out from under a panel', () => {
  const free = moonWith([]);
  expect(free.x).toBeGreaterThan(640);
  expect(free.y).toBeGreaterThan(0);

  const panel = { left: free.x - 30, right: free.x + 30, top: 0, bottom: free.y + 10 };
  const moved = moonWith([panel]);
  expect(moved.x < panel.left || moved.x > panel.right || moved.y > panel.bottom).toBe(true);
  expect(moved.y).toBeGreaterThan(0);
});

test('the moon leaves the picture if panels cover the whole sky', () => {
  expect(moonWith([{ left: 0, right: 1280, top: 0, bottom: 800 }]).y).toBeLessThan(0);
});
