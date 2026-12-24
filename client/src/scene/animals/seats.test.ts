import { AmbientLight, Box3, Group, PointLight, Scene, SkinnedMesh } from 'three/webgpu';
import { expect, test } from 'vitest';
import { avatarSchema } from '../../messages';
import { BODIES, standIn } from '../animal-light';
import { layoutFor } from '../layout';
import type { GameScene } from '../scene';
import type { Frame } from '../setting';
import { felt } from './material';
import { makeSeats } from './seats';

const ALL = avatarSchema.options;

function start() {
  const animals = new Group();
  const own = new PointLight();
  new Scene().add(animals, standIn(new AmbientLight()), own);
  const table = { layout: layoutFor(1.6, 4) };
  let step: (frame: Frame) => void;
  const seats = makeSeats({ animals, setting: {}, onFrame: (added: typeof step) => (step = added) } as unknown as GameScene, table);
  const frame = () => step({ seconds: 20, still: true } as Frame);
  return { animals, own, table, seats, frame };
}

test.each([[0.5, 'a phone'], [1.6, 'a computer']])('animals stand in their places at every table, at an aspect of %s (%s)', (aspect) => {
  const { animals, table, seats, frame } = start();
  for (const players of [2, 5, 3, 4]) {
    table.layout = layoutFor(aspect, players);
    seats.show(ALL.slice(0, players));
    frame();
    animals.updateMatrixWorld(true);
    expect(animals.children).toHaveLength(players);
    table.layout.players.forEach(({ x, z, turn, size, below = Infinity, mirrored = false }, i) => {
      const body = animals.children[i] as SkinnedMesh;
      expect(body.position.toArray()).toEqual([x, 0, z]);
      expect(body.rotation.y).toBe(turn);
      expect(body.scale.x < 0).toBe(mirrored);
      expect(body.scale.y).toBeLessThanOrEqual(size);
      body.computeBoundingBox(); // The one kept is from when it was first measured, right or wrong.
      const { max } = new Box3().setFromObject(body);
      expect(max.y).toBeLessThan(below);
      expect(seats.solids()[i]).toMatchObject({ x, z, top: expect.closeTo(max.y, 1) });
      expect(BODIES[i]).toMatchObject({ x, y: z });
    });
    // Those who left cast no shade.
    expect(BODIES.filter(({ w }) => w > 0)).toHaveLength(players);
  }
});

test('nobody shows until the table is laid for as many, and an animal that comes back is the same one', () => {
  const { animals, table, seats, frame } = start();
  seats.show(ALL.slice(0, 3));
  frame();
  expect(animals.visible).toBe(false);
  table.layout = layoutFor(1.6, 3);
  frame();
  expect(animals.visible).toBe(true);
  const [first] = animals.children;
  seats.show(ALL.slice(3, 6));
  expect(animals.children).not.toContain(first);
  seats.show(ALL.slice(0, 3));
  expect(animals.children[0]).toBe(first);
});

test('the felt leaves out the lights that it works out for itself', () => {
  const { own, frame } = start();
  frame();
  expect((felt.lightsNode as unknown as { getLights(): unknown[] }).getLights()).toEqual([own]);
});
