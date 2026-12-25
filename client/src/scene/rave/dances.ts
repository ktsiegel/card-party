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
  /** Behind the decks: one hand on them, and the other up for the last two beats. */
  mix: (t) => {
    const up = clamp(Math.min((t - 1.6) * 2.4, (3.95 - t) * 3), 0, 1);
    const ease = up * up * (3 - 2 * up);
    return {
      dip: down(t) * 0.8, nod: 0.24 * down(t), hips: 0.05 * Math.sin(t * PI), twist: -0.14 + 0.2 * ease, tilt: 0.08 * Math.sin((t * PI) / 2),
      hands: [v(0.3, -0.22 + 0.04 * down(t * 2), 0.5), v(lerp(0.3, 0.42, ease), lerp(-0.2, 0.92 - 0.2 * down(t), ease), lerp(0.5, 0.2, ease))],
    };
  },
} satisfies Record<string, (t: number) => Step>;
export type Dance = keyof typeof DANCES;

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
export function strike(rig: Rig, dance: Dance, t: number): void {
  const { root, hips, chest, head, feet, arms, ends } = rig;
  const step: Step = DANCES[dance](t);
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
  const late = DANCES[dance](t - 0.16) as Step;
  const lag = (late.dip ?? 0) - dip + ((late.hop ?? 0) - hop) * 3;
  ends.forEach(({ bone, line, on }) => {
    const side = Math.sign(line.x) || 1;
    if (on === 'head') bone.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), side * lag * 0.16);
    else bone.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.4 * Math.sin(t * PI)).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), lag * 0.12));
  });
}
