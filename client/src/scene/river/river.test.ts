import { Box3, PerspectiveCamera, QuadMesh, SpotLight, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { LEVELS } from '../quality';
import { type Frame, TABLE_TOP } from '../setting';
import { RIVER } from './course';
import { makeRiver } from './river';

const viewport = { width: 800, height: 400, pixelRatio: 1 };

function river() {
  // The wood is drawn once, into a texture.
  vi.spyOn(QuadMesh.prototype, 'render').mockImplementation(() => {});
  // So are the leaves.
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  return makeRiver(new PerspectiveCamera(), { getRenderTarget() {}, setRenderTarget() {} } as unknown as WebGPURenderer);
}

test.each([{ x: 7.29, z: 2.77 }, { x: 5.1, z: 2.83 }])('the raft fits the table, and floats on its logs (%o)', (table) => {
  const setting = river();
  setting.arrange({ table, viewport, panels: [] });
  setting.group.updateMatrixWorld(true);
  const [deck, logs] = setting.table.map((mesh) => new Box3().setFromObject(mesh, true)) as [Box3, Box3];
  expect(deck.max.y).toBeCloseTo(TABLE_TOP, 1);
  expect(deck.max.x).toBeGreaterThan(table.x - 0.15);
  expect(deck.max.x).toBeLessThan(table.x + 0.15);
  expect(deck.max.z).toBeCloseTo(table.z * 0.9, 1);
  expect(deck.min.y).toBeGreaterThan(RIVER);
  expect(logs.max.y).toBeLessThan(TABLE_TOP);
  expect(logs.min.y).toBeLessThan(RIVER);
  expect(logs.max.y).toBeGreaterThan(deck.min.y);
});

test("the daylight's shadow is redrawn in every frame, even at the lowest quality", () => {
  const setting = river();
  setting.setQuality(LEVELS.low);
  const daylight = setting.group.children.find((child) => child instanceof SpotLight)!;
  expect(daylight.shadow.mapSize.x).toBe(LEVELS.low.shadows);
  for (let i = 0; i < 3; i++) {
    daylight.shadow.needsUpdate = false;
    setting.update({} as Frame);
    expect(daylight.shadow.needsUpdate).toBe(true);
  }
});
