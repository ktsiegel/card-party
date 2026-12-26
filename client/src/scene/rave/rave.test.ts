import { type BufferGeometry, type InstancedBufferGeometry, Mesh, PerspectiveCamera, Vector3, type WebGPURenderer } from 'three/webgpu';
import { float, vec3 } from 'three/tsl';
import { expect, test } from 'vitest';
import { BODIES } from '../animal-light';
import { type Arrangement, type Frame, TABLE_TOP } from '../setting';
import { beat, cheer, PARTY, partyAge, power } from './beat';
import { mixing, SET } from './dances';
import { makeRave } from './rave';
import { makeTable } from './table';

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

test('the crowd stays where it is while players walk to other places', () => {
  const { setting, run } = rave();
  const players = [[-5.4, -1.6], [0, -3.7], [5.4, -1.6]] as const;
  const put = (shift: number) => players.forEach(([x, z], i) => BODIES[(i + shift) % 3]!.set(x, z, 0.7, 2));
  put(0);
  run(0.1);
  const crowd = dancers(setting);
  for (let x = -5; x < 5; x++) {
    BODIES[0]!.set(x, -4.5, 0.7, 2);
    run(0.05);
    expect(dancers(setting)).toEqual(crowd);
  }
  put(1);
  run(0.2);
  expect(dancers(setting)).toEqual(crowd);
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

test.each([
  ['stands still', () => 5],
  ['runs slow', (t: number) => 5 + t / 2],
  ['jumps back and forth', (t: number) => 5 + t + 3 * Math.sign(Math.sin(t * 9))],
  ['comes and goes', (t: number) => (t % 2 < 1 ? 5 : undefined)],
])('everyone dances on when the clock of the music %s', (_, clock) => {
  const { setting } = rave();
  let t = 0;
  setting.listen!(() => clock(t));
  const step = 124 / 3600;
  let halts = 0;
  for (let i = 0; i < 1200; i++) {
    t += 1 / 60;
    const before = beat.value;
    setting.update({ delta: 1 / 60, still: false } as Frame, true);
    const moved = (beat.value - before + 64) % 64;
    // Only when the music is heard again does it go to another place.
    if (moved < step * 0.49 || moved > step * 1.51) halts++;
  }
  expect(halts).toBeLessThan(12);
});

test('the dance keeps to the music that is heard', () => {
  const { setting } = rave();
  let heard = 7;
  setting.listen!(() => heard);
  for (let i = 0; i < 600; i++) {
    heard += 1 / 60;
    setting.update({ delta: 1 / 60, still: false } as Frame, true);
  }
  expect(beat.value).toBeCloseTo((heard * 124) / 60 % 64, 1);
});

test('for someone who prefers reduced motion, nobody jumps and no confetti falls', () => {
  const { setting, run } = rave();
  setting.celebrate!(['#e5322d']);
  run(6, true);
  expect(cheer.value).toBe(0);
  expect(partyAge.value).toBeLessThanOrEqual(PARTY.grown);
});

test.each([[6.2, 2.6], [3.1, 2.5]])('a table of %f by %f breaks into sheets that together are as large as it was', (x, z) => {
  const table = makeTable();
  table.arrange({ x, z } as Arrangement['table']);
  const { parts } = table.wreck(vec3(0), float(0));
  const [sheets, bars, cases] = parts.map(({ pieces }) => pieces(new Vector3(x * 0.6, TABLE_TOP, z * 0.5)));
  // Seen from above, as each has a side below too.
  const areaOf = (piece: BufferGeometry): number => {
    const at = piece.getAttribute('position');
    let sum = 0;
    for (let i = 0; i < at.count; i += 3) {
      sum += Math.abs((at.getX(i + 1) - at.getX(i)) * (at.getZ(i + 2) - at.getZ(i)) - (at.getX(i + 2) - at.getX(i)) * (at.getZ(i + 1) - at.getZ(i))) / 4;
    }
    return sum;
  };
  const whole = Array.from({ length: 200 }, (_, i) => (i + 0.5) / 100 - 1).reduce((sum, depth) => sum + Math.min(1 + 0.5 * (depth + 0.05), 1, 1 - 0.6 * Math.max(0, depth - 0.55)) * 2 * x * (z / 100), 0);
  expect(sheets!.reduce((sum, piece) => sum + areaOf(piece), 0)).toBeCloseTo(whole, 0);
  expect(sheets!.length).toBeGreaterThan(8);
  expect(sheets!.length).toBeLessThan(26);
  // Each corner costs time to draw.
  expect(sheets!.reduce((sum, piece) => sum + piece.getAttribute('position').count, 0)).toBeLessThan(20000);
  for (const piece of [...sheets!, ...bars!, ...cases!]) {
    for (const { array } of Object.values(piece.attributes)) expect(array.every(Number.isFinite)).toBe(true);
  }
});

test('the DJ seldom raises an arm, does something else in every few bars, and never jerks from one move to the next', () => {
  const EACH = 1 / 16;
  const beats = Array.from({ length: SET / EACH }, (_, i) => i * EACH);
  const raised = beats.filter((t) => mixing(t).hands.some(({ y }) => y > 0.6));
  expect(raised.length * EACH).toBeGreaterThan(1);
  expect(raised.length * EACH).toBeLessThan(6);
  for (const t of beats) {
    const [now, next] = [mixing(t), mixing(t + EACH)];
    // The last leads back to the first.
    for (const i of [0, 1] as const) expect(now.hands[i].distanceTo(next.hands[i])).toBeLessThan(0.2);
    for (const name of ['dip', 'hop', 'hips', 'lean', 'twist', 'roll', 'nod', 'turn', 'tilt'] as const) {
      expect(Math.abs((now[name] ?? 0) - (next[name] ?? 0))).toBeLessThan(0.35);
    }
  }
  // No bar looks like the one two bars later.
  for (let bar = 0; bar < SET / 4; bar++) {
    const far = beats.slice(0, 4 / EACH).map((t) => Math.max(...[0, 1].map((i) => mixing(bar * 4 + t).hands[i]!.distanceTo(mixing(bar * 4 + 8 + t).hands[i]!))));
    expect(Math.max(...far)).toBeGreaterThan(0.2);
  }
});
