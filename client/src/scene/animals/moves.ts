// What the animals act out: the poses of each action, and when to strike them.

import type { AvatarAction } from '../../messages';

/** All that an animal can act out: also throwing a snowball, being hit by one, ducking it, flipping the table, and seeing someone do that. */
export type Act = AvatarAction | 'throw' | 'hit' | 'duck' | 'flip' | 'startle';

/** What sets one animal's acting apart from another's. 1 is ordinary, and the last three are 0 unless given. */
export interface Manner {
  /** How quickly it moves. */
  pace: number;
  /** How far it overshoots. */
  bounce: number;
  hop: number;
  /** How far it squashes when it lands. */
  weight: number;
  /** Rolls from side to side, steps from foot to foot, and jiggles, while it acts. */
  waddle?: number;
  step?: number;
  jiggle?: number;
}

/**
 * How far each part of a pose goes. Everything is 0 at rest. `shrug` brings the shoulders up and forward, with the head sunk between them,
 * `elbows` sticks them out, to show from behind, or below 0 tucks them in before the chest,
 * `akimbo` holds them as wide as they go, for hands on hips,
 * `cross` brings the brows down, `curse` lets signs fly from the mouth, `worry` lifts the brows in the middle, `sweat` has drops roll down the face and fly off it,
 * `rump` tips the hips back and up, or below 0 tucks them in, while the chest stays where it is, and `dip` goes deep into the knees, with the feet wide,
 * `crouch` folds the legs away under it,
 * `ride` lifts the foot at +x and leans to the other, or below 0 the other way round, `bob` lifts the whole animal a little,
 * `swing` is below 0 in a golf backswing, 0 at the ground and 1 at the end, `tap` lifts the toes of a foot, `back` steps away from the table, `pep` brings out the manner,
 * `aim` turns the whole animal, at 1 to whoever its snowball is for, and `aside` to that side, in radians. `ball` is the size of the snowball it holds.
 * `sink` bends the knees, with the feet where they are, `splay` steps them wide with the toes out, one up to 0.5 and then the other, and `stride` puts one far back, that at -x or below 0 the other.
 * At `iron` 1 the hands go exactly where the dumbbells have to be, which is at its sides, but for `pick` where they lie on the floor, `curl` up in the hand at +x
 * or below 0 the other, `rack` beside the shoulders and with `press` up from there, `front` before the thighs, and `middle` between the knees.
 * `flex` holds the upper arms out with the fists up, only that at +x with `lone` at 1, or the other below 0, and `muscle` is how far their muscles pop out.
 */
export const CHANNELS = [
  'jump', 'squash', 'lean', 'twist', 'nod', 'turn', 'tilt', 'shut', 'joy', 'flat', 'wail', 'laugh', 'tears', 'cross', 'curse', 'worry', 'sweat',
  'swing', 'grip', 'sway', 'lift', 'shrug', 'elbows', 'akimbo', 'hips', 'rump', 'dip', 'crouch', 'ride', 'bob', 'tap', 'back', 'pep', 'aim', 'aside', 'ball',
  'sink', 'splay', 'stride', 'iron', 'pick', 'curl', 'rack', 'press', 'front', 'middle', 'flex', 'lone', 'muscle',
] as const;
export type Channel = (typeof CHANNELS)[number];

/** Places for a hand to go. */
export type Place = 'rest' | 'hip' | 'low' | 'high' | 'wave' | 'out' | 'face' | 'palm' | 'brow' | 'chin' | 'side' | 'grip' | 'floss' | 'reins' | 'lasso' | 'ahead' | 'across' | 'knees' | 'snow' | 'pack' | 'cocked' | 'thrown' | 'edge' | 'iron';

export interface Pose extends Partial<Record<Channel, number>> {
  /** Where both hands go, or the one at +x and then the other. */
  hands?: Place | [Place, Place];
  /** What goes to and fro around the pose: how far, and how often a second. */
  shake?: [channel: Channel, reach: number, rate: number][];
  /** How quickly the pose is taken up. */
  speed?: number;
  /** How many times it has turned round since the action began. It should end on a whole number, to face the table again. */
  rounds?: number;
  /** Has its dumbbells in its hands. */
  carry?: boolean;
}

/**
 * Each action is a few poses and when to strike them. Springs carry the avatar from one to the next,
 * which overshoot a little and settle, and pick up from wherever an interrupted action had got to.
 * With reduced motion, the pose at `still` is taken up slowly and held. Only the hips still sway, gently.
 */
export interface Action {
  poses: [seconds: number, pose: Pose][];
  still: number;
  end: number;
  /** Every animal does it in the same time, because its sound has a beat. */
  onBeat?: boolean;
  /** When a snowball leaves the hand at -x. */
  release?: number;
  /** From when to when a snowball at where its face was goes over its head. */
  under?: [from: number, to: number];
}

/** The same action, twice as long. It stays that much longer in the pose at `still`, which is what it is about. */
export const longer = ({ poses, still, end }: Action): Action => ({
  still,
  end: end * 2,
  poses: poses.map(([seconds, pose], i) => [i > still ? seconds + end : seconds, pose]),
});

/** A step back from the table, for the club to swing in between. Any further, and some would step off the dock. */
const ADDRESS: Pose = { hands: 'grip', grip: 1, back: 0.55, lean: 0.12, nod: 0.34 };
const FOLLOW: Pose = { hands: 'grip', grip: 1, back: 0.55, swing: 1, twist: 0.2, turn: 0.1, nod: -0.12, tilt: 0.14, squash: -0.05 };
/** Hands on hips, chest out. */
const AKIMBO: Pose = { hands: 'hip', akimbo: 1, flat: 1, squash: -0.05, lean: -0.08 };
/** Bowed over, with its face in its paws. */
const WEEP: Pose = {
  hands: 'face', elbows: -1, shrug: 1, squash: -0.04, nod: 0.34, lean: 0.04, shut: 1, wail: 1, tears: 1, pep: 0.3, speed: 14,
  shake: [['squash', 0.08, 2.8], ['shrug', 0.12, 2.8], ['nod', 0.07, 2.8], ['tilt', 0.1, 0.7]],
};
/** Leaning over the table, to tell someone off. */
const RANT: Pose = { cross: 1, curse: 1, wail: 0.85, lean: 0.14, nod: 0.06, pep: 1, speed: 16 };
/** Hunched up and trembling, with an eye out for whatever is coming. */
const FRET: Pose = { hands: 'low', worry: 1, sweat: 1, flat: 1, shrug: 0.8, squash: 0.06, lean: -0.06, pep: 0.2, speed: 16 };
/** Its face in one paw, shaking its head at what it just saw. */
const DESPAIR: Pose = { hands: ['rest', 'palm'], elbows: -1, shrug: 1, nod: 0.36, lean: 0.06, twist: 0.35, turn: -0.4, tilt: -0.08, shut: 1, flat: 1, shake: [['turn', 0.2, 0.9]] };
/** On an invisible horse: it sits deep, and never smiles. The hops keep to a beat of 0.45 seconds. */
const RIDER: Pose = { hands: 'reins', dip: 0.8, back: 0.36, lean: 0.17, nod: -0.14, flat: 1, speed: 26 };
/** One hop in every beat. */
const GALLOP: Pose['shake'] = [['ride', 1, 1 / 0.45]];
/** What the head and body do from beat to beat while the arms go through the macarena. */
const GROOVE: Pose = { joy: 0.6, speed: 24, shake: [['hips', 0.06, 1.67], ['squash', 0.03, 3.33]] };
/** Bent low over its knees with its side and back to the table, and still but for the hips. It looks back over its shoulder, as the cards hide the rest from friends. */
const SHOW_OFF: Pose = { hands: 'knees', elbows: 0.7, rounds: 0.35, back: 0.28, dip: 1, lean: 1.05, nod: -0.75, joy: 1, laugh: 1, speed: 60 };
/** How far the hips pop, and how often a second. */
const POPS: Pose['shake'] = [['rump', 1, 3.33]];
/** How far the hips go to each side in a floss. */
export const FLOSS_HIPS = 0.17;
/** Bent down to the snow, with both paws in it. */
const STOOP: Pose = { hands: 'snow', aside: 1.5, aim: 0.2, back: 0.55, lean: 0.85, nod: -0.25, squash: 0.2 };
/** As low as it gets, with its paws over its ears. */
const HUDDLE: Pose = { hands: 'side', crouch: 1.1, squash: 0.5, lean: 0.1, nod: 0.3, shrug: 1, shut: 1, flat: 1, worry: 1 };
/** Bent down between its dumbbells, with its back straight. */
const REACH: Pose = { hands: 'iron', iron: 1, pick: 1, lean: 0.78, sink: 0.2, squash: 0.1, rump: 0.25, nod: -0.3, flat: 1, speed: 13 };
/** On its feet, with the dumbbells hanging at its sides. */
const HANG: Pose = { hands: 'iron', iron: 1, carry: true, flat: 1, squash: -0.03, lean: -0.05, speed: 13 };
/** When it has both dumbbells in its hands, when it stands, when it goes down to put them back, and when it lets go. */
export const LIFT = { grab: 0.62, up: 0.74, down: 4.45, drop: 5 };
/** Picks up its dumbbells, does something with them, and puts them back. The seconds of the `reps` are from the start too. */
const lift = (still: number, ...reps: Action['poses']): Action => ({
  onBeat: true,
  still: still + 4,
  end: 5.75,
  poses: [
    [0, { hands: 'low', nod: 0.3, squash: -0.03, flat: 1 }],
    [0.14, REACH],
    [LIFT.grab, { ...REACH, carry: true }],
    [LIFT.up, HANG],
    ...reps,
    [LIFT.down, { ...REACH, carry: true, speed: 12 }],
    [LIFT.drop, REACH],
    // That was heavy.
    [LIFT.drop + 0.1, { hands: 'low', joy: 1, laugh: 1, squash: -0.05, nod: -0.1, speed: 12 }],
  ],
});
/** What the hardest part of a lift looks like in the face. */
const EFFORT: Pose = { shut: 0.55, worry: 0.4, wail: 0.22, flat: 1 };
const RACK: Pose = { ...HANG, rack: 1, lean: -0.04 };
const LUNGE: Pose = { ...HANG, ...EFFORT, sink: 0.13, squash: 0.02, lean: 0.02, speed: 8 };
/** The foot goes back before it goes down. */
const STEP: Pose = { ...HANG, speed: 9 };
const HINGE: Pose = { ...HANG, front: 1, speed: 9 };
const HINGED: Pose = { ...HINGE, ...EFFORT, lean: 0.95, rump: 0.85, sink: 0.07, nod: -0.55, speed: 7 };
const SUMO: Pose = { ...HANG, middle: 1, splay: 1, speed: 10 };
const SUMO_LOW: Pose = { ...SUMO, ...EFFORT, sink: 0.14, squash: 0.04, lean: 0.1, nod: -0.05 };
/** Shows off its arms. */
const FLEX: Pose = { hands: 'high', flex: 1, muscle: 1.15, lean: -0.08, squash: -0.05, joy: 0.7, speed: 17, shake: [['muscle', 0.2, 2.2]] };
/** When the club comes down to the ground. */
const IMPACT = 1.45;

export const MOVES: Record<Act, Action> = {
  nope: {
    still: 1,
    end: 2.5,
    poses: [
      [0, { hands: 'out', squash: 0.05, nod: 0.08, shut: 0.1, flat: 1 }],
      [0.2, { ...AKIMBO, nod: 0.04, shut: 0.12, speed: 15, shake: [['turn', 0.95, 1.6], ['tap', 0.4, 3.2]] }],
      [1.95, { ...AKIMBO, nod: -0.22, tilt: 0.12, shut: 1 }],
    ],
  },
  yay: {
    still: 1,
    end: 2.4,
    poses: [
      [0, { hands: 'low', squash: 0.2, nod: 0.2, lean: 0.12, joy: 0.6 }],
      [0.24, { hands: 'high', jump: 1, joy: 1, laugh: 1, nod: -0.14, speed: 17, shake: [['tilt', 0.16, 1.25]] }],
      [2, { hands: 'high', squash: 0.12, joy: 1, laugh: 1, nod: -0.1 }],
    ],
  },
  golf: {
    still: 5,
    end: 3,
    poses: [
      [0, { ...ADDRESS, speed: 9 }],
      [0.5, { ...ADDRESS, shake: [['swing', 0.07, 2.4]] }],
      // Not all the way up, where the club would meet a lantern.
      [0.9, { ...ADDRESS, swing: -0.55, twist: -0.5, turn: 0.35, nod: 0.22, tilt: -0.08, squash: -0.04, speed: 10 }],
      [IMPACT, { ...ADDRESS, squash: 0.05, speed: 22 }],
      [IMPACT + 0.2, { ...FOLLOW, speed: 12 }],
      [2.05, { ...FOLLOW, joy: 1, laugh: 1 }],
      [2.75, { hands: 'low' }],
    ],
  },
  sob: {
    still: 1,
    end: 3,
    poses: [
      [0, { hands: 'out', squash: -0.06, nod: -0.24, flat: 1 }],
      [0.3, WEEP],
      // Peeps over its paws, to see whether anyone minds.
      [2.05, { ...WEEP, lift: -0.17, shut: 0, wail: 0.4, shake: [] }],
      [2.6, { hands: 'low', squash: -0.03, nod: -0.1, tilt: 0.1, shut: 0.6, flat: 1 }],
    ],
  },
  // Waves and scratches with the hand that the player's own seat shows best, the one away from the table.
  wave: {
    still: 1,
    end: 2.4,
    poses: [
      [0, { hands: ['rest', 'low'], squash: 0.09, tilt: -0.1 }],
      [0.18, { hands: ['rest', 'wave'], squash: -0.04, tilt: 0.2, nod: -0.06, joy: 1, laugh: 1, pep: 1, speed: 15, shake: [['sway', 0.24, 2.4], ['lift', 0.14, 2.4]] }],
    ],
  },
  hmm: {
    still: 1,
    end: 2.9,
    poses: [
      [0, { hands: ['rest', 'out'], squash: 0.05, nod: 0.08 }],
      [0.22, { hands: ['rest', 'chin'], elbows: 1, shrug: 0.4, nod: 0.12, lean: 0.05, tilt: 0.06, turn: -0.2, shut: 0.12, flat: 1, pep: 0.25, speed: 10, shake: [['lift', 0.03, 2.4]] }],
      // Round the outside, so that the hand never passes the brow.
      [1.3, { hands: ['rest', 'out'], nod: -0.05, flat: 1, speed: 17 }],
      [1.48, { hands: ['rest', 'side'], elbows: 1, shrug: 0.5, nod: 0.1, tilt: 0.32, turn: 0.05, flat: 1, speed: 20, shake: [['lift', 0.08, 2.7], ['tilt', 0.05, 2.7]] }],
      [2.66, { hands: ['rest', 'out'], tilt: 0.05, flat: 1, speed: 17 }],
    ],
  },
  floss: {
    still: 1,
    end: 3.2,
    poses: [
      // A step back from the table, which low hands would hit.
      [0, { hands: 'out', back: 0.4, flat: 1, speed: 20 }],
      [0.12, { hands: 'floss', back: 0.4, flat: 1, speed: 20, shake: [['hips', FLOSS_HIPS, 1.9], ['squash', 0.035, 3.8]] }],
      [2.9, { hands: 'rest', back: 0.4, flat: 1 }],
    ],
  },
  angry: {
    still: 1,
    end: 3.2,
    poses: [
      [0, { hands: 'low', squash: 0.12, nod: 0.16, cross: 1, flat: 1 }],
      // Shakes a fist, draws breath, and then really lets go.
      [0.25, { ...RANT, hands: ['hip', 'high'], shake: [['lift', 0.16, 4.2], ['turn', 0.16, 2.1], ['nod', 0.08, 4.2]] }],
      [1.25, { hands: 'low', cross: 1, flat: 1, squash: -0.07, lean: -0.1, nod: -0.16 }],
      [1.5, { ...RANT, hands: 'high', jump: 0.35, wail: 1, shake: [['lift', 0.2, 4.2], ['tilt', 0.14, 2.1], ['turn', 0.12, 4.2]] }],
      [2.65, { ...AKIMBO, cross: 1, nod: -0.2, turn: 0.35, shut: 0.3 }],
    ],
  },
  sweat: {
    still: 1,
    end: 3.2,
    poses: [
      [0, { hands: 'out', worry: 1, flat: 1, squash: -0.07, nod: -0.1, speed: 18 }],
      [0.2, { ...FRET, shake: [['turn', 0.42, 0.95], ['tilt', 0.05, 8], ['squash', 0.02, 8]] }],
      // Wipes its brow, from one side to the other and back.
      [1.35, { ...FRET, hands: ['low', 'brow'], elbows: -1, shrug: 1, nod: 0.24, shut: 0.75, speed: 14, shake: [['sway', 0.13, 1.3]] }],
      [2.25, { hands: ['low', 'out'], worry: 1, sweat: 0.6, flat: 1, speed: 20 }],
      // Phew.
      [2.45, { hands: 'low', worry: 1, shut: 1, wail: 0.35, squash: 0.1, nod: 0.14, tilt: 0.1, speed: 8 }],
    ],
  },
  facepalm: {
    still: 1,
    end: 3.1,
    poses: [
      // Can't believe it, and winds up.
      [0, { hands: ['rest', 'out'], squash: -0.05, nod: -0.16, flat: 1, speed: 16 }],
      [0.4, { ...DESPAIR, speed: 20 }],
      // The paw slides down the face, and the eyes come out over it.
      [2.05, { ...DESPAIR, lift: -0.2, nod: 0.2, shut: 0.45, speed: 7, shake: [] }],
      [2.6, { hands: 'low', squash: 0.09, nod: 0.16, tilt: 0.08, shut: 0.6, flat: 1, speed: 9 }],
    ],
  },
  gangnam: {
    onBeat: true,
    still: 1,
    end: 4.2,
    poses: [
      [0, { ...RIDER, squash: 0.1, speed: 18 }],
      [0.2, { ...RIDER, shake: GALLOP }],
      [2, { ...RIDER, hands: ['reins', 'lasso'], tilt: -0.24, shrug: 0.6, shake: GALLOP }],
      [3.8, { ...RIDER, hands: ['reins', 'lasso'], tilt: -0.24, shrug: 0.6, nod: -0.24, squash: 0.06 }],
    ],
  },
  spin: {
    onBeat: true,
    still: 2,
    end: 3.2,
    poses: [
      [0, { hands: 'low', back: 0.32, squash: 0.12, twist: -0.5, turn: -0.2, joy: 0.6, speed: 12 }],
      [0.18, { hands: 'out', rounds: 3, back: 0.32, squash: -0.07, joy: 1, laugh: 1, speed: 17 }],
      // Dizzy, and not quite able to stand.
      [1.8, { hands: 'out', rounds: 3, worry: 1, flat: 1, squash: 0.05, shut: 0.35, speed: 9, shake: [['tilt', 0.34, 1.1], ['hips', 0.12, 1.1], ['nod', 0.14, 0.75], ['lift', 0.14, 2.2]] }],
      [2.85, { hands: 'low', rounds: 3, shut: 1, flat: 1, nod: 0.12, squash: 0.08 }],
    ],
  },
  macarena: {
    onBeat: true,
    still: 9,
    end: 4,
    poses: [
      [0, { ...GROOVE, speed: 14, shake: [] }],
      ...(
        [['ahead', 'rest'], ['ahead', 'ahead'], ['across', 'ahead'], ['across', 'across'], ['side', 'across'], ['side', 'side'], ['hip', 'side'], ['hip', 'hip']] as [Place, Place][]
      ).map((hands, beat): [number, Pose] => [0.1 + beat * 0.3, { ...GROOVE, hands, tilt: beat % 2 ? -0.08 : 0.08, elbows: hands.includes('side') ? 1 : 0 }]),
      [2.5, { ...AKIMBO, flat: 0, joy: 1, laugh: 1, speed: 20, shake: [['hips', 0.17, 1.9], ['squash', 0.035, 3.8]] }],
      [3.45, { hands: 'high', jump: 0.7, joy: 1, laugh: 1, nod: -0.12, speed: 18 }],
    ],
  },
  twerk: {
    onBeat: true,
    still: 1,
    end: 3.5,
    poses: [
      [0, { hands: 'low', squash: 0.1, joy: 0.6, speed: 16 }],
      [0.1, { ...SHOW_OFF, rounds: 0.39, speed: 16 }],
      [0.6, { ...SHOW_OFF, rounds: 0.39, turn: -0.6, shake: POPS }],
      // A look over the shoulder, to see whether everyone is watching.
      [1.2, { ...SHOW_OFF, turn: -1.2, twist: -0.2, shake: POPS }],
      [2.4, { ...SHOW_OFF, turn: -1.2, twist: -0.2, rump: 1.3 }],
      [2.85, { hands: 'low', rounds: 1, back: 0.38, joy: 1, laugh: 1, speed: 16 }],
      [3.2, { ...AKIMBO, flat: 0, rounds: 1, joy: 1, laugh: 1, tilt: 0.2 }],
    ],
  },
  curls: lift(0, [1.3, { ...HANG, ...EFFORT, speed: 20, shake: [['curl', 1, 0.65], ['tilt', 0.05, 0.65], ['twist', 0.07, 0.65]] }], [4.36, HANG]),
  lunge: lift(0, [1.25, { ...STEP, stride: 1 }], [1.45, { ...LUNGE, stride: 1 }], [2.05, HANG], [2.7, { ...STEP, stride: -1 }], [2.9, { ...LUNGE, stride: -1 }], [3.45, HANG]),
  press: lift(
    1,
    [1.15, RACK],
    ...[1.6, 2.6, 3.6].flatMap((at): Action['poses'] => [[at, { ...RACK, ...EFFORT, press: 1, shrug: 0.5, nod: -0.12, speed: 12 }], [at + 0.52, { ...RACK, speed: 9 }]]),
    [4.2, HANG],
  ),
  deadlift: lift(1, [1.15, HINGE], ...[1.45, 2.45, 3.45].flatMap((at): Action['poses'] => [[at, HINGED], [at + 0.5, HINGE]]), [4.2, HANG]),
  squat: lift(1, [0.8, { ...HANG, splay: 0.5, speed: 10 }], [1.1, SUMO], ...[1.45, 2.45, 3.45].flatMap((at): Action['poses'] => [[at, SUMO_LOW], [at + 0.5, SUMO]]), [4, { ...HANG, splay: 0.5, speed: 10 }], [4.26, { ...HANG, speed: 10 }]),
  flex: {
    onBeat: true,
    still: 2,
    end: 4.6,
    poses: [
      [0, { hands: 'low', squash: 0.1, nod: 0.12, flat: 1, speed: 15 }],
      [0.25, { ...FLEX, muscle: 0 }],
      [0.5, FLEX],
      // Admires one of them, and then the other.
      [1.65, { ...FLEX, hands: 'hip', akimbo: 1, lone: 1, muscle: 1.3, turn: 0.55, twist: -0.2, tilt: -0.08, nod: 0.12 }],
      [2.65, { ...FLEX, hands: 'hip', akimbo: 1, lone: -1, muscle: 1.3, turn: -0.55, twist: 0.2, tilt: 0.08, nod: 0.12 }],
      [3.6, { ...FLEX, muscle: 1.35, laugh: 1, joy: 1, nod: -0.1, squash: -0.07 }],
    ],
  },
  throw: {
    still: 3,
    end: 3.1,
    release: 2.06,
    poses: [
      // Has an idea, and turns away from the table to the snow beside it.
      [0, { hands: 'low', squash: 0.08, joy: 1, nod: -0.05, aim: 0.4, back: 0.2, speed: 14 }],
      [0.22, { ...STOOP, hands: 'low', lean: 0.3, squash: 0, speed: 13 }],
      [0.48, { ...STOOP, speed: 12, shake: [['sway', 0.06, 3.2], ['lift', 0.05, 3.2]] }],
      // Packs it, with an eye on where it will go.
      [1.02, { hands: 'pack', ball: 1, aim: 0.85, back: 0.35, nod: 0.2, joy: 1, shrug: 0.4, speed: 13, shake: [['lift', 0.05, 5], ['tilt', 0.06, 2.5]] }],
      [1.6, { hands: ['low', 'cocked'], ball: 1, aim: 1, back: 0.4, twist: -0.6, turn: 0.45, lean: -0.14, nod: -0.08, squash: -0.05, joy: 1, speed: 13 }],
      [1.96, { hands: ['rest', 'thrown'], ball: 1, aim: 1, back: 0.15, twist: 0.5, turn: -0.35, lean: 0.3, squash: 0.05, laugh: 1, joy: 1, speed: 24 }],
      [2.5, { hands: 'low', aim: 0.8, squash: -0.04, nod: -0.06, joy: 1, laugh: 1, pep: 0.6, speed: 11, shake: [['tilt', 0.08, 2.4]] }],
    ],
  },
  hit: {
    still: 1,
    end: 2.3,
    poses: [
      [0, { hands: 'out', squash: 0.16, nod: -0.4, lean: -0.2, back: 0.15, shut: 1, flat: 1, speed: 26 }],
      // Stands there with snow all over its face.
      [0.3, { hands: 'out', squash: 0.03, nod: 0.05, shut: 1, flat: 1, speed: 14 }],
      // As a wet dog does, fast enough to fling it off.
      [0.75, { hands: 'low', nod: 0.16, squash: 0.05, shut: 1, flat: 1, speed: 38, shake: [['turn', 0.85, 5.4], ['tilt', 0.26, 5.4], ['twist', 0.2, 5.4]] }],
      [1.5, { hands: 'low', nod: -0.06, worry: 0.6, laugh: 0.6, tilt: 0.1, speed: 12 }],
    ],
  },
  duck: {
    still: 0,
    end: 2.3,
    under: [0.18, 1.25],
    poses: [
      [0, { ...HUDDLE, speed: 19 }],
      // Is it gone?
      [1.4, { hands: 'low', crouch: 0.6, squash: 0.16, nod: -0.05, worry: 1, flat: 1, speed: 11, shake: [['turn', 0.5, 1.6]] }],
      [1.95, { hands: 'low', squash: -0.04, joy: 1, laugh: 1, speed: 12 }],
    ],
  },
  // Its heave is timed to `FLIP` in table-flip.ts.
  flip: {
    onBeat: true,
    still: 2,
    end: 3,
    poses: [
      // Up to the table, and both paws under its edge.
      [0, { hands: 'edge', back: -0.42, lean: 0.36, nod: -0.1, squash: 0.18, cross: 1, flat: 1, speed: 15 }],
      [0.49, { hands: 'high', back: -0.2, lean: -0.24, nod: -0.24, squash: -0.14, jump: 0.5, cross: 1, curse: 1, wail: 1, speed: 24 }],
      [1.1, { ...RANT, hands: 'high', lean: -0.05, wail: 1, shake: [['lift', 0.2, 4.2], ['tilt', 0.12, 2.1]] }],
      // There.
      [2, { ...AKIMBO, cross: 1, nod: -0.2, tilt: 0.14, shut: 0.5 }],
    ],
  },
  startle: {
    onBeat: true,
    still: 1,
    end: 2.8,
    poses: [
      [0, { hands: 'out', squash: 0.06, nod: 0.05, worry: 1, flat: 1, speed: 18 }],
      [0.12, { hands: 'high', back: 0.4, lean: -0.2, nod: -0.3, squash: -0.1, jump: 0.8, worry: 1, wail: 1, speed: 24 }],
      // Watches it all come down.
      [0.75, { ...FRET, back: 0.4, nod: -0.16, wail: 0.5 }],
      [1.5, { ...FRET, back: 0.25, nod: 0.12, shake: [['turn', 0.4, 0.95], ['tilt', 0.05, 8]] }],
    ],
  },
};

/** A hit from this many radians to the left of where it looks. The head is knocked the other way, and with none of it on the face, the eyes stay open. */
export function struck(turn: number): Action {
  const [front, side] = [Math.cos(turn), Math.sin(turn)];
  const [shut, worry] = front > 0.3 ? [1, 0] : [0, 0.8];
  const [[start, knocked], [stands, dazed], ...rest] = MOVES.hit.poses as [Action['poses'][number], Action['poses'][number], ...Action['poses']];
  return {
    ...MOVES.hit,
    poses: [
      [start, { ...knocked, nod: -0.4 * front, lean: -0.2 * front, back: 0.15 * Math.max(0, front), tilt: 0.4 * side, shut, worry }],
      [stands, { ...dazed, tilt: 0.12 * side, shut, worry }],
      ...rest,
    ],
  };
}

/** Nope for arms too short to reach any hips: it looks down and wriggles for them, then makes do. */
const NEARLY: Action = {
  still: 2,
  end: 3,
  poses: [
    MOVES.nope.poses[0]!,
    [0.2, { ...AKIMBO, nod: 0.36, lean: 0.06, shut: 0.1, speed: 15, shake: [['tilt', 0.13, 3.4], ['twist', 0.2, 3.4]] }],
    [0.95, MOVES.nope.poses[1]![1]],
    [2.45, MOVES.nope.poses[2]![1]],
  ],
};

/** Hmm for arms too short to scratch a head: two tries, then the head comes down to the claw, for nothing. */
const STRAIN: Action = {
  still: 1,
  end: 3.7,
  poses: [
    [0, MOVES.hmm.poses[0]![1]],
    [0.22, MOVES.hmm.poses[1]![1]],
    [0.95, { hands: ['rest', 'side'], elbows: 1, squash: -0.07, nod: -0.1, tilt: 0.22, turn: 0.2, shut: 0.7, flat: 1, speed: 16, shake: [['tilt', 0.035, 9]] }],
    [1.45, { hands: ['rest', 'low'], squash: 0.08, nod: 0.1, flat: 1 }],
    [1.65, { hands: ['rest', 'side'], elbows: 1, squash: -0.12, lean: -0.1, nod: -0.16, tilt: 0.34, turn: 0.3, shut: 1, flat: 1, speed: 18, shake: [['tilt', 0.045, 10]] }],
    [2.25, { hands: ['rest', 'side'], elbows: 1, squash: 0.1, lean: 0.16, nod: 0.42, tilt: 0.5, turn: 0.45, shut: 0.1, flat: 1, speed: 12, shake: [['tilt', 0.04, 7]] }],
    [2.95, { hands: 'low', squash: 0.13, nod: 0.3, shut: 0.55, flat: 1, speed: 8 }],
  ],
};

/** A sob for arms too short to cover any eyes: it wails at the sky, with its claws in the air. */
const HOWL: Action = {
  still: 1,
  end: 3,
  poses: [
    MOVES.sob.poses[0]!,
    [0.3, { ...WEEP, elbows: 1, shrug: 0.4, nod: -0.16, lean: -0.05 }],
    MOVES.sob.poses[3]!,
  ],
};

/** A wave from the feet up, for arms too short to show over anything. */
const WHOLE_BODY_WAVE: Action = {
  still: 1,
  end: 2.4,
  poses: [
    MOVES.wave.poses[0]!,
    [0.18, { hands: 'wave', squash: -0.1, nod: -0.1, joy: 1, laugh: 1, pep: 1, speed: 15, shake: [['tilt', 0.3, 1.9], ['twist', 0.25, 1.9], ['sway', 0.2, 3.8]] }],
  ],
};

/** A sweat for arms too short to wipe any brow: it shakes the drops off, like a wet dog. */
const SHAKE_OFF: Action = {
  still: 1,
  end: 3.2,
  poses: [
    MOVES.sweat.poses[0]!,
    MOVES.sweat.poses[1]!,
    [1.35, { ...FRET, hands: 'out', nod: 0.12, shut: 1, speed: 20, shake: [['turn', 0.5, 3.4], ['tilt', 0.2, 3.4], ['twist', 0.15, 3.4]] }],
    MOVES.sweat.poses[4]!,
  ],
};

/** A facepalm for arms too short to reach any face: a try, a look at the claw, and then only the head hangs. */
const HANG_HEAD: Action = {
  still: 2,
  end: 3.1,
  poses: [
    MOVES.facepalm.poses[0]!,
    [0.35, { hands: ['rest', 'palm'], elbows: 1, nod: 0.3, lean: 0.1, shut: 0.8, flat: 1, speed: 20 }],
    [1.2, { hands: 'low', nod: 0.55, lean: 0.12, squash: 0.08, shrug: 0.6, shut: 1, flat: 1, speed: 10, shake: [['turn', 0.32, 0.9]] }],
    MOVES.facepalm.poses[3]!,
  ],
};

/** How an animal does these with arms that reach nothing. */
export const SHORT_ARMED: Partial<Record<Act, Action>> = { nope: NEARLY, sob: HOWL, hmm: STRAIN, wave: WHOLE_BODY_WAVE, sweat: SHAKE_OFF, facepalm: HANG_HEAD };
