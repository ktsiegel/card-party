import { type Camera, type Mesh, RenderPipeline, type Scene, SkinnedMesh, Vector3, Vector4, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { avatarSchema } from '../../messages';
import { LAMPS } from '../animal-light';
import { felt } from './material';
import { makePortraits, ROOM } from './portraits';

test('draws one animal at a time, where its picture has it, and leaves the renderer and the lamps as they were', () => {
  const viewport = new Vector4(0, 0, 1000, 500);
  const set = vi.fn();
  let target: unknown = null;
  let seen: { bodies: SkinnedMesh[]; tubes: Mesh[]; feet: number; lamp: number }[] = [];
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: (next: unknown) => (target = next),
    getViewport: (to: Vector4) => to.copy(viewport),
    setViewport: set,
    getPixelRatio: () => 2,
    render(scene: Scene, camera: Camera) {
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const bodies = scene.children.filter((child) => child instanceof SkinnedMesh);
      const root = bodies[0]!.skeleton.bones[0]!;
      const tubes = root.children.filter((child): child is Mesh => 'isMesh' in child && child.visible);
      const feet = new Vector3().setFromMatrixPosition(bodies[0]!.matrixWorld).project(camera);
      seen.push({ bodies, tubes, feet: (1 - feet.y) / 2, lamp: LAMPS[0]!.position.value.x });
    },
  } as unknown as WebGPURenderer;
  vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => {});
  LAMPS[0]!.position.value.set(7, 8, 9);
  const { draw, play } = makePortraits(renderer);
  play('fox', 'wave');
  // Back to the lake after the river, the tube is gone.
  for (const floating of [false, true, false]) {
    seen = [];
    for (const avatar of avatarSchema.options) draw(avatar, { hat: 'crown' }, floating, { seconds: 20, delta: 0.02, still: false }, 350, 372);
    for (const { bodies, tubes, feet, lamp } of seen) {
      expect(bodies).toHaveLength(1);
      expect(bodies[0]!.material).not.toBe(felt);
      expect(tubes).toHaveLength(floating ? 1 : 0);
      expect(lamp).toBeLessThan(0);
      // Standing just above the bottom edge of the picture, below which there is still some room.
      if (!floating) expect(feet).toBeCloseTo((ROOM.top + 0.95) / (1 + ROOM.top + ROOM.bottom), 1);
    }
  }
  expect(LAMPS[0]!.position.value.toArray()).toEqual([7, 8, 9]);
  expect(target).toBeNull();
  expect(set).toHaveBeenLastCalledWith(viewport);
});
