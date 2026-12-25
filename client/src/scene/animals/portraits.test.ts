import { type Camera, type Mesh, RenderPipeline, type RenderTarget, type Scene, SkinnedMesh, Vector3, WebGLCoordinateSystem, WebGPUCoordinateSystem, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { avatarSchema } from '../../messages';
import { LAMPS } from '../animal-light';
import { felt } from './material';
import { makePortraits, ROOM } from './portraits';

test('draws one animal at a time, where its picture has it, and leaves the renderer and the lamps as they were', () => {
  let target: unknown = null;
  let seen: { bodies: SkinnedMesh[]; tubes: Mesh[]; feet: number; lamp: number }[] = [];
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: (next: unknown) => (target = next),
    render(scene: Scene, camera: Camera) {
      expect(target).not.toBeNull();
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const bodies = scene.children.filter((child) => child instanceof SkinnedMesh);
      const root = bodies[0]!.skeleton.bones[0]!;
      const tubes = root.children.filter((child): child is Mesh => 'isMesh' in child && child.visible);
      const feet = new Vector3().setFromMatrixPosition(bodies[0]!.matrixWorld).project(camera);
      seen.push({ bodies, tubes, feet: (1 - feet.y) / 2, lamp: LAMPS[0]!.position.value.x });
    },
  } as unknown as WebGPURenderer;
  vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => expect(target).not.toBeNull()); // Null is the canvas.
  LAMPS[0]!.position.value.set(7, 8, 9);
  const { draw, play } = makePortraits(renderer);
  play('fox', 'wave');
  // Back to the lake after the river, the tube is gone.
  for (const floating of [false, true, false]) {
    seen = [];
    for (const avatar of avatarSchema.options) draw(avatar, 'crown', floating, { seconds: 20, delta: 0.02, still: false }, 350, 372);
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
});

test('hands over what was just drawn, the right way up', async () => {
  vi.stubGlobal('ImageData', class {
    data;
    constructor(readonly width: number, readonly height: number) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  });
  vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => {});
  for (const [coordinateSystem, first] of [[WebGPUCoordinateSystem, 0], [WebGLCoordinateSystem, 2]] as const) {
    const renderer = {
      coordinateSystem, getRenderTarget: () => null, setRenderTarget() {}, render() {},
      // Each row has its number.
      readRenderTargetPixelsAsync: async (_: RenderTarget, _x: number, _y: number, width: number, height: number) => Uint8Array.from({ length: width * height * 4 }, (_, i) => Math.floor(i / width / 4)),
    } as unknown as WebGPURenderer;
    const { draw, take } = makePortraits(renderer);
    draw('fox', undefined, false, 'still', 2, 3);
    const { width, height, data } = await take();
    expect([width, height, data[0], data[8]]).toEqual([2, 3, first, 1]);
  }
  vi.unstubAllGlobals();
});
