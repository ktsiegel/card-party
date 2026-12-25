import { Box3, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { type Avatar, avatarSchema } from '../../messages';
import { CARD } from '../cards';
import { type Layout, layoutFor, type Spot } from '../layout';
import { HANGING } from '../night-water/night-water';
import { DECK } from '../night-water/lake';
import { roomAt, setEdges } from '../river/raft';
import { TABLE_TOP } from '../setting';
import { makeAnimal } from './act';
import { ANIMALS } from './animals';
import { CLUB_LENGTH } from './rig';

const UP = new Vector3(0, 1, 0);
const LAYOUTS = [0.5, 1.6].flatMap((aspect) => [2, 3, 4, 5].map((players) => layoutFor(aspect, players)));

/** Points along the shaft of the club and its head while it can be seen, from the animal's feet. `still` is for reduced motion. The swing is cut off by another at frame `again`. */
function swing(avatar: Avatar, still: boolean, again = 0): { top: number; points: Vector3[]; feet: Vector3[] } {
  const animal = makeAnimal(ANIMALS[avatar](), 0);
  animal.body.updateMatrixWorld(true);
  const top = new Box3().setFromObject(animal.body).max.y;
  const club = animal.body.skeleton.bones[14]!;
  const points: Vector3[] = [];
  const feet: Vector3[] = [];
  animal.play('golf');
  for (let frame = 1; frame < 270 + again; frame++) {
    if (frame === again) animal.play('golf');
    animal.update({ seconds: still ? 0 : frame / 60, delta: 1 / 60, still });
    animal.body.updateMatrixWorld(true);
    feet.push(...[4, 5].map((bone) => animal.body.skeleton.bones[bone]!.getWorldPosition(new Vector3())));
    if (club.scale.x < 0.02) continue;
    const along = Array.from({ length: 8 }, (_, i) => new Vector3(0, 0.1 - (i / 7) * (CLUB_LENGTH + 0.03), 0));
    points.push(...[...along, new Vector3(0, -CLUB_LENGTH - 0.03, 0.08), new Vector3(0, -CLUB_LENGTH - 0.09, 0.19)].map((at) => at.applyMatrix4(club.matrixWorld)));
  }
  return { top, points, feet };
}

/** How far a point is from the nearest thing that a club must not touch, by the kind of thing. */
function gaps(at: Vector3, { table, card, players, hands }: Layout, seat: number): Record<string, number> {
  const from = ({ x, z }: { x: number; z: number }): number => Math.hypot(at.x - x, at.z - z);
  const share = Math.hypot(at.x / table.x, at.z / table.z);
  const wide = ((players.length < 4 ? 5 : 4) * CARD.width * card * 1.1) / 2;
  const cards = (hand: Spot): number => {
    const { x, z } = at.clone().sub(new Vector3(hand.x, 0, hand.z)).applyAxisAngle(UP, -hand.turn);
    return Math.max(Math.abs(x) - wide, Math.abs(z) - 0.12, at.y - TABLE_TOP - 0.1 - CARD.height * card);
  };
  return {
    // As if they were solid down to the ground.
    raft: Math.max(roomAt(at.x, at.z), at.y - TABLE_TOP),
    table: Math.max(from({ x: 0, z: 0 }) * (1 - 1 / share), at.y - TABLE_TOP),
    cards: Math.min(...hands.map(cards)),
    animal: Math.min(...players.map((other, i) => (i === seat ? Infinity : from(other) - 0.7 * other.size))),
    lantern: Math.min(...HANGING.map((thing) => Math.max(from(thing) - thing.radius, at.y - thing.top, thing.bottom - at.y))),
    ground: at.y,
  };
}

/** The least gaps round some points of an animal, in any seat at any table, and how far its feet stay from the dock's edge. */
function around(top: number, points: Vector3[], feet: Vector3[]): { least: Record<string, number>; dock: number } {
  const least: Record<string, number> = {};
  let dock = Infinity;
  for (const layout of LAYOUTS) {
    setEdges(layout.table);
    layout.players.forEach(({ x, z, turn, size, below = Infinity, mirrored }, seat) => {
      // As seats.ts does it.
      const scale = Math.min(size, below / (top * 1.09));
      const place = (point: Vector3) => point.clone().multiply(new Vector3(mirrored ? -scale : scale, scale, scale)).applyAxisAngle(UP, turn).add(new Vector3(x, 0, z));
      for (const foot of feet.map(place)) {
        dock = Math.min(dock, foot.z - DECK.back, DECK.right - Math.abs(foot.x));
      }
      for (const point of points) {
        for (const [kind, gap] of Object.entries(gaps(place(point), layout, seat))) {
          least[kind] = Math.min(least[kind] ?? Infinity, gap);
        }
      }
    });
  }
  return { least, dock };
}

test.each(avatarSchema.options)('the golf club of the %s touches nothing, and its feet stay on the dock, in any seat', (avatar) => {
  const { top, feet, points: moving } = swing(avatar, false);
  const cut = [60, 80, 95, 130].flatMap((again) => swing(avatar, false, again).points);
  const points = [...moving, ...swing(avatar, true).points, ...cut];
  expect(moving.length).toBeGreaterThan(1000);
  expect(points.length).toBeGreaterThan(moving.length * 5);
  const { least, dock } = around(top, points, feet);
  // Half the thickness of the club's head, and a little more round the table and the cards.
  expect(least.table).toBeGreaterThan(0.15);
  expect(least.raft).toBeGreaterThan(0.1);
  expect(least.cards).toBeGreaterThan(0.15);
  expect(least.animal).toBeGreaterThan(0.15);
  expect(least.lantern).toBeGreaterThan(0.05);
  expect(least.ground).toBeGreaterThan(0);
  // The middle of a foot.
  expect(dock).toBeGreaterThan(0);
});

test.each(avatarSchema.options)('the %s stays on the dock and out of the table while it turns round, in any seat', (avatar) => {
  const animal = makeAnimal(ANIMALS[avatar](), 0);
  const { bones } = animal.body.skeleton;
  animal.body.updateMatrixWorld(true);
  const top = new Box3().setFromObject(animal.body).max.y;
  const bone = animal.body.geometry.getAttribute('skinIndex');
  // Some points all over it, without the club, tears and curses.
  const chosen = Array.from({ length: Math.floor(bone.count / 53) }, (_, i) => i * 53).filter((i) => bone.getX(i) < 14 || bone.getX(i) > 25);
  const feet: Vector3[] = [];
  const points: Vector3[] = [];
  let frame = 0;
  for (const dance of ['spin', 'twerk'] as const) {
    animal.play(dance);
    for (let i = 0; i < 240; i++) {
      animal.update({ seconds: ++frame / 60, delta: 1 / 60, still: false });
      if (i % 5) continue;
      animal.body.updateMatrixWorld(true);
      feet.push(...[4, 5].map((foot) => bones[foot]!.getWorldPosition(new Vector3())));
      points.push(...chosen.map((point) => animal.body.getVertexPosition(point, new Vector3())));
    }
  }
  const { least, dock } = around(top, points, feet);
  // The tip of a long tail may just brush its edge.
  expect(least.table).toBeGreaterThan(-0.1);
  expect(dock).toBeGreaterThan(0);
});

test.each(avatarSchema.options)('the paws of the %s touch nothing as it flosses, in any seat', (avatar) => {
  const { body, play, update } = makeAnimal(ANIMALS[avatar](), 0);
  body.updateMatrixWorld(true);
  const top = new Box3().setFromObject(body).max.y;
  const [paws, feet]: Vector3[][] = [[], []];
  play('floss');
  for (let frame = 1; frame < 190; frame++) {
    update({ seconds: frame / 60, delta: 1 / 60, still: false });
    body.updateMatrixWorld(true);
    const at = (bone: number) => body.skeleton.bones[bone]!.getWorldPosition(new Vector3());
    paws!.push(at(9), at(13));
    feet!.push(at(4), at(5));
  }
  const { least, dock } = around(top, paws!, feet!);
  // The hippo's come nearest, and all of its paw is still outside the table.
  expect(least.table).toBeGreaterThan(0.05);
  expect(least.raft).toBeGreaterThan(0.15);
  expect(least.cards).toBeGreaterThan(0.15);
  expect(dock).toBeGreaterThan(0);
});
