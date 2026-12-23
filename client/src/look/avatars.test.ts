import { Box3, Mesh } from 'three/webgpu';
import { afterEach, expect, test, vi } from 'vitest';
import { AVATARS, type AvatarName, makeAvatar } from './avatars';

function make(name: AvatarName, reducedMotion: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  return makeAvatar(name);
}
afterEach(() => vi.unstubAllGlobals());

test.each(AVATARS)('%s sits on its seat, and is light enough for five on a phone', (name) => {
  const { group } = make(name, false);
  const box = new Box3().setFromObject(group);
  // Broken geometry gives NaN here, which fails every comparison.
  expect(Math.abs(box.min.y)).toBeLessThan(0.06);
  expect(box.max.y).toBeGreaterThan(1.8);
  expect(box.max.y).toBeLessThan(2.7);
  let triangles = 0;
  let draws = 0;
  group.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    draws++;
    triangles += part.geometry.index!.count / 3;
  });
  expect(draws).toBe(4);
  expect(triangles).toBeLessThan(18_000);
});

test.each([true, false])('with reduced motion %s, only blinking is left', (reducedMotion) => {
  const { group, update } = make('bunny', reducedMotion);
  // Leaves out the eyes, the first part of the head.
  const pose = () => {
    const [body, head] = group.children;
    return JSON.stringify([body, head, head!.children[1]].map((part) => [part!.position, part!.rotation.toArray(), part!.scale]));
  };
  update(0);
  const start = pose();
  let moved = false;
  for (let seconds = 0; seconds < 20; seconds += 0.1) {
    update(seconds);
    moved ||= pose() !== start;
  }
  expect(moved).toBe(!reducedMotion);
});
