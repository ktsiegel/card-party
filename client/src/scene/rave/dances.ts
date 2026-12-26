import { MathUtils, Quaternion, Vector3 } from 'three/webgpu';
import type { makeRig } from '../animals/rig';

type Rig = ReturnType<typeof makeRig>;

const { clamp, lerp } = MathUtils;
const PI = Math.PI;

/** How much longer an arm can grow to reach over a big head. */
const LONGEST = 1.75;

/** A pose at a moment of the dance. Hands are on the resting chest, x to the animal's own left, as shares of what it can reach where it matters. */
export interface Step {
  /** How far it sinks into its knees, from 0 to 1. */
  dip?: number;
  /** How high it is off the ground. */
  hop?: number;
  /** The hips to one side, and the chest's turns: forward, round and sideways. */
  hips?: number;
  lean?: number;
  twist?: number;
  roll?: number;
  /** The head's: down, round and sideways. */
  nod?: number;
  turn?: number;
  tilt?: number;
  /** How far each foot is lifted. */
  feet?: [number, number];
  /** Where the hands are, from the shoulder: outwards, up and forward. */
  hands: [Vector3, Vector3];
}

/** 1 on every beat, and 0 halfway between. */
const down = (t: number): number => (0.5 + 0.5 * Math.cos(t * 2 * PI)) ** 1.4;
const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

/** Each dance lasts four beats and then starts again. `t` counts them. */
export const DANCES = {
  /** One fist pumps on the beat, the other hand held before the chest. */
  pump: (t) => ({
    dip: down(t), hips: 0.05 * Math.sin(t * PI), nod: 0.2 * down(t) - 0.08, twist: 0.12, tilt: 0.06 * Math.sin(t * PI),
    hands: [v(0.42, lerp(1.02, 0.35, down(t)), 0.3), v(0.2, 0.02 + 0.06 * down(t), 0.5)],
  }),
  /** Both hands in the air, off the ground between the beats. */
  jump: (t) => {
    const high = Math.abs(Math.sin(t * PI));
    return {
      dip: down(t) * 1.3, hop: 0.44 * high ** 0.8, nod: -0.12 + 0.12 * down(t), feet: [0.1 * high, 0.1 * high],
      hands: [v(0.4 + 0.05 * Math.sin(t * PI * 2), 0.95 - 0.12 * down(t), 0.12), v(0.4 + 0.05 * Math.cos(t * PI * 2), 0.95 - 0.12 * down(t), 0.12)],
    };
  },
  /** From foot to foot, with bent arms that swing against them. */
  shuffle: (t) => {
    const side = Math.sin(t * PI);
    return {
      dip: down(t) * 0.8, hips: 0.17 * side, roll: -0.09 * side, tilt: 0.12 * side, nod: 0.1 * down(t), twist: 0.22 * side,
      feet: [Math.max(0, -side) * 0.26, Math.max(0, side) * 0.26],
      hands: [v(0.32, -0.12 + 0.22 * side, 0.42 + 0.12 * side), v(0.32, -0.12 - 0.22 * side, 0.42 - 0.12 * side)],
    };
  },
  /** Both arms up, swaying from side to side over two beats. */
  sway: (t) => {
    const side = Math.sin((t * PI) / 1);
    return {
      dip: down(t) * 0.5, hips: -0.08 * side, roll: 0.22 * side, tilt: 0.1 * side, nod: -0.14,
      hands: [v(0.4 - 0.22 * side, 0.95, 0.1), v(0.4 + 0.22 * side, 0.95, 0.1)],
    };
  },
  /** Draws circles in front with both hands. */
  circles: (t) => {
    const round = (at: number): Vector3 => v(0.26 + 0.24 * Math.cos(at), 0.22 + 0.27 * Math.sin(at), 0.5);
    return { dip: down(t) * 0.7, hips: 0.07 * Math.sin(t * PI), nod: 0.1 * down(t), twist: 0.1 * Math.sin(t * PI), hands: [round(t * PI), round(t * PI + PI)] };
  },
  /** Pushes the roof up on every beat. */
  roof: (t) => ({
    dip: down(t + 0.5) * 0.9, nod: -0.1 + 0.16 * down(t + 0.5), hips: 0.04 * Math.sin(t * PI), tilt: 0.05 * Math.sin((t * PI) / 2),
    hands: [v(0.42, 0.3 + 0.65 * down(t), 0.16), v(0.42, 0.3 + 0.65 * down(t), 0.16)],
  }),
} satisfies Record<string, (t: number) => Step>;
export type Dance = keyof typeof DANCES;

/** How many beats the DJ goes on for before starting again. The beat's own round is as long. */
export const SET = 64;
/** The hands on the decks: over the record on its own side, and on the mixer between the two. */
const RECORD = v(0.3, -0.2, 0.62);
const MIXER = v(-0.14, -0.2, 0.6);
/** Holding the headphones to the ear. */
const EAR = v(0.52, 0.36, 0.34);
const plus = (at: Vector3, x: number, y: number, z: number): Vector3 => v(at.x + x, at.y + y, at.z + z);
const ease = (from: number, to: number, at: number): number => MathUtils.smoothstep(at, from, to);

/** Bounces and points at the dancers, further along on every beat. */
function pointing(t: number, u: number, way: 1 | -1): Step {
  const along = lerp(-0.2, 0.7, (Math.floor(u) + ease(0, 0.3, u % 1)) / 4);
  const out = 0.55 + 0.45 * down(t);
  const point = v(along, 0.34 * out, 0.85 * out);
  const rest = plus(RECORD, 0, 0.03 * down(t), 0);
  const turned = way * (along - 0.1);
  return {
    dip: 0.9 * down(t), hips: 0.08 * Math.sin(t * PI), twist: 0.35 * turned - 0.12 * way, nod: 0.1 * down(t) - 0.04, turn: 0.6 * turned, roll: 0.05 * turned,
    hands: way > 0 ? [point, rest] : [rest, point],
  };
}

/** What the DJ does, from which beat on. `t` counts from the start of the set, and `u` from the start of each part. The hand at 0 is on our right. */
const PARTS: { from: number; pose(t: number, u: number): Step }[] = [
  {
    // Turns a knob and minds the record, eyes on the decks, and looks up at the end of each bar.
    from: 0,
    pose: (t, u) => {
      const up = ease(2.4, 3, u % 4) * (1 - ease(3.6, 4, u % 4));
      const side = Math.sin((t * PI) / 2);
      return {
        dip: 0.75 * down(t), hips: 0.07 * side, twist: 0.14, lean: 0.1 - 0.06 * up, roll: -0.04 * side, nod: 0.3 - 0.3 * up + 0.16 * down(t), turn: 0.3 - 0.45 * up, tilt: 0.05 * side,
        hands: [plus(RECORD, 0.05 * Math.sin(t * PI), 0.03 * down(t), 0.04 * Math.cos(t * PI)), plus(MIXER, 0.03 * Math.sin(t * 2 * PI), 0.03 * down(t + 0.5), 0.04 * Math.sin(t * PI))],
      };
    },
  },
  {
    // Listens to the next record, with the headphones pressed to one ear, and nudges it along.
    from: 8,
    pose: (t, u) => {
      const push = Math.max(0, Math.sin(u * PI)) ** 2;
      return {
        dip: 0.5 * down(t), hips: -0.05, twist: -0.1, lean: 0.12, roll: 0.07, nod: 0.2 + 0.12 * down(t), turn: -0.22, tilt: -0.22 + 0.05 * Math.sin((t * PI) / 2), feet: [0.07 * down(t + 0.5), 0],
        hands: [plus(EAR, 0, 0.02 * down(t), 0), plus(RECORD, -0.06 + 0.16 * push, 0.02, 0.1 * push - 0.04)],
      };
    },
  },
  {
    // Steps from side to side, and claps on every second beat.
    from: 16,
    pose: (t) => {
      const side = Math.sin((t * PI) / 2 + PI / 4);
      const clap = down((t + 1) / 2) ** 1.5;
      return {
        dip: 0.9 * down(t), hips: 0.15 * side, roll: -0.08 * side, twist: 0.16 * side, nod: 0.12 * down(t) - 0.02, tilt: 0.1 * side, turn: 0.15 * side,
        feet: [Math.max(0, -side) * 0.16, Math.max(0, side) * 0.16],
        hands: [v(lerp(0.34, -0.3, clap), 0.06, lerp(0.44, 0.7, clap)), v(lerp(0.34, -0.3, clap), 0.06, lerp(0.44, 0.7, clap))],
      };
    },
  },
  {
    // Scratches in bursts, with the other hand on the fader.
    from: 24,
    pose: (t, u) => {
      const busy = u % 4 < 2.5 ? 1 : 0.15;
      const rub = Math.sin(t * 4 * PI) * busy;
      return {
        dip: 0.35 + 0.4 * down(t), hips: 0.06 * Math.sin(t * PI), twist: 0.02 + 0.05 * rub, lean: 0.14, roll: -0.06, nod: 0.24 + 0.1 * down(t), turn: 0.34, tilt: 0.12 * Math.sin((t * PI) / 2),
        hands: [plus(RECORD, 0.06, 0.03, 0.03 + 0.13 * rub), plus(MIXER, 0.09 * Math.sin(t * 4 * PI + 1) * busy, 0, -0.04)],
      };
    },
  },
  // First with the hand on our right, and then with the other.
  { from: 32, pose: (t, u) => pointing(t, u, 1) },
  { from: 36, pose: (t, u) => pointing(t, u, -1) },
  {
    // The build-up: sinks lower over both knobs and turns them all the way.
    from: 40,
    pose: (t, u) => {
      const low = ease(0, 7, u);
      const shake = Math.sin(t * 4 * PI) * low;
      return {
        dip: 0.3 + 0.5 * low + 0.25 * down(t), twist: 0.05 * shake, lean: 0.06 + 0.14 * low, nod: 0.22 + 0.12 * down(t * 2) * low, tilt: 0.05 * shake, hips: 0.04 * Math.sin(t * PI),
        hands: [plus(MIXER, 0.12 + 0.03 * shake, 0.02 + 0.1 * low, 0.02), plus(MIXER, 0.12 - 0.03 * shake, 0.02 + 0.1 * low, 0.02)],
      };
    },
  },
  {
    // The drop: a leap, then one fist in the air. The only time an arm goes up.
    from: 48,
    pose: (t, u) => {
      const leap = u < 1 ? Math.sin(u * PI) : 0;
      const beaten = 0.28 * down(t);
      return {
        dip: 1.1 * down(t), hop: 0.3 * leap, hips: 0.08 * Math.sin(t * PI), twist: -0.1, nod: 0.14 * down(t) - 0.12, tilt: 0.08 * Math.sin(t * PI), feet: [0.08 * leap, 0.08 * leap],
        hands: [plus(RECORD, 0, 0.04 * down(t), -0.06), v(0.56, 0.95 - beaten, 0.18)],
      };
    },
  },
  {
    // Rolls the shoulders and hips with loose arms, looking out over the floor.
    from: 52,
    pose: (t) => {
      const side = Math.sin(t * PI);
      return {
        dip: 0.8 * down(t), hips: 0.13 * side, roll: -0.12 * side, twist: 0.2 * Math.sin(t * PI - 0.8), nod: 0.1 * down(t) - 0.05, turn: 0.35 * Math.sin((t * PI) / 4), tilt: 0.12 * side,
        hands: [v(0.34, -0.08 + 0.12 * side, 0.42 + 0.1 * side), v(0.34, -0.08 - 0.12 * side, 0.42 - 0.1 * side)],
      };
    },
  },
  {
    // Over to the other record, as at the start but on the other side.
    from: 58,
    pose: (t, u) => {
      const side = Math.sin((t * PI) / 2);
      const spin = ease(1, 1.4, u) * (1 - ease(1.6, 2.4, u));
      return {
        dip: 0.7 * down(t), hips: 0.06 * side, twist: -0.24, lean: 0.12, nod: 0.3 + 0.14 * down(t), turn: -0.25, tilt: 0.05 * side,
        hands: [plus(MIXER, 0.02, 0.03 * down(t + 0.5), 0.03 * Math.sin(t * PI)), plus(RECORD, 0.2 * spin, 0.1 * spin, 0.05 * Math.cos(t * PI) + 0.1 * spin)],
      };
    },
  },
];
/** Beats to get from one part into the next. */
const CHANGE = 0.8;

function between(a: Step, b: Step, share: number): Step {
  const mixed = (name: 'dip' | 'hop' | 'hips' | 'lean' | 'twist' | 'roll' | 'nod' | 'turn' | 'tilt'): number => lerp(a[name] ?? 0, b[name] ?? 0, share);
  const foot = (i: 0 | 1): number => lerp(a.feet?.[i] ?? 0, b.feet?.[i] ?? 0, share);
  // Round the chest, not through it.
  const hand = (i: 0 | 1): Vector3 => a.hands[i].clone().lerp(b.hands[i], share).add(v(0, 0, 0.12 * Math.sin(share * PI) * Math.min(1, a.hands[i].distanceTo(b.hands[i]))));
  return {
    dip: mixed('dip'), hop: mixed('hop'), hips: mixed('hips'), lean: mixed('lean'), twist: mixed('twist'), roll: mixed('roll'),
    nod: mixed('nod'), turn: mixed('turn'), tilt: mixed('tilt'), feet: [foot(0), foot(1)], hands: [hand(0), hand(1)],
  };
}

/** The DJ at a beat of the set, which has a part for every bar or two, so that it doesn't look like a loop. */
export function mixing(beats: number): Step {
  const t = ((beats % SET) + SET) % SET;
  const i = PARTS.findLastIndex(({ from }) => from <= t);
  const { from, pose } = PARTS[i]!;
  const u = t - from;
  if (u >= CHANGE) return pose(t, u);
  const last = PARTS.at(i - 1)!;
  const ago = i ? t : t + SET;
  return between(last.pose(ago, ago - last.from), pose(t, u), ease(0, CHANGE, u));
}

/** Bends an arm so that its hand is at a point measured from the shoulder. */
function reach({ shoulder, elbow, hand }: Rig, arm: Rig['arms'][number], to: Vector3): void {
  const [a, b] = [elbow.distanceTo(shoulder), hand.distanceTo(elbow)];
  const longer = clamp(to.length() / (a + b) / 0.97, 1, LONGEST);
  const length = clamp(to.length() / longer, Math.abs(a - b) + 0.02, (a + b) * 0.985);
  const line = to.clone().normalize();
  const forward = (a * a - b * b + length * length) / (2 * length);
  const out = new Vector3(0.9, -0.45, -0.1);
  out.addScaledVector(line, -out.dot(line)).normalize();
  const bend = line.clone().multiplyScalar(forward).addScaledVector(out, Math.sqrt(Math.max(0, a * a - forward * forward)));
  arm.lay(bend.multiplyScalar(longer).add(shoulder), line.multiplyScalar(length * longer).add(shoulder), shoulder, 1 + (longer - 1) * 0.25);
}

/** Strikes the pose at a moment of a dance. */
export function strike(rig: Rig, dance: (t: number) => Step, t: number): void {
  const { root, hips, chest, head, feet, arms, ends } = rig;
  const step = dance(t);
  const { dip = 0, hop = 0, hips: across = 0, lean = 0, twist = 0, roll = 0, nod = 0, turn = 0, tilt = 0, feet: lifted = [0, 0] } = step;
  const squash = dip * 0.105 - hop * 0.1;
  root.position.y = hop;
  root.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
  hips.position.set(across, hips.position.y, 0);
  hips.position.y = 0.5 + Math.abs(across) * 0.15;
  hips.rotation.set(lean * 0.4, twist * 0.4, across * 1.3);
  chest.position.x = -across * 0.2;
  chest.rotation.set(lean + 0.05 * dip, twist, roll - across * 0.6);
  head.rotation.set(nod, turn - twist * 0.6, tilt);
  feet.forEach((foot, i) => {
    foot.position.y = 0.1 + lifted[i]! + hop * 0.2;
    foot.rotation.x = lifted[i]! * 2.2 + hop * 0.9;
  });
  arms.forEach((arm, i) => reach(rig, arm, step.hands[i]!));
  // Ears and tails are a little late.
  const late = dance(t - 0.16);
  const lag = (late.dip ?? 0) - dip + ((late.hop ?? 0) - hop) * 3;
  ends.forEach(({ bone, line, on }) => {
    const side = Math.sign(line.x) || 1;
    if (on === 'head') bone.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), side * lag * 0.16);
    else bone.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.4 * Math.sin(t * PI)).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), lag * 0.12));
  });
}
