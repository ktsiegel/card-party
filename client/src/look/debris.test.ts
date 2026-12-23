import { BoxGeometry, Quaternion, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { Block, Debris, fitShape, floor, meet, upright } from './debris';
import { DECK, seededRandom, WATER_LEVEL } from './shared';

/** A table's worth of planks, legs and cards, thrown up in the middle of four animals. */
function blowUp() {
  const random = seededRandom(4);
  const animals = [[-1.8, 3.5], [-5, -2.4], [0, -5], [5, -2.4]].flatMap(([x, z]) => upright({ x: x!, z: z!, radius: 1, bottom: 0, top: 2.8 }));
  const throwUp = (size: [number, number, number], x: number, z: number, card = false): Block => {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), random() * 0.2);
    const shape = fitShape(new BoxGeometry(...size), new Vector3(1, 1, 1), false);
    const block = new Block({ shape, position: new Vector3(x, 0.8 + random() * 0.1, z), turn, density: card ? 3 : 1, flutter: card ? 1.6 : 0 });
    block.v.set(x * 0.6 + random() - 0.5, 3 + random() * 4, z * 0.6 + random() - 0.5);
    block.w.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(8);
    return block;
  };
  const blocks: Block[] = [];
  for (let i = 0; i < 24; i++) blocks.push(throwUp([2.4, 0.26, 0.6], ((i % 4) - 1.5) * 2.6, (Math.floor(i / 4) - 2.5) * 0.7));
  for (let i = 0; i < 4; i++) blocks.push(throwUp([0.4, 0.7, 0.4], i % 2 ? 3 : -3, i < 2 ? 1.5 : -1.5));
  for (let i = 0; i < 16; i++) blocks.push(throwUp([0.8, 0.02, 1.1], ((i % 4) - 1.5) * 1.5, (Math.floor(i / 4) - 1.5) * 1.3, true));
  const world = { blocks, fixed: [floor(DECK), ...animals], animals, water: WATER_LEVEL, overWater: (x: number, z: number) => Math.abs(x) > DECK.right || z < DECK.back };
  const debris = new Debris(world);
  while (!debris.done) debris.step();
  return { debris, world };
}

test('debris comes to rest on the dock without sinking into it, itself or an animal, and stays there', () => {
  const { debris, world } = blowUp();
  const { blocks, fixed } = world;
  const deepest = (a: Block, b: Block): number => Math.min(0, ...(meet(a, b)?.touches.map(({ gap }) => gap) ?? []));
  blocks.forEach((block, i) => {
    for (const other of [...blocks.slice(i + 1), ...fixed]) expect(deepest(block, other)).toBeGreaterThan(-0.03);
  });

  // Left to gravity and friction alone, a wreck that wasn't held up would fall.
  const before = blocks.map(({ p }) => p.clone());
  for (const block of blocks) {
    block.v.set(0, 0, 0);
    block.w.set(0, 0, 0);
  }
  const after = new Debris(world, false);
  for (let i = 0; i < 60; i++) after.step();
  blocks.forEach((block, i) => block.wet || expect(block.p.distanceTo(before[i]!)).toBeLessThan(0.15));

  // The same every time, as the pieces must land alike for everyone.
  const [p, q, again] = [new Vector3(), new Quaternion(), new Vector3()];
  const second = blowUp().debris;
  blocks.forEach((_, i) => {
    debris.pose(i, 2.345, p, q);
    second.pose(i, 2.345, again, q);
    expect(again).toEqual(p);
  });
}, 60_000);
