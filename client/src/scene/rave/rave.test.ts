import { type InstancedBufferGeometry, Mesh, PerspectiveCamera, type WebGPURenderer } from 'three/webgpu';
import { expect, test } from 'vitest';
import { BODIES } from '../animal-light';
import type { Frame } from '../setting';
import { cheer, PARTY, partyAge, power } from './beat';
import { makeRave } from './rave';

const table = { x: 6.1, z: 2.5 };
const viewport = { width: 1200, height: 800, pixelRatio: 1 };

function rave() {
  const setting = makeRave(new PerspectiveCamera(), {} as WebGPURenderer);
  setting.arrange({ table, viewport, panels: [] });
  const run = (seconds: number, still = false) => {
    for (let t = 0; t < seconds; t += 0.05) setting.update({ delta: 0.05, still } as Frame, true);
  };
  return { setting, run };
}

/** Where everyone on the dance floor stands. The DJ has the stage. */
function dancers(setting: ReturnType<typeof makeRave>): [x: number, z: number][] {
  const found: [number, number][] = [];
  setting.group.traverse((mesh) => {
    const geometry = mesh instanceof Mesh ? (mesh.geometry as InstancedBufferGeometry) : undefined;
    const places = geometry?.getAttribute('aPlace');
    if (places) for (let i = 0; i < geometry!.instanceCount; i++) found.push([places.getX(i), places.getY(i)]);
  });
  return found.filter(([, z]) => z > -11);
}

test('there is a crowd, but with open floor round every player and the table', () => {
  const { setting, run } = rave();
  const players = [[-5.4, -1.6], [0, -3.7], [5.4, -1.6]] as const;
  players.forEach(([x, z], i) => BODIES[i]!.set(x, z, 0.7, 2));
  run(0.1);
  const crowd = dancers(setting);
  expect(crowd.length).toBeGreaterThan(28);
  for (const [x, z] of crowd) {
    for (const [a, b] of players) expect(Math.hypot(x - a, z - b)).toBeGreaterThan(3);
    expect(Math.abs(x) > table.x + 1.5 || z < -table.z - 1.5).toBe(true);
  }
});

test('the lights for a completed stack grow, and are back to normal afterwards', () => {
  const { setting, run } = rave();
  const beats = (count: number) => (count * 60) / 124;
  run(1);
  const normal = power.value;
  setting.celebrate!(['#e5322d']);
  run(beats(PARTY.grown + 6));
  expect(power.value).toBeGreaterThan(normal * 1.3);
  expect(cheer.value).toBeGreaterThan(0.9);
  run(beats(PARTY.end));
  expect(power.value).toBeCloseTo(normal, 1);
  expect(cheer.value).toBe(0);
});

test('for someone who prefers reduced motion, nobody jumps and no confetti falls', () => {
  const { setting, run } = rave();
  setting.celebrate!(['#e5322d']);
  run(6, true);
  expect(cheer.value).toBe(0);
  expect(partyAge.value).toBeLessThanOrEqual(PARTY.grown);
});
