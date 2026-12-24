import { BoxGeometry, Quaternion, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import type { Landing } from '../setting';
import { seededRandom, type Solid } from '../shared';
import { Block, type BlockOptions, Debris, fitShape, GRAVITY, meet, type Meeting, STEP } from './debris';

const DOCK: Landing = { water: -0.6, deck: { left: -8.4, right: 8.4, back: -6.3, front: 11 }, posts: [{ x: 6, z: -5, radius: 0.1, bottom: 0, top: 6 }] };
const RIVER: Landing = { water: 0.3, posts: [] };
// Clear of the table, as in the game.
const ANIMALS: Solid[] = [[-1.8, 3.6], [-6.3, -2.4], [0, -5], [6.3, -2.4]].map(([x, z]) => ({ x: x!, z: z!, radius: 1, bottom: 0, top: 2.8 }));

const box = (size: [number, number, number], options: Partial<BlockOptions> = {}): Block =>
  new Block({ shape: fitShape(new BoxGeometry(...size), new Vector3(1, 1, 1), false), density: 1, ...options });

const finish = (debris: Debris): Debris => {
  while (!debris.done) debris.step();
  return debris;
};

/** As many pieces as a real table with its cards: planks that interlock, legs, splinters, hands of cards and a pile. */
function blowUp(landing: Landing, seed: number): Debris {
  const random = seededRandom(seed);
  const blocks: Block[] = [];
  const throwUp = (size: [number, number, number], x: number, y: number, z: number, options: Partial<BlockOptions> = {}): void => {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (random() - 0.5) * 0.1);
    const block = box(size, { position: new Vector3(x, y, z), turn, ...options });
    block.delay = Math.hypot(x - 3.5, z - 1.5) * 0.025;
    block.v.set(x * 0.4 + (random() - 0.5) * 2, 3.5 + random() * 5, z * 0.5 + (random() - 0.5) * 2);
    block.w.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(8);
    blocks.push(block);
  };
  const card = { density: 3, flutter: 1.6 };
  for (let i = 0; i < 32; i++) throwUp([2.6, 0.26, 0.6], ((i % 4) - 1.5) * 2.5, 0.73, (Math.floor(i / 4) - 3.5) * 0.62);
  for (let i = 0; i < 12; i++) throwUp([0.4, 0.55, 0.4], ((i % 4) - 1.5) * 2, 0.3, (Math.floor(i / 4) - 1) * 1.6);
  for (let i = 0; i < 34; i++) throwUp([0.16 + random() ** 2 * 0.42, 0.06, 0.07], 3.5 + (random() - 0.5) * 3, 0.8, 1.5 + (random() - 0.5) * 2, { density: 8 });
  for (let i = 0; i < 20; i++) throwUp([0.8, 1.1, 0.02], ((i % 5) - 2) * 0.9, 1.45, Math.floor(i / 5) - 1.5, card);
  for (let i = 0; i < 20; i++) throwUp([0.8, 0.02, 1.1], -4, 0.88 + i * 0.021, 1, card);
  return finish(new Debris(blocks, landing, ANIMALS));
}

test.each([['dock', DOCK, 1], ['dock', DOCK, 2], ['river', RIVER, 3], ['river', RIVER, 4]] as const)('a wreck on the %s comes to rest by itself, on something and not inside it (%#)', (_, landing, seed) => {
  const debris = blowUp(landing, seed);
  const { blocks, fixed, steps } = debris;
  // It was not cut off: everything lay still, and hardly moved in the last half second.
  expect(steps * STEP).toBeLessThan(6.9);
  const [now, then, turn, before] = [new Vector3(), new Vector3(), new Quaternion(), new Quaternion()];
  let moving = 0;
  blocks.forEach((block, i) => {
    expect(block.asleep).toBe(true);
    debris.pose(i, steps * STEP - 0.5, then, before);
    debris.pose(i, steps * STEP, now, turn);
    if (now.distanceTo(then) + turn.angleTo(before) * block.half.length() > 0.02) moving++;
  });
  expect(moving).toBeLessThan(5);

  let sunk = 0;
  for (const block of blocks) {
    const others = [...blocks, ...fixed].filter((other) => other !== block);
    const meetings = others.map((other) => meet(block, other)).filter((meeting): meeting is Meeting => !!meeting);
    if (meetings.some(({ touches }) => touches.some(({ gap }) => gap < -0.03))) sunk++;
    expect(block.wet || meetings.length > 0).toBe(true);
    if (block.wet) expect(Math.abs(block.p.y - landing.water)).toBeLessThan(1);
  }
  expect(sunk).toBe(0);
  expect(debris.splashes.length).toBe(blocks.filter(({ wet }) => wet).length);
  expect(debris.splashes.length > 90).toBe(landing === RIVER);
  // Each landing raises dust once. Pieces may bounce or roll over.
  expect(debris.thuds.length).toBeLessThan(80);
});

test('heavy pieces bounce off the deck, and cards sail down slowly', () => {
  const drop = (block: Block) => {
    const debris = new Debris([block], DOCK, []);
    let [landed, bounce] = [0, 0];
    while (!debris.done) {
      debris.step();
      if (!landed && block.p.y < 0.18) landed = debris.steps;
      if (landed) bounce = Math.max(bounce, block.v.y);
    }
    return { landed, bounce, thuds: debris.thuds.length };
  };
  const position = new Vector3(0, 4, 0);
  const beam = drop(box([2, 0.3, 0.3], { position }));
  const card = drop(box([0.8, 0.02, 1.1], { position, flutter: 1.6 }));
  // It lands at about 9.
  expect(beam.bounce).toBeGreaterThan(1.3);
  expect(beam.bounce).toBeLessThan(3);
  expect(beam.thuds).toBe(1);
  expect(card.landed).toBeGreaterThan(beam.landed * 1.5);
  expect(card.thuds).toBe(0);
});

test('a card that falls in the water comes up once and lies still, without hopping', () => {
  for (const tilt of [0, 0.4, 1.2]) {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt);
    const card = box([0.8, 0.02, 1.1], { position: new Vector3(0, 3, -9), turn, density: 3, flutter: 1.6 });
    const debris = new Debris([card], DOCK, []);
    let [rising, turns, highest] = [false, 0, -Infinity];
    while (!debris.done) {
      debris.step();
      if (!card.wet || card.asleep) continue;
      if (card.v.y > 0.05 !== rising) [rising, turns] = [!rising, turns + 1];
      if (turns) highest = Math.max(highest, card.p.y);
    }
    // Down, up, and still.
    expect(turns).toBe(2);
    expect(highest).toBeLessThan(DOCK.water + 0.02);
    expect(card.p.y).toBeCloseTo(DOCK.water, 1);
    expect(Math.abs(card.direction(1, new Vector3()).y)).toBeGreaterThan(0.98);
  }
});

test('beams that cross edge on edge stop each other', () => {
  // Both turned onto an edge, the upper one across the lower.
  const lower = box([2, 0.3, 0.3], { density: undefined, position: new Vector3(0, 1, 0), turn: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 4) });
  const upper = box([0.3, 0.3, 2], { position: new Vector3(0, 1.6, 0), turn: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 4) });
  const debris = new Debris([upper], DOCK, []);
  debris.fixed.push(lower);
  while (debris.steps * STEP < 0.4) debris.step();
  // Half of each beam's diagonal, one on top of the other.
  expect(upper.p.y).toBeGreaterThan(1 + 0.3 * Math.SQRT2 - 0.03);
});

test('small pieces slide to a stop', () => {
  const splinter = box([0.3, 0.06, 0.07], { position: new Vector3(0, 0.03, 0), density: 8 });
  splinter.v.set(1.5, 0, 0);
  finish(new Debris([splinter], DOCK, []));
  expect(splinter.p.x).toBeGreaterThan(0.05);
  expect(splinter.p.x).toBeLessThan(0.6);
});

test('fast splinters do not pass through a thin board', () => {
  const random = seededRandom(5);
  for (let i = 0; i < 40; i++) {
    const turn = new Quaternion(random(), random(), random(), random()).normalize();
    const splinter = box([0.3, 0.05, 0.05], { position: new Vector3(random() - 0.5, 2.5 + random(), random() - 0.5), turn, density: 8 });
    splinter.v.y = -8 - random() * 6;
    const debris = new Debris([splinter], DOCK, []);
    debris.fixed.push(box([2, 0.02, 2], { position: new Vector3(0, 1, 0), density: undefined }));
    for (let step = 0; step < 60; step++) {
      debris.step();
      expect(splinter.p.y > 0.95 || Math.max(Math.abs(splinter.p.x), Math.abs(splinter.p.z)) > 0.9).toBe(true);
    }
  }
});

test('a plank that stands on end falls over', () => {
  const plank = box([0.4, 2, 0.4], { position: new Vector3(0, 1, 0) });
  finish(new Debris([plank], DOCK, []));
  expect(plank.p.y).toBeLessThan(0.3);
});

test('pieces wait for the blast, then fly apart without catching on each other', () => {
  // The first two interlock. The third crosses the first right at the start.
  const [left, right, across] = [-0.95, 0.95, 0].map((x, i) => box([2, 0.2, 0.6], { position: new Vector3(x, 3 + (i === 2 ? 0.3 : 0), 0) })) as [Block, Block, Block];
  left.v.set(-0.4, 4, 0);
  right.v.set(0.4, 4, 0);
  across.v.set(0, 2, 0);
  right.delay = 0.1;
  const debris = new Debris([left, right, across], RIVER, []);
  while (debris.steps * STEP < 0.09) debris.step();
  expect(right.p.x).toBeCloseTo(0.95);
  while (debris.steps * STEP < 0.5) debris.step();
  // As in free flight.
  expect(left.p.x).toBeCloseTo(-0.95 - 0.4 * 0.5, 1);
  expect(left.p.y).toBeCloseTo(3 + 4 * 0.5 - (GRAVITY / 2) * 0.5 ** 2, 1);
  expect(across.p.y).toBeCloseTo(3.3 + 2 * 0.5 - (GRAVITY / 2) * 0.5 ** 2, 1);
  expect(right.w.length()).toBeLessThan(0.1);
});

test('it is the same every time, moves smoothly between its steps, and does nothing more once it is done', () => {
  const [one, two] = [blowUp(DOCK, 1), blowUp(DOCK, 1)];
  const [p, before, after, q] = [new Vector3(), new Vector3(), new Vector3(), new Quaternion()];
  one.blocks.forEach((_, i) => {
    two.pose(i, 60 / 60, before, q);
    two.pose(i, 61 / 60, after, q);
    one.pose(i, 60.25 / 60, p, q);
    expect(p.distanceTo(before.lerp(after, 0.25))).toBeLessThan(1e-6);
  });
  const { steps } = one;
  one.step();
  expect(one.steps).toBe(steps);
});

test('a block without a size or a weight is refused', () => {
  expect(() => box([1, 0, 1])).toThrow('A block needs');
  expect(() => box([1, 1, 1], { density: 0 })).toThrow('A block needs');
  expect(() => box([1, 1, 1], { density: NaN })).toThrow('A block needs');
});
