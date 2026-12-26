import { Box3, Mesh, PerspectiveCamera, QuadMesh, SpotLight, Vector3, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { CARD } from '../cards';
import { layoutFor } from '../layout';
import { LEVELS } from '../quality';
import type { Frame } from '../setting';
import { LIFT, landAt, offLift, offRuns, RUNS, VILLAGE } from './land';
import { makeRim } from './lodge';
import { makeSnow } from './snow';
import { makeSnowman } from './snowman';
import { LODGE, snowAt } from './terrace';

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
  setting.setQuality(LEVELS.low);
  const lamp = setting.group.children.find((child) => child instanceof SpotLight)!;
  expect(lamp.shadow.mapSize.x).toBe(LEVELS.low.shadows);
  for (const shadows of [true, false, true]) {
    lamp.shadow.needsUpdate = false;
    setting.update({ seconds: 20 } as Frame, shadows);
    expect(lamp.shadow.needsUpdate).toBe(shadows);
  }

  // A ball stops at the flat ground, which looks up, at the front of the lodge, and at a fir, but not in the air.
  const { meets } = setting.snowballs!;
  expect(meets(new Vector3(0, 0.5, 6))).toBeUndefined();
  expect(meets(new Vector3(0, -0.01, 6))!.y).toBeGreaterThan(0.95);
  const { x, z, turn } = LODGE;
  expect(meets(new Vector3(x + Math.sin(turn), 2, z + Math.cos(turn)))).toBeUndefined();
  expect(meets(new Vector3(x, 2, z))!.z).toBeCloseTo(Math.cos(turn));
  expect(meets(new Vector3(10.9, 1.5, 0.6))!.z).toBeLessThan(0);
});

test('the snowman is wholly in the picture, or not at all', () => {
  const { mesh, arrange } = makeSnowman();
  const seen = new Set<string>();
  for (let aspect = 0.5; aspect < 2.6; aspect += 0.1) {
    const camera = new PerspectiveCamera(50, aspect);
    camera.position.set(0, 8, 9.5);
    camera.lookAt(0, 0, -2);
    camera.updateMatrixWorld();
    arrange(camera);
    if (!mesh.visible) {
      seen.add('hidden');
      continue;
    }
    mesh.updateMatrixWorld();
    const { min } = new Box3().setFromObject(mesh, true);
    expect(new Vector3(min.x, 1, mesh.position.z).project(camera).x).toBeGreaterThan(-1);
    seen.add('shown');
  }
  expect(seen.size).toBe(2);
});

test('the snowman scoops up snow, throws it at its target, and is back as it was', () => {
  const { mesh, throwAt, held, update } = makeSnowman();
  const figure = mesh.children[0]!;
  const places = (): Vector3[] => {
    const all: Vector3[] = [];
    mesh.updateMatrixWorld(true);
    figure.traverse((part) => void (part instanceof Mesh && all.push(new Vector3(0.4, 0.4, 0.4).applyMatrix4(part.matrixWorld))));
    return all;
  };
  const change = (before: Vector3[], after: Vector3[]) => Math.max(...after.map((each, i) => each.distanceTo(before[i]!)));
  const rest = places();
  expect(held()).toBeUndefined();
  for (const target of [new Vector3(-2, 1.6, 3.5), new Vector3(2.4, 1.6, -5)]) {
    throwAt(target);
    let [low, high, thrown, before] = [Infinity, 0, 0, places()];
    const way = target.clone().sub(mesh.position).setY(0).normalize();
    for (let i = 1; i <= 280; i++) {
      update(1 / 60, false);
      const now = places();
      // Quick only in the throw itself, and nowhere does an arm jump.
      expect(change(before, now)).toBeLessThan(0.25);
      before = now;
      const ball = held();
      const above = ball && ball.at.y - snowAt(ball.at.x, ball.at.z);
      // It gathers while the hand is in the snow, and nowhere else.
      if (ball && ball.size > 0.05 && ball.size < 1) low = Math.min(low, above!), high = Math.max(high, above!);
      if (!ball?.thrown || thrown) continue;
      thrown = i / 60;
      expect(new Vector3(0, 0, 1).applyQuaternion(figure.quaternion).setY(0).normalize().dot(way)).toBeGreaterThan(0.98);
      expect(ball.size).toBeGreaterThan(1);
      expect(ball.at.y).toBeGreaterThan(1.35);
    }
    expect(low).toBeGreaterThan(-0.1);
    expect(high).toBeLessThan(0.25);
    expect(thrown).toBeCloseTo(2.7, 1);
    expect(held()).toBeUndefined();
    expect(change(rest, places())).toBeLessThan(1e-6);
  }
});

test('a snowball meets the snowman, but nothing above or beside it', () => {
  const { meets } = makeSnowman();
  expect(meets(new Vector3(-10.9, 1, -3.9))).toBeDefined();
  expect(meets(new Vector3(-10.9, 4, -3.9))).toBeUndefined();
  expect(meets(new Vector3(-8, 1, -3.9))).toBeUndefined();
});

test('the snow on the table covers neither the draw pile nor the bomb, but is still there', () => {
  for (const [aspect, low] of [[1.8, false], [1.8, true], [0.46, false]] as const) {
    for (const players of [2, 3, 4, 5]) {
      const { table, card, pile, bomb } = layoutFor(aspect, players, low);
      const top = new Mesh();
      top.scale.set(table.x / 3, 1, table.z / 3);
      const lying = [{ ...pile, across: (CARD.width * card) / 2, deep: (CARD.height * card) / 2 }, { x: bomb.x, z: bomb.z, across: bomb.size, deep: bomb.size }];
      const [bare, clear] = [undefined, lying].map((each) => {
        const { mesh, arrange } = makeRim(top);
        arrange(table, each);
        mesh.updateMatrixWorld();
        const position = mesh.geometry.getAttribute('position');
        return Array.from({ length: position.count }, (_, i) => mesh.localToWorld(new Vector3().fromBufferAttribute(position, i)));
      }) as [Vector3[], Vector3[]];
      // None of it sticks out of the table where there is no room at all.
      const covered = (points: Vector3[]) => points.filter(({ x, y, z }) => y > 0 && lying.some((each) => Math.abs(x - each.x) < each.across + 0.04 && Math.abs(z - each.z) < each.deep + 0.04)).length;
      expect(covered(clear)).toBe(0);
      if (players === 3 && aspect > 1 && !low) expect(covered(bare)).toBeGreaterThan(0);
      // It only makes room there.
      expect(clear.filter((point, i) => point.distanceTo(bare[i]!) < 1e-6).length).toBeGreaterThan(bare.length * 0.6);
    }
  }
});
