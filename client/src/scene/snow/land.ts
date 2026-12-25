import { CatmullRomCurve3, MathUtils, Vector3 } from 'three/webgpu';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { seededRandom } from '../shared';

// The shape of the mountains across the valley, measured from the viewer's eye, and where people ski on them.

/** The high peaks: across in radians, how far off, how high above our eyes, how steep, and which way their ridges run. */
const PEAKS: readonly [number, number, number, number, number][] = [
  [0.2, 250, 36, 0.8, 0.4],
  [-0.12, 285, 31, 0.62, 1.3],
  [-0.42, 240, 31, 0.68, 2.2],
  [0.55, 270, 32, 0.66, 0.9],
  [-0.78, 250, 33, 0.68, 0],
  [0.92, 240, 28, 0.64, 1.9],
];
/** The rounder ones before them, with the ski runs: across, in depth, how high, and how wide both ways. */
const HILLS: readonly [number, number, number, number, number][] = [
  [20, -152, 14, 60, 62],
  [-46, -168, 9, 50, 56],
  [84, -170, 12, 46, 56],
  [-112, -150, 8, 44, 52],
];
const FLOOR = -46;
/** The village at the bottom of the valley. */
export const VILLAGE = { x: -14, z: -112 };

const simplex = new SimplexNoise({ random: seededRandom(5) });
/** Sharp crests with smooth gullies between them. */
function ridged(x: number, z: number, rounds: number): number {
  let [sum, size, rate, weight] = [0, 0.5, 1, 1];
  for (let i = 0; i < rounds; i++) {
    const crest = (1 - Math.abs(simplex.noise(x * rate + i * 7.1, z * rate - i * 3.7))) ** 2 * weight;
    sum += crest * size;
    weight = MathUtils.clamp(crest * 1.6, 0, 1);
    size *= 0.5;
    rate *= 2.07;
  }
  return sum;
}

export function landAt(x: number, z: number): number {
  const [wx, wz] = [x + simplex.noise(x * 0.012, z * 0.012) * 14, z + simplex.noise(x * 0.012 + 9, z * 0.012) * 14];
  let high = FLOOR;
  for (const [across, far, top, steep, turn] of PEAKS) {
    const [dx, dz] = [wx - Math.sin(across) * far, wz + Math.cos(across) * far];
    const angle = Math.atan2(dz, dx) + turn;
    const out = Math.hypot(dx, dz) * (1 + 0.2 * Math.cos(angle * 3) + 0.08 * Math.cos(angle * 7 + turn));
    high = Math.max(high, top - out * steep + out * out * 0.0016);
  }
  const rise = MathUtils.smoothstep(high, FLOOR, -5);
  high += (ridged(x * 0.0095, z * 0.0095, 5) - 0.45) * (6 + 17 * rise);
  let round = -Infinity;
  for (const [hx, hz, top, wide, deep] of HILLS) {
    round = Math.max(round, FLOOR + (top - FLOOR) * Math.exp(-0.9 * (((wx - hx) / wide) ** 2 + ((wz - hz) / deep) ** 2)));
  }
  round += simplex.noise(x * 0.03, z * 0.03) * 1.6 + (ridged(x * 0.014 + 4, z * 0.014, 3) - 0.4) * 5;
  // One runs into the other.
  const apart = Math.max(0, 1 - Math.abs(high - round) / 9);
  return Math.max(high, round) + apart * apart * 2.2;
}

/** Where people ski down, wide and groomed, with the forest on both sides. */
export interface Run {
  points: Vector3[];
  /** Half as wide as it is. */
  wide: number;
}

/** Follows the slope down from a point, winding from side to side. It has to end before the next hill begins. */
function runFrom(x: number, z: number, wide: number, swerve: number, turns: number, phase: number, steps: number): Run {
  const points: Vector3[] = [];
  let [way, wayZ] = [0, 1];
  for (let i = 0; i < steps; i++) {
    points.push(new Vector3(x, landAt(x, z), z));
    const [dx, dz] = [landAt(x + 5, z) - landAt(x - 5, z), landAt(x, z + 5) - landAt(x, z - 5)];
    const steep = Math.hypot(dx, dz) || 1;
    // Always towards us, or nobody would see it.
    const angle = Math.atan2(-dx / steep, Math.max(0.35, -dz / steep)) + swerve * Math.sin(i * turns + phase);
    way += (Math.sin(angle) - way) * 0.4;
    wayZ += (Math.cos(angle) - wayZ) * 0.4;
    x += way * 2.2;
    z += wayZ * 2.2;
  }
  return { points, wide };
}

/** Winds through some places, seen from above. */
function runThrough(wide: number, ...places: [x: number, z: number][]): Run {
  const curve = new CatmullRomCurve3(places.map(([x, z]) => new Vector3(x, 0, z)));
  const points = curve.getSpacedPoints(Math.round(curve.getLength() / 2.2));
  for (const point of points) point.y = landAt(point.x, point.z);
  return { points, wide };
}

export const RUNS: readonly Run[] = [
  runThrough(2.7, [21, -149], [27, -141], [17, -132], [24, -121], [12, -111], [17, -99], [9, -88], [13, -79], [5, -70]),
  runThrough(2.3, [25, -151], [38, -146], [40, -134], [53, -125], [47, -113], [56, -101], [50, -90], [54, -81]),
  runThrough(2.1, [11, -151], [0, -144], [-3, -133], [-17, -127], [-16, -116], [-30, -105]),
  runThrough(2.6, [-46, -168], [-55, -156], [-43, -146], [-52, -133], [-41, -121], [-48, -107]),
  runThrough(2, [-40, -167], [-28, -159], [-31, -148], [-20, -140], [-25, -131], [-17, -121]),
  runFrom(84, -168, 2.8, 0.7, 0.42, 2, 36),
  runFrom(44, -236, 3.4, 0.6, 0.33, 0.2, 18),
  runFrom(58, -238, 3, 0.6, 0.4, 2.6, 34),
  runFrom(-34, -270, 3.6, 0.6, 0.3, 1.2, 20),
];
/** The lift goes straight up between them. */
export const LIFT = { from: new Vector3(-15, 0, -101), to: new Vector3(17, 0, -147) };
for (const end of [LIFT.from, LIFT.to]) end.y = landAt(end.x, end.z);

/** How far a point is from a line between two others, seen from above. */
function besides(x: number, z: number, a: Vector3, b: Vector3): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const along = MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(x - a.x - dx * along, z - a.z - dz * along);
}

/** Half as wide as a run is at one of its points. It is never the same for long, and the end loses itself among the trees. */
export const widthAt = ({ points, wide }: Run, i: number): number =>
  wide * (0.92 + 0.17 * Math.sin(i * 0.55 + wide * 9) + 0.08 * Math.sin(i * 1.37)) * (0.3 + 0.7 * MathUtils.smoothstep(points.length - 1 - i, 0, 8)) * (0.6 + 0.4 * MathUtils.smoothstep(i, 0, 4));

/** How far a point is outside the nearest run, or inside if below 0. */
export function offRuns(x: number, z: number): number {
  let least = Infinity;
  for (const run of RUNS) {
    const { points } = run;
    for (let i = 1; i < points.length; i++) {
      const point = points[i]!;
      if (Math.abs(point.x - x) + Math.abs(point.z - z) > 24) continue;
      least = Math.min(least, besides(x, z, points[i - 1]!, point) - widthAt(run, i));
    }
  }
  return least;
}

/** How far a point is from the lift. */
export const offLift = (x: number, z: number): number => besides(x, z, LIFT.from, LIFT.to);
