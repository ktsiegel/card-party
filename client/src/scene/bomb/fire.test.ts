import { type InstancedBufferAttribute, InstancedBufferGeometry, type Mesh, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { LEVELS } from '../quality';
import { makeFire } from './fire';

const DOCK = { water: -0.6, deck: { left: -8, right: 8, back: -6, front: 11 }, posts: [] };

function setUp(share: number, landing = DOCK) {
  const fire = makeFire(landing);
  fire.start(new Vector3(3, 0.86, 1.5), { x: 5, z: 2.8 }, [], share);
  const swarms: InstancedBufferGeometry[] = [];
  fire.group.traverse((object) => {
    const { geometry } = object as Mesh;
    if (geometry instanceof InstancedBufferGeometry) swarms.push(geometry);
  });
  /** How many particles last for a while and have to do with a place: those at its x and z. */
  const at = (x: number, z: number): number =>
    swarms.reduce((sum, geometry) => {
      const [from, move] = [geometry.getAttribute('aFrom'), geometry.getAttribute('aMove')];
      return sum + Array.from({ length: geometry.instanceCount }, (_, i) => i).filter((i) => move.getW(i) > 0 && Math.hypot(from.getX(i) - x, from.getZ(i) - z) < 0.5).length;
    }, 0);
  const showing = (): boolean => {
    let any = false;
    fire.group.traverseVisible((object) => (any ||= (object as Mesh).geometry instanceof InstancedBufferGeometry));
    return any;
  };
  /** How often the graphics card has been told of a change to each kind of particle. */
  const told = (): number[] => swarms.map((geometry) => (geometry.getAttribute('aMove') as InstancedBufferAttribute).version);
  return { fire, at, showing, told, drawn: swarms.reduce((sum, { instanceCount }) => sum + instanceCount, 0) };
}

test('lower quality levels draw fewer particles', () => {
  const [high, medium, low] = [LEVELS.high, LEVELS.medium, LEVELS.low].map(({ particles }) => setUp(particles).drawn);
  expect(medium).toBeLessThan(high! * 0.8);
  expect(low).toBeLessThan(medium! * 0.9);
  expect(low).toBeGreaterThan(100);
});

test('pieces raise dust on the deck and splash in the water, each once, and only when they are heavy enough', () => {
  const { fire, at, told } = setUp(1);
  const [beam, card, dropped] = [{ time: 1, x: -7, z: 9, weight: 0.8 }, { time: 1, x: 7, z: 9, weight: 0.01 }, { time: 1.2, x: 0, z: -9, weight: 0.5 }];
  expect([at(-7, 9), at(0, -9)]).toEqual([0, 0]);
  for (let i = 0; i < 3; i++) fire.show(1.3, [beam, card], [dropped]);
  expect(at(-7, 9)).toBe(1);
  expect(at(7, 9)).toBe(0);
  // Sixteen drops and two rings.
  expect(at(0, -9)).toBe(18);

  // Another blast starts without them, and far more hits than there is room for do no harm.
  const before = told();
  fire.start(new Vector3(3, 0.86, 1.5), { x: 5, z: 2.8 }, [], 1);
  expect([at(-7, 9), at(0, -9)]).toEqual([0, 0]);
  told().forEach((version, kind) => expect(version).toBeGreaterThan(before[kind]!));
  const many = Array.from({ length: 300 }, () => beam);
  fire.show(2, many, many);
  expect(at(-7, 9)).toBeLessThan(300);
});

test('the fire goes out, and what is burnt stays', () => {
  const { fire, showing } = setUp(1);
  fire.show(1, [], []);
  expect(showing()).toBe(true);
  fire.show(20, [], []);
  expect(showing()).toBe(false);
  expect(fire.group.children.some(({ visible }) => visible)).toBe(true);
});
