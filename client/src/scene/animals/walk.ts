// The way of animals that change places: round the table, past each other, and to their new places.

import { MathUtils } from 'three/webgpu';

const { clamp, euclideanModulo, lerp, smoothstep } = MathUtils;

/** Where an animal is, how far round it is turned, and how big it is. */
export interface Place {
  x: number;
  z: number;
  turn: number;
  size: number;
}

interface Walker {
  from: Place;
  to: Place;
  /** How much room it takes up, from its middle. */
  radius: number;
}

/** What is in the way: half the table's width and depth, and how far back the ground goes, if it ends. */
interface Ground {
  table: { x: number; z: number };
  back?: number | undefined;
  /** For those who sit in the water: how far a point is from what floats there. */
  room?: ((x: number, z: number) => number) | undefined;
}

export interface Walk {
  seconds: number;
  /** Where each of them is after so many seconds. */
  at(time: number): Place[];
}

/** How many seconds a walk takes at least, how far it gets in each one more, and how many it takes at most. */
const PACE = { least: 0.9, speed: 7.5, most: 2.3 };
/** Those who go to the left set off so much later, or earlier. The first that leaves everyone enough room is taken, or the one with the most. */
const LATER = [0, 0.25, 0.5, -0.25, -0.5];
const ENOUGH = 0.85;
/** How long they take to turn towards where they go, as a share of the way, and back to the table. */
const TURN = 0.16;
/** Those who go to the right pass the others on the table's side, and those who go to the left behind them, as far as one of these. */
const LANES = { near: 0.35, far: [0.75, 1.6] };

/** How many moments of the walk are planned, and how often they are gone over. */
const [STEPS, ROUNDS] = [40, 100];

/** The angle that is so much of the way from one to the other, the shorter way round. */
const between = (from: number, to: number, share: number): number => from + (euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI) * share;

/** The walk with the most room between those who meet. Those who sit in the water drift there, and only look a little to where they go. */
export function makeWalk(walkers: readonly Walker[], ground: Ground): Walk {
  let best: ReturnType<typeof plan> | undefined;
  for (const far of LANES.far) {
    for (const later of LATER) {
      const next = plan(walkers, ground, later, far);
      if (!best || next.room > best.room) best = next;
      if (best.room > ENOUGH) return best;
    }
  }
  return best!;
}

/** `room` is how close two of them get, where 1 is just next to each other. */
function plan(walkers: readonly Walker[], { table, back = -Infinity, room: clear }: Ground, later: number, far: number): Walk & { room: number } {
  /** On an ellipse with the shape of the table, which has a radius of 1. */
  const round = ({ x, z }: Place): { angle: number; far: number } => ({ angle: Math.atan2(z / table.z, x / table.x), far: Math.hypot(x / table.x, z / table.z) });
  const ways = walkers.map(({ from, to, radius }) => {
    const [a, b] = [round(from), round(to)];
    const line = (share: number): { x: number; z: number; out: { x: number; z: number } } => {
      const angle = between(a.angle, b.angle, share);
      const far = lerp(a.far, b.far, share);
      const [x, z] = [Math.cos(angle) * far * table.x, Math.sin(angle) * far * table.z];
      const length = Math.hypot(x, z);
      return { x, z, out: { x: x / length, z: z / length } };
    };
    let length = 0;
    for (let i = 1; i <= 20; i++) length += Math.hypot(line(i / 20).x - line((i - 1) / 20).x, line(i / 20).z - line((i - 1) / 20).z);
    const seconds = length < 0.01 ? 0 : Math.min(PACE.most, PACE.least + length / PACE.speed);
    // Round the back, a growing angle is to the right.
    const right = between(a.angle, b.angle, 1) > a.angle;
    return { from, to, radius, line, seconds, starts: seconds ? Math.max(0, right ? -later : later) : 0, lane: right ? -LANES.near : far };
  });

  const seconds = Math.max(0, ...ways.map((way) => way.starts + way.seconds));
  /** Where each of them is at each of the moments. */
  const paths = ways.map(({ from, to, line, seconds: own, starts, lane }) =>
    Array.from({ length: STEPS + 1 }, (_, step) => {
      const share = own ? smoothstep((step / STEPS) * seconds, starts, starts + own) : 1;
      if (share === 0 || share === 1) return { x: share ? to.x : from.x, z: share ? to.z : from.z };
      const { x, z, out } = line(share);
      const aside = lane * Math.sin(share * Math.PI);
      return { x: x + out.x * aside, z: z + out.z * aside };
    }),
  );
  // Then they step aside for each other all along the way, but not onto the table or off the ground.
  for (let round = 0; round < ROUNDS; round++) {
    for (let step = 1; step < STEPS; step++) {
      paths.forEach((path, i) => {
        const one = path[step]!;
        for (let j = i + 1; j < paths.length; j++) {
          const other = paths[j]![step]!;
          const [x, z] = [other.x - one.x, other.z - one.z];
          const apart = Math.hypot(x, z);
          const push = ways[i]!.radius + ways[j]!.radius - apart;
          if (push <= 0) continue;
          // Whoever has the lane by the table goes to the table, and the other away from it.
          const length = Math.hypot(one.x + other.x, one.z + other.z) || 1;
          const side = Math.sign(ways[j]!.lane - ways[i]!.lane) * 0.5;
          const away = { x: x / (apart || 1) + ((one.x + other.x) / length) * side, z: z / (apart || 1) + ((one.z + other.z) / length) * side };
          const scale = push / 2 / (Math.hypot(away.x, away.z) || 1);
          one.x -= away.x * scale;
          one.z -= away.z * scale;
          other.x += away.x * scale;
          other.z += away.z * scale;
        }
      });
    }
    paths.forEach((path, i) => {
      const { from, to, radius } = ways[i]!;
      const reach = ({ x, z }: { x: number; z: number }): number => Math.hypot(x / (table.x + radius), z / (table.z + radius));
      // Some places are nearer to the table than that.
      const least = Math.min(1, reach(from), reach(to));
      const wide = clear ? Math.min(radius, clear(from.x, from.z), clear(to.x, to.z)) : 0;
      const edge = Math.min(back + radius * 0.75, from.z, to.z);
      const old = path.map(({ x, z }) => ({ x, z }));
      for (let step = 1; step < STEPS; step++) {
        const at = path[step]!;
        // Smooth, so that nobody jumps aside.
        for (const axis of ['x', 'z'] as const) at[axis] = lerp(old[step]![axis], (old[step - 1]![axis] + old[step + 1]![axis]) / 2, 0.25);
        const far = reach(at);
        if (far < least) {
          at.x *= least / far;
          at.z *= least / far;
        }
        // Straight out from the middle, which takes a few goes where the edge is askew.
        for (let i = 0; clear && i < 4; i++) {
          const away = 1 + Math.max(0, wide - clear(at.x, at.z)) / Math.hypot(at.x, at.z);
          at.x *= away;
          at.z *= away;
        }
        at.z = Math.max(at.z, edge);
      }
    });
  }

  let room = Infinity;
  for (let step = 1; step < STEPS; step++) {
    paths.forEach((path, i) => {
      for (let j = i + 1; j < paths.length; j++) {
        const [one, other] = [path[step]!, paths[j]![step]!];
        room = Math.min(room, Math.hypot(one.x - other.x, one.z - other.z) / (ways[i]!.radius + ways[j]!.radius));
      }
    });
  }

  function spots(time: number): { x: number; z: number }[] {
    const step = seconds ? (time / seconds) * STEPS : STEPS;
    const [before, after] = [Math.floor(step), Math.ceil(step)];
    return paths.map((path) => ({ x: lerp(path[before]!.x, path[after]!.x, step - before), z: lerp(path[before]!.z, path[after]!.z, step - before) }));
  }

  return {
    room,
    seconds,
    at(time) {
      const [now, before, after] = [time, time - 0.06, time + 0.06].map((each) => spots(clamp(each, 0, seconds))) as [ReturnType<typeof spots>, ReturnType<typeof spots>, ReturnType<typeof spots>];
      return ways.map(({ from, to, seconds: own, starts }, i) => {
        const { x, z } = now[i]!;
        const share = own ? clamp((time - starts) / own, 0, 1) : 1;
        const facing = between(from.turn, to.turn, smoothstep(share, 0, 1));
        const looking = smoothstep(share, 0, TURN) * (1 - smoothstep(share, 1 - TURN, 1)) * (clear ? 0.35 : 1);
        const ahead = Math.atan2(after[i]!.x - before[i]!.x, after[i]!.z - before[i]!.z);
        return { x, z, turn: looking ? between(facing, ahead, looking) : facing, size: lerp(from.size, to.size, smoothstep(share, 0, 1)) };
      });
    },
  };
}
