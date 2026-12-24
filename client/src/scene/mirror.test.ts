import { PerspectiveCamera } from 'three/webgpu';
import { reflector } from 'three/tsl';
import { expect, test, vi } from 'vitest';
import { makeMirror } from './mirror';
import { LEVELS } from './quality';

test('a mirror draws only in its turns, and at once after a change', () => {
  const draw = vi.spyOn(Object.getPrototypeOf(reflector().reflector), 'updateBefore').mockReturnValue(undefined);
  const camera = new PerspectiveCamera();
  const mirror = makeMirror(camera, 0, 1);
  const info = { calls: 0 };
  /** Draws some frames as Three.js would, and marks those in which the mirror was drawn. */
  const frames = (count: number): string =>
    Array.from({ length: count }, () => {
      draw.mockClear();
      const before = info.calls;
      mirror.image.reflector.updateBefore({ renderer: { info } } as never);
      const drawn = draw.mock.calls.length > 0;
      // What is drawn next must not be taken for part of the reflection.
      expect(info.calls > before).toBe(drawn);
      return drawn ? 'x' : '.';
    }).join('');
  mirror.setQuality(LEVELS.low);
  expect(frames(8)).toBe('xx..x..x');
  // Zooming redraws it at once. The camera's drift doesn't.
  camera.setViewOffset(100, 100, 20, 20, 50, 50);
  camera.position.x = 1;
  camera.updateMatrixWorld();
  expect(frames(6)).toBe('x.x..x');
  mirror.setQuality(LEVELS.high);
  expect(frames(4)).toBe('xxxx');
  expect(mirror.image.reflector.resolutionScale).toBe(LEVELS.high.reflections);
});
