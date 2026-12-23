import { BoxGeometry, Quaternion, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import type { Landing } from '../setting';
import { seededRandom, type Solid } from '../shared';
import { Block, Debris, fitShape, meet, type Meeting } from './debris';

const DOCK: Landing = { water: -0.6, deck: { left: -8.4, right: 8.4, back: -6.3, front: 11 }, posts: [{ x: 6, z: -5, radius: 0.1, bottom: 0, top: 6 }] };
const RIVER: Landing = { water: 0.3, posts: [] };
const ANIMALS: Solid[] = [[-1.8, 3.5], [-5, -2.4], [0, -5], [5, -2.4]].map(([x, z]) => ({ x: x!, z: z!, radius: 1, bottom: 0, top: 2.8 }));

/** A table's worth of planks, legs and cards, thrown up in the middle of four animals. */
function blowUp(landing: Landing): Debris {
  const random = seededRandom(4);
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
  const debris = new Debris(blocks, landing, ANIMALS);
  while (!debris.done) debris.step();
  return debris;
}

test('wreckage comes to rest on the dock or in the water, on something and not inside it', () => {
  const { blocks, fixed } = blowUp(DOCK);
  let highest = 0;
  blocks.forEach((block) => {
    const others = [...blocks, ...fixed].filter((other) => other !== block);
    const meetings = others.map((other) => meet(block, other)).filter((meeting): meeting is Meeting => !!meeting);
    for (const { touches } of meetings) for (const { gap } of touches) expect(gap).toBeGreaterThan(-0.03);
    expect(block.wet || meetings.length > 0).toBe(true);
    expect(block.v.length()).toBeLessThan(0.5);
    highest = Math.max(highest, block.p.y);
  });
  // Some of it lies on other pieces.
  expect(highest).toBeGreaterThan(0.3);
});

test('without a deck, everything ends up floating', () => {
  const { blocks, splashes } = blowUp(RIVER);
  expect(splashes.length).toBe(blocks.filter(({ wet }) => wet).length);
  expect(splashes.length).toBeGreaterThan(blocks.length * 0.8);
  for (const block of blocks.filter(({ wet }) => wet)) {
    expect(block.p.y).toBeGreaterThan(RIVER.water - 0.4);
    expect(block.p.y).toBeLessThan(RIVER.water + 1);
  }
});

test('heavy pieces bounce off the deck, and cards sail down slowly', () => {
  const drop = (size: [number, number, number], flutter = 0) => {
    const block = new Block({ shape: fitShape(new BoxGeometry(...size), new Vector3(1, 1, 1), false), position: new Vector3(0, 4, 0), density: 1, flutter });
    const debris = new Debris([block], DOCK, []);
    let [landed, bounce] = [0, 0];
    while (!debris.done) {
      debris.step();
      if (!landed && block.p.y < size[1] / 2 + 0.03) landed = debris.steps;
      if (landed) bounce = Math.max(bounce, block.v.y);
    }
    return { landed, bounce, thuds: debris.thuds.length };
  };
  const beam = drop([2, 0.3, 0.3]);
  const card = drop([0.8, 0.02, 1.1], 1.6);
  // It lands at about 9.
  expect(beam.bounce).toBeGreaterThan(1.3);
  expect(beam.bounce).toBeLessThan(3);
  expect(beam.thuds).toBeGreaterThan(0);
  expect(card.landed).toBeGreaterThan(beam.landed * 1.5);
  expect(card.thuds).toBe(0);
});

test('it is the same every time, and moves smoothly between its steps', () => {
  const [one, two] = [blowUp(DOCK), blowUp(DOCK)];
  const [p, before, after, q] = [new Vector3(), new Vector3(), new Vector3(), new Quaternion()];
  one.blocks.forEach((_, i) => {
    two.pose(i, 60 / 60, before, q);
    two.pose(i, 61 / 60, after, q);
    one.pose(i, 60.25 / 60, p, q);
    expect(p.distanceTo(before.lerp(after, 0.25))).toBeLessThan(1e-6);
  });
});
