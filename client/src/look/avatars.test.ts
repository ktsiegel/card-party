import { Mesh, SkinnedMesh, Vector3 } from 'three/webgpu';
import { afterEach, expect, test, vi } from 'vitest';
import { ACTIONS, AVATARS, type AvatarName, makeAvatar } from './avatars';

function make(name: AvatarName, reducedMotion = false) {
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  const avatar = makeAvatar(name);
  const body = avatar.group.children[0] as SkinnedMesh;
  const joints = body.geometry.getAttribute('skinIndex');
  // Every seventh point, without the club, ball and tears, which come and go.
  const chosen = Array.from({ length: Math.floor(joints.count / 7) }, (_, i) => i * 7).filter((i) => joints.getX(i) < 14 || joints.getX(i) > 21);
  /** Where those points are now. */
  const points = (): Vector3[] => {
    avatar.group.updateMatrixWorld(true);
    return chosen.map((i) => body.getVertexPosition(i, new Vector3()));
  };
  return { ...avatar, points };
}
/** The farthest that any point moved. */
const change = (before: Vector3[], after: Vector3[]): number => Math.max(...before.map((point, i) => point.distanceTo(after[i]!)));
afterEach(() => vi.unstubAllGlobals());

test.each(AVATARS)('%s stands on the ground, and is light enough for five on a phone', (name) => {
  const { group, update, points } = make(name);
  update(0);
  const heights = points().map(({ y }) => y);
  // Broken geometry gives NaN here, which fails every comparison.
  expect(Math.abs(Math.min(...heights))).toBeLessThan(0.03);
  expect(Math.max(...heights)).toBeGreaterThan(2);
  expect(Math.max(...heights)).toBeLessThan(3);
  let triangles = 0;
  let draws = 0;
  group.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    draws++;
    triangles += part.geometry.index!.count / 3;
  });
  expect(draws).toBe(2);
  expect(triangles).toBeLessThan(17_000);
});

test.each(AVATARS)('%s blends from one action into the next, stays above the ground, and comes to rest', (name) => {
  const { update, play, points } = make(name);
  let frame = 0;
  update(0);
  const rest = points();
  let before = rest;
  // Every action is cut off by the next, then the last one plays out.
  for (const { id } of [...ACTIONS, ...ACTIONS].reverse()) {
    play(id);
    for (let i = 0; i < 40; i++) {
      update(++frame / 60);
      const after = points();
      expect(change(before, after)).toBeLessThan(0.35);
      expect(Math.min(...after.map(({ y }) => y))).toBeGreaterThan(-0.03);
      before = after;
    }
  }
  for (let i = 0; i < 300; i++) update(++frame / 60);
  expect(change(rest, points())).toBeLessThan(0.3);
});

test('with reduced motion, an avatar is still until an action, which it eases into and holds', () => {
  const { update, play, points } = make('bear', true);
  update(0);
  const rest = points();
  update(20);
  expect(change(rest, points())).toBeLessThan(0.001);
  play('yay');
  let before = points();
  for (let i = 1; i <= 90; i++) {
    update(20 + i / 60);
    const after = points();
    expect(change(before, after)).toBeLessThan(0.05);
    before = after;
  }
  expect(change(rest, before)).toBeGreaterThan(0.3);
  update(20 + 95 / 60);
  expect(change(before, points())).toBeLessThan(0.02);
});
