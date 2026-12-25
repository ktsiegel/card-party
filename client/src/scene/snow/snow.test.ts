import { PerspectiveCamera, QuadMesh, SpotLight, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { LEVELS } from '../quality';
import type { Frame } from '../setting';
import { LIFT, landAt, offLift, offRuns, RUNS, VILLAGE } from './land';
import { makeSnow } from './snow';

test('every ski run goes down into the valley, along the ground', () => {
  for (const { points } of RUNS) {
    expect(points.length).toBeGreaterThan(10);
    const [top, bottom] = [points[0]!, points.at(-1)!];
    expect(top.y - bottom.y).toBeGreaterThan(10);
    for (const { x, y, z } of points) expect(y).toBeCloseTo(landAt(x, z), 5);
    // Hardly ever uphill, or nobody could ski there.
    let up = 0;
    for (let i = 1; i < points.length; i++) up += Math.max(0, points[i]!.y - points[i - 1]!.y);
    expect(up).toBeLessThan((top.y - bottom.y) * 0.25);
  }
});

test('the lift climbs from the village to the top of a run', () => {
  const { from, to } = LIFT;
  expect(to.y - from.y).toBeGreaterThan(25);
  expect(Math.hypot(from.x - VILLAGE.x, from.z - VILLAGE.z)).toBeLessThan(20);
  const nearest = Math.min(...RUNS.map(({ points }) => Math.hypot(points[0]!.x - to.x, points[0]!.z - to.z)));
  expect(nearest).toBeLessThan(10);
  expect(offLift((from.x + to.x) / 2, (from.z + to.z) / 2)).toBeCloseTo(0);
  expect(offRuns(RUNS[0]!.points[3]!.x, RUNS[0]!.points[3]!.z)).toBeLessThan(0);
});

test("the lamp's shadow is redrawn when it is asked for, even at the lowest quality, and there is snow to throw", () => {
  vi.spyOn(QuadMesh.prototype, 'render').mockImplementation(() => {});
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  const setting = makeSnow(new PerspectiveCamera(), { getRenderTarget() {}, setRenderTarget() {} } as unknown as WebGPURenderer);
  expect(setting.snowballs).toBe(true);
  setting.setQuality(LEVELS.low);
  const lamp = setting.group.children.find((child) => child instanceof SpotLight)!;
  expect(lamp.shadow.mapSize.x).toBe(LEVELS.low.shadows);
  for (const shadows of [true, false, true]) {
    lamp.shadow.needsUpdate = false;
    setting.update({ seconds: 20 } as Frame, shadows);
    expect(lamp.shadow.needsUpdate).toBe(shadows);
  }
});
