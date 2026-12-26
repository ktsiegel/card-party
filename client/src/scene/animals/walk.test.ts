import { expect, test } from 'vitest';
import { layoutFor } from '../layout';
import { roomAt, setEdges } from '../river/raft';
import { makeWalk, type Place } from './walk';

const orders = (places: number[]): number[][] => (places.length < 2 ? [places] : places.flatMap((first) => orders(places.filter((each) => each !== first)).map((rest) => [first, ...rest])));
/** Every table, for every way to change places round it. You always stand in front. */
const TABLES = [[0.5, false], [1.6, false], [2, true]].flatMap(([aspect, low]) => [3, 4, 5].map((players) => layoutFor(aspect as number, players, low as boolean)));
const size = 0.56;

test.each([-6.3, undefined])('they walk round the table without bumping into each other or jumping, with ground until %s', (back) => {
  let [closest, fastest] = [Infinity, 0];
  for (const { players, table } of TABLES) {
    for (const order of orders([...players.keys()].slice(1))) {
      const stands = [0, ...order].map((to, from) => ({ from: players[from]!, to: players[to]!, radius: players[from]!.size * size }));
      const { seconds, at } = makeWalk(stands, { table, back });
      expect(seconds).toBeLessThan(2.9);
      expect(seconds === 0).toBe(order.every((to, i) => to === i + 1));
      let last: Place[] | undefined;
      for (let time = 0; time < seconds + 0.02; time += 0.02) {
        const now = at(time);
        now.forEach((one, i) => {
          // Off the table, and not off the dock.
          if (time > 0) expect(Math.hypot(one.x / table.x, one.z / table.z)).toBeGreaterThan(1.1);
          if (back) expect(one.z).toBeGreaterThan(back + 0.5);
          for (const other of now.slice(i + 1)) closest = Math.min(closest, Math.hypot(one.x - other.x, one.z - other.z) / (stands[i]!.radius * 2));
          if (last) fastest = Math.max(fastest, Math.hypot(one.x - last[i]!.x, one.z - last[i]!.z) / 0.02);
        });
        last = now;
      }
      last!.forEach((place, i) => {
        const { x, z, turn, size } = stands[i]!.to;
        expect([place.x, place.z, place.size]).toEqual([x, z, size]);
        expect(Math.cos(place.turn - turn)).toBeCloseTo(1);
      });
    }
  }
  // Whoever has the least room, with five on an upright phone, brushes past.
  expect(closest).toBeGreaterThan(0.7);
  expect(fastest).toBeLessThan(17);
});

test('at the river, tubes only ever touch the edge of the raft', () => {
  let nearest = Infinity;
  for (const { players, table } of TABLES) {
    setEdges(table);
    const wide = players.map(({ x, z, size }) => Math.min(size * 1.1, roomAt(x, z) - 0.08));
    for (const order of orders([...players.keys()].slice(1))) {
      const places = [0, ...order];
      // As wide as fits at the new place, as they are made there.
      const { seconds, at } = makeWalk(places.map((to, from) => ({ from: players[from]!, to: players[to]!, radius: wide[to]! })), { table, room: roomAt });
      for (let time = 0.1; time < seconds; time += 0.05) at(time).forEach(({ x, z }, i) => (nearest = Math.min(nearest, roomAt(x, z) - Math.min(wide[i]!, wide[places[i]!]!))));
    }
  }
  expect(nearest).toBeGreaterThan(-0.2);
});
