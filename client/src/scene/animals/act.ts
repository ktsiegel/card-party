// Brings an animal to life: it breathes, blinks and acts out the moves.

import { MathUtils, type Object3D, Quaternion, type SkinnedMesh, Vector3 } from 'three/webgpu';
import type { Hat } from '../../messages';
import type { Frame, Groove } from '../setting';
import { type Act, type Action, type Channel, CHANNELS, FLOSS_HIPS, longer, MOVES, struck, type Place, type Pose } from './moves';
import { CLUB_LENGTH, GROUND, HEART, LEGS, makeRig, NECK, type Parts, WAIST, WEIGHTS_SIZE } from './rig';

const { smoothstep } = MathUtils;
const FRONT = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);

/** How much longer an arm can grow to reach something. Any more looks like rubber. */
const LONGEST = 4 / 3;
/** The same for a hand that is held against the head, which comes down to meet it instead. */
const NATURAL = 1.2;
/** How far flossing turns the chest, which brings one shoulder forward and the other back, so that neither arm has to twist. */
const SHOULDERS = 0.32;
/** How far a hand sinks into fur that it touches. */
const SUNK = 0.012;
/** How deep in the body the shoulder of a short arm stays while that is away from its rest. Such an arm is so thin that its round end would show, or come off. */
const ROOTED = 0.07;
/** How fast it turns round, in turns a second, and spins when it goes round more than once, and how quickly it gets there. */
const TURN = 1.4;
const SPIN = 2.1;
/** How far a walking animal gets with a step of each foot, in its own size. */
const STRIDE = 1.15;
const TURNING_UP = 12;
/** How far down the body comes as the legs fold away under it. */
const FOLDED = 0.2;
/**
 * The foot that is up before each beat of a gallop: 1 for the one at +x. It steps to one side, the other, the first and hops there,
 * then the same from the other side. While it hops, the other foot stays up.
 */
const STEPS = [-1, 1, -1, 1, 1, -1, 1, -1];
/** How far ahead of the beat a gallop is, in beats, for the springs to be in time. */
const LEAD = 0.1;
/** Where each channel is among the springs. */
const SLOTS = Object.fromEntries(CHANNELS.map((channel, i) => [channel, i])) as Record<Channel, number>;

/** How an animal walks: how far it has come, in its own size, and how much it is on its way, from 0 to 1. */
export interface Gait {
  way: number;
  much: number;
}

export interface Animal {
  /** Stands on its origin. */
  body: SkinnedMesh;
  /** Puts this hat on it, or takes it off. Returns false if nothing changes. */
  wear(hat?: Hat): boolean;
  /** Starts an action at the next update, blending from whatever the animal is doing. `long` makes it last twice as long. */
  play(action: Act, long?: boolean): void;
  /** Throws a snowball at whoever is this many radians to the left of where it looks. */
  throwAt(angle: number): void;
  /** While it throws one: the snowball's size, where it is in the body's own space, and whether it has left the hand. */
  snowball(): { size: number; at: Vector3; thrown: boolean } | undefined;
  /** Is hit by a snowball, from this many radians to the left of where it looks. */
  hit(turn: number): void;
  /** Sets `onto` where snow that hit its head sticks, in the body's own space, looking out of it. That is on its face at 0, and else as many radians to its left. */
  onHead(onto: Object3D, turn: number): void;
  /**
   * Whether a snowball at where its face was goes over its head, if it gets there in so many seconds. Undefined unless it
   * ducks now.
   */
  under(soon: number): boolean | undefined;
  /**
   * Whether its dumbbells lie on the floor beside it all the time, or only while it lifts them. They lie this far behind it,
   * or in front below 0, and it walks back to them.
   */
  equip(always: boolean, behind?: number): void;
  /** Ends what it is doing, and it goes back to rest. */
  rest(): void;
  /** Whether it is acting out a sob. */
  crying(): boolean;
  /** Answers whether it does more than breathe, look around and move to the music, which it does with a `groove` while it isn't acting. */
  update(frame: Pick<Frame, 'seconds' | 'delta' | 'still'>, groove?: Groove, gait?: Gait): boolean;
}

/** 0 at rest, rising to 1 and back during the last `length` seconds of every `period`. */
function pulse(seconds: number, period: number, length: number): number {
  const into = (seconds % period) - (period - length);
  return into < 0 ? 0 : Math.sin((into / length) * Math.PI) ** 2;
}

/** `offset`, in seconds, keeps animals from blinking together. */
export function makeAnimal(parts: Parts, offset: number): Animal {
  const { clay, eye, manner, itch, cover = 0.065, stretch = LONGEST } = parts;
  const moves = { ...MOVES, ...parts.moves };
  const { wear, body, face, root, hips, chest, head, feet, club, tears, curses, dumbbells, muscles, long, shoulder, elbow, hand, ...rig } = makeRig(parts);
  const upper = elbow.clone().sub(shoulder);
  const lower = hand.clone().sub(elbow);
  const lowerWay = lower.clone().normalize();
  const arms = rig.arms.map((arm) => ({ ...arm, spot: 'chin' as Spot, press: 0, spread: 0, bend: elbow.clone(), end: new Vector3(), hand: hand.clone().setX(hand.x * arm.side) }));
  const loose = rig.ends.map((end) => ({ ...end, aim: new Vector3(), at: new Vector3(NaN), speed: new Vector3() }));

  /** Arms that get nowhere near the floor, or past the belly. */
  const short = stretch < LONGEST;
  /** How far the middle of the body is off the floor, and so how deep it can go into its knees. */
  const lowest = clay.body.hit(new Vector3(0, -2, 0), new Vector3(0, 1, 0)).y + LEGS;
  const deepest = Math.min(1, (lowest - 0.05) / 0.24);
  /** How far the feet can step, from 0 to 1. Those of a body right over the floor would drag it along. */
  const strided = MathUtils.lerp(0.65, 1, MathUtils.clamp(deepest * 1.6, 0, 1));
  /** How wide the head is where dumbbells go past it, at its foot and in the middle. */
  const widest = (heights: number[]): number => Math.max(...heights.map((y) => clay.head.hit(new Vector3(3, y, 0.05), new Vector3(-1, 0, 0)).x || 0));
  const [jaw, cheeks] = [widest([1, 1.1]), widest([1.3, 1.45, 1.6])];
  /** Where the dumbbells lie, for the one at +x, and how big they are. */
  const beside = clay.body.touch(0, 0.3, Math.PI / 2).x;
  const heavy = short ? 0.62 : 1;
  const home = short ? new Vector3(0.34, 0, clay.body.touch(0, 0.3).z + 0.34) : new Vector3(Math.max(beside, 0.45) + 0.42, 0, 0.12);
  home.y = WEIGHTS_SIZE.high * heavy;
  /** The same if they lie right beside it, and how far it walks to them. */
  const near = home.z;
  let walk = 0;

  /** Where the feet are from side to side. */
  const stance = feet.map(({ position }) => position.x);
  const front = feet.map(({ position }) => position.z);
  const neck = new Vector3(...NECK);
  /** Carries a point on the resting head to where the head is now. */
  const onHead = (point: Vector3): Vector3 => point.clone().sub(neck).applyQuaternion(head.quaternion).add(head.position).add(new Vector3(...HEART));
  /** And back. */
  const offHead = (point: Vector3): Vector3 => point.clone().sub(head.position).sub(new Vector3(...HEART)).applyQuaternion(head.quaternion.clone().invert()).add(neck);
  const belly = clay.body.touch(0, 0.6).z;
  /** Where hands touch the resting head, for the one at +x. They stroke it as they `lift`. */
  const stroke = (): number => MathUtils.clamp(now('lift'), -0.2, 0.08);
  const spots = {
    face: () => clay.head.touch(eye[0] * 0.78, eye[1] + cover + stroke()),
    // Above the eyes. It wipes from side to side as it sways.
    brow: () => clay.head.touch(eye[0] * 0.5 - MathUtils.clamp(now('sway'), -0.2, 0.2), eye[1] + cover + 0.09),
    // Between the eyes, for a single paw to cover most of both.
    palm: () => clay.head.touch(eye[0] * 0.18, eye[1] + cover + stroke()),
    chin: () => clay.head.hit(new Vector3(0.1, 0.55 + stroke(), 1.1), new Vector3(0, 0.62, -0.78)),
    // Beside the eyes, where a hand gets to without a longer arm, and shows from both the front and behind.
    side: () => clay.head.touch(0, Math.min(eye[1], 1.6) + stroke(), itch ?? 1.42),
  };
  type Spot = keyof typeof spots;
  /** How far a hand goes on past its bone, and so how far off the hip that has to be for the two to touch. */
  let fist = 0;
  for (const part of parts.arm.parts) {
    const points = part.getAttribute('position');
    for (let i = 0; i < points.count; i++) fist = Math.max(fist, new Vector3().fromBufferAttribute(points, i).sub(hand).dot(lowerWay) - 0.03);
  }
  // At the side, a little to the front.
  const onHip = clay.body.touch(0, 0.4, 1.4);
  onHip.addScaledVector(clay.body.normal(onHip), fist);
  /** How far out the hands have to be to go round the body, wherever it is widest. */
  const girth = { side: clay.body.touch(0, 0.4, Math.PI / 2).x + 0.2, front: belly + 0.15, back: 0.14 - clay.body.touch(0, 0.4, Math.PI).z };
  /** Which arms cross the body in front in a floss. The other goes behind it. */
  const inFront = { 1: true, [-1]: true };
  /** From 0 to 1 as it starts to floss. */
  let flossing = 0;
  const nearHead = (spot: Spot): Vector3 => {
    const point = spots[spot]();
    return point.addScaledVector(clay.head.normal(point), 0.1);
  };
  /** For the hand at +x. The other's is its mirror image, but for `side`, which keeps the two from colliding. */
  const places: Record<Place, (side: number) => Vector3> = {
    rest: () => hand.clone(),
    hip: () => onHip.clone(),
    low: () => new Vector3(shoulder.x + 0.32, 0.45, 0.25),
    high: () => new Vector3(shoulder.x + 0.82, 1.6, 0.32),
    // Out to the side, clear of the widest head and ears.
    wave: () => new Vector3(shoulder.x + 0.95, 1.42, 0.12),
    out: () => new Vector3(shoulder.x + 0.5, 0.95, 0.3),
    face: () => nearHead('face'),
    brow: () => nearHead('brow'),
    palm: () => nearHead('palm'),
    chin: () => nearHead('chin'),
    side: () => nearHead('side'),
    // Low in front of the belly at the ground, and up beside the shoulder at the end of the swing, one hand above the other.
    grip: (side) => {
      const swing = now('swing');
      return new Vector3((0.62 - 0.2 * Math.max(0, swing)) * Math.sin(swing * 1.5) * side + 0.03, 0.6 + 0.5 * swing ** 2 + 0.05 * side, belly + 0.15 - 0.12 * swing ** 2 - 0.25 * Math.max(0, swing));
    },
    // Crossed at the wrists, one above the other.
    reins: (side) => new Vector3(-0.2, shoulder.y - 0.1 + 0.09 * side, belly + 0.5 + 0.05 * side),
    // Round and round over the head, once in every beat, on which it is highest.
    lasso: () => new Vector3(shoulder.x + 0.64 - 0.28 * Math.cos(ridden * Math.PI * 2), 2.08 + 0.1 * Math.cos(ridden * Math.PI * 2), 0.15 + 0.34 * Math.sin(ridden * Math.PI * 2)),
    ahead: () => new Vector3(shoulder.x + 0.05, shoulder.y + 0.1, belly + 0.4),
    // On the thighs, which stay where they are while the chest bends over them.
    knees: () => new Vector3(Math.abs(stance[0]!) * 1.5, 0.54, 0.16).sub(chest.position).applyQuaternion(chest.quaternion.clone().invert()),
    // To the other shoulder, one arm above the other.
    across: (side) => new Vector3(-0.16, shoulder.y + 0.05 * side, belly + 0.12),
    // Both hands swing to one side together, while the hips go to the other: out from its own side, almost straight, or across the body.
    // The one behind stops at its own hip, as no shoulder gets it any further, and the hips slide in front of it instead.
    floss: (side) => {
      const own = MathUtils.clamp((-now('hips') / FLOSS_HIPS) * side, -1, 1);
      const front = inFront[side as 1 | -1];
      const across = 1 - smoothstep(own, -1, 0.6);
      const round = across * (front ? 1.5 : 1.1);
      const length = upper.length() + lower.length();
      const wide = Math.max(girth.side - 0.05, shoulder.x + length * 0.76);
      const low = shoulder.y - length * 0.7;
      return new Vector3(Math.cos(round) * wide, low - (front ? 0.02 : 0.1) * across, Math.sin(round) * (front ? girth.front : -girth.back));
    },
    // In front of the feet, once it has bent down.
    snow: () => new Vector3(0.17, 0.08, belly + 0.32),
    pack: () => new Vector3(0.13, 0.72, belly + 0.24),
    cocked: () => new Vector3(shoulder.x + 0.42, 1.5, -0.3),
    // Under the edge of the table, palms up.
    edge: () => new Vector3(shoulder.x + 0.1, 0.5, belly + 0.45),
    thrown: () => new Vector3(0.12, 1.25, belly + 0.62),
    iron: (side) => lifted(side).at,
  };
  /**
   * Where the hand at a side, 1 or -1, holds its dumbbell in a lift, as if it were the one at +x, and how it is turned.
   * At a `turn` of 0 the handle is across with the thumb inwards, after a quarter turn the thumb is in front, and after half of one outwards.
   * `raised` is how far the forearm has come up, and `bend` where its elbow then is, as far as it is `hinged`. Else `pole` is the way that the elbow points.
   */
  function lifted(side: number): { at: Vector3; turn: number; raised: number; bend?: Vector3; hinged: number; pole?: Vector3 } {
    const amount = (channel: Channel): number => MathUtils.clamp(now(channel), 0, 1);
    const at = short ? new Vector3(shoulder.x + 0.13, 0.6, belly + 0.1) : new Vector3(beside + 0.2, shoulder.y - (upper.length() + lower.length()) * 0.9, 0.06);
    let turn = short ? 0 : Math.PI / 2;
    let raised = 0;
    let bend: Vector3 | undefined;
    /** How much the elbow is where a curl has it, before it goes on to something else. */
    let hinged = 1;
    const go = (share: number, to: Vector3, turned: number): void => {
      at.lerp(to, share);
      turn = MathUtils.lerp(turn, turned, share);
      raised *= 1 - share;
      hinged *= 1 - share;
    };
    // Up in an arc round an elbow that stays where it is.
    const curl = MathUtils.clamp(now('curl') * side, 0, 1.05);
    if (curl > 0) {
      if (short) go(curl, new Vector3(at.x, 0.92, belly + 0.1), 0);
      else {
        // As an elbow is a hinge, the forearm only goes forward and up, and the upper arm hangs still beside the body.
        bend = at.clone().sub(shoulder).multiplyScalar(upper.length() / (upper.length() + lower.length())).add(shoulder);
        raised = 2.35 * curl;
        const hangs = at.clone().sub(bend);
        const long = Math.hypot(hangs.y, hangs.z);
        at.set(at.x, bend.y - Math.cos(raised) * long, bend.z + Math.sin(raised) * long);
        // The thumb turns outwards on the way, so that the palm faces the shoulder at the top.
        turn = MathUtils.lerp(turn, Math.PI, smoothstep(curl, 0.05, 0.6));
      }
    }
    // Beside the shoulders on upright forearms, with the elbows out, and from there straight up past the head. The palms
    // face forward all the way, so the handles are across, but for the little that the inner ends are in front.
    const rack = short ? new Vector3(shoulder.x + 0.24, 0.92, 0.42) : new Vector3(Math.max(shoulder.x + upper.length() + 0.06, jaw + 0.36), shoulder.y - 0.12 + lower.length() * 1.05, 0.16);
    const top = short ? new Vector3(shoulder.x + 0.42, 1.2, 0.4) : new Vector3(Math.max(shoulder.x + 0.58, cheeks + 0.4), shoulder.y + 0.85, 0.02);
    go(amount('rack'), rack, short ? 0 : 0.15);
    go(amount('press') * amount('rack'), top, short ? 0 : 0.15);
    // In a press the elbows are under the dumbbells, and never above the hands.
    const pole = new Vector3(0.9, -1, 0.15).normalize().multiplyScalar(amount('rack'));
    if (short) return { at, turn, raised, hinged, pole };
    // The arms hang straight down, however far the chest leans.
    const hanging = (x: number, y: number, out: number): Vector3 => {
      const low = clay.body.touch(0, 0.3, x).clone();
      low.addScaledVector(clay.body.normal(low).setY(0).normalize(), out);
      return offChest(low.setY(y));
    };
    const bent = MathUtils.clamp(now('lean') / 0.95, 0, 1);
    go(amount('front'), hanging(0.78, MathUtils.lerp(0.62, 0.3, bent), 0.2 - 0.05 * bent), 0.75);
    go(amount('middle'), hanging(0.5, MathUtils.lerp(0.42, 0.34, amount('sink') / 0.14), 0.13), 1.35);
    const picked = home.clone().setX(home.x * side).applyMatrix4(root.matrix.clone().invert()).setY(0).setComponent(1, (home.y + 0.02 + sunk()) / root.scale.y);
    picked.x *= side;
    go(amount('pick'), offChest(picked), Math.PI / 2);
    return { at, turn, raised, bend, hinged, pole };
  }
  /** Carries a point from the body's own space, but for its turns and steps, to the resting chest. */
  function offChest(point: Vector3): Vector3 {
    chest.updateMatrix();
    // As for the arm at +x, so without the turns that differ from side to side.
    return point.applyMatrix4(chest.matrix.clone().invert()).add(new Vector3(...HEART));
  }
  /** How much an arm is flexed, from 0 to 1, and where its elbow and hand are then: the upper arm out to the side, and the forearm upright. */
  function flexed(side: number): { share: number; bend: Vector3; at: Vector3 } {
    const share = MathUtils.clamp(now('flex') * (1 - Math.max(0, -now('lone') * side)), 0, 1);
    const bend = new Vector3(shoulder.x + upper.length() * 1.12, shoulder.y + upper.length() * 0.2, shoulder.z + 0.04);
    return { share, bend, at: bend.clone().add(new Vector3(0.07, lower.length() * 1.08, 0.08)) };
  }
  /** How far it is down in its knees. */
  const sunk = (): number => Math.max(0, now('sink')) * deepest;
  /** Each dumbbell: where it is now and how it is turned, where it was let go or picked up, and for how long it has been held or not. */
  const irons = arms.map(({ side }, i) => {
    const lies = home.clone().setX(home.x * side);
    return { side, bone: dumbbells[i]!, lies, at: lies.clone(), turn: Math.PI / 2, raised: 0, from: lies.clone(), fromTurn: Math.PI / 2, since: 9, held: false };
  });
  let equipped = false;
  let walking = false;
  let ironSize = 0;
  /** Seconds since it last held them. */
  let idle = 9;
  /** Has the hands carry the dumbbells, or lets them drop back to their place. */
  function carry(delta: number, held: boolean, lifting: boolean): void {
    idle = lifting ? 0 : idle + delta;
    // They aren't dragged along the floor while it goes to another place.
    const shown = (equipped && !walking) || idle < 0.5;
    ironSize = MathUtils.clamp(ironSize + (shown ? 8 : -5) * delta, 0, 1);
    irons.forEach((iron, i) => {
      if (iron.held !== held) Object.assign(iron, { held, since: 0, from: iron.at.clone(), fromTurn: iron.turn });
      iron.since += delta;
      if (held) {
        const { turn, raised } = lifted(iron.side);
        const taken = smoothstep(iron.since, 0, still ? 1.2 : 0.1);
        const arm = arms[i]!;
        const palm = middleOfPaw.clone().setX(middleOfPaw.x * arm.side).applyQuaternion(arm.lying()).add(arm.end);
        iron.at.lerpVectors(iron.from, onChest(palm), taken);
        iron.turn = MathUtils.lerp(iron.fromTurn, turn, taken);
        iron.raised = raised;
      } else if (iron.since < 1) {
        // Falls as anything does, to where it belongs.
        const high = Math.max(0, iron.from.y - iron.lies.y);
        const share = Math.min(1, iron.since / Math.max(0.1, Math.sqrt(high / 4)));
        iron.at.lerpVectors(iron.from, iron.lies, smoothstep(share, 0, 1)).setY(iron.lies.y + high * (1 - share ** 2));
        iron.turn = MathUtils.lerp(iron.fromTurn, Math.PI / 2, share);
        iron.raised *= 1 - share;
      }
      iron.bone.position.copy(iron.at);
      // Square to the forearm, however that is raised.
      iron.bone.rotation.set(-iron.raised, held ? root.rotation.y * smoothstep(iron.since, 0, 0.1) : 0, 0, 'YXZ');
      iron.bone.quaternion.multiply(new Quaternion().setFromAxisAngle(UP, iron.turn * iron.side));
      iron.bone.scale.setScalar(ironSize * heavy);
    });
  }
  const placeHand = (place: Place, side: number): Vector3 => {
    const point = places[place](side);
    point.x *= side;
    return place in spots ? onHead(point) : point;
  };
  /** Points all over the hand at +x, from its bone. */
  const paw: Vector3[] = [];
  for (const part of parts.arm.parts) {
    const points = part.getAttribute('position');
    for (let i = 0; i < points.count; i++) {
      const point = new Vector3().fromBufferAttribute(points, i).sub(hand);
      if (point.length() < 0.17) paw.push(point);
    }
  }
  /** The same as it is being placed. Kept, as it is worked out in every frame. */
  const placed = paw.map((each) => each.clone());
  const middleOfPaw = paw.reduce((sum, each) => sum.add(each), new Vector3()).divideScalar(paw.length);
  /** Paws over eyes are a little larger, to cover them, and more so where one covers both. */
  const larger = ({ spread }: (typeof arms)[number]): number => 1 + 0.15 * MathUtils.clamp(-now('elbows'), 0, 1) + 0.22 * spread;
  /** Where an arm's bone has to be for the middle of its paw, as it lies now, to rest on a spot. */
  const against = (spot: Spot, arm: (typeof arms)[number]): Vector3 => {
    const { side, lying } = arm;
    const point = spots[spot]();
    point.x *= side;
    const normal = clay.head.normal(point);
    const turn = head.quaternion.clone().invert().multiply(lying());
    const size = larger(arm);
    const lay = (each: Vector3): Vector3 => each.setX(each.x * side).applyQuaternion(turn).multiplyScalar(size);
    point.sub(lay(middleOfPaw.clone()).projectOnPlane(normal));
    placed.forEach((each, i) => lay(each.copy(paw[i]!)).add(point));
    for (let i = 0; i < 3; i++) {
      let nearest = Infinity;
      for (const each of placed) nearest = Math.min(nearest, clay.head.distance(each));
      point.addScaledVector(normal, -SUNK - nearest);
      for (const each of placed) each.addScaledVector(normal, -SUNK - nearest);
    }
    return onHead(point);
  };

  // The springs: the channels, then each hand's place on the resting chest.
  const at = new Float64Array(CHANNELS.length + 6);
  const speed = new Float64Array(at.length);
  const goal = new Float64Array(at.length);
  const handSlot = (i: number): number => CHANNELS.length + i * 3;
  const now = (channel: Channel): number => at[SLOTS[channel]]!;
  arms.forEach(({ side }, i) => placeHand('rest', side).toArray(at, handSlot(i)));

  const tempo = (1 + manner.pace) / 2;
  const damping = 1.25 / Math.sqrt(manner.bounce);
  /** For someone who prefers reduced motion. Then the scene's clock stands still, but not the springs. */
  let still = false;
  let action: Action | undefined;
  /** What it is trying to look like now. */
  let current: Pose | undefined;
  let sobbing = false;
  let elapsed = 0;
  /** Where its snowball goes, in radians from straight ahead. */
  let aim = 0;
  let hops = 0;
  let strides = 0;
  let wagged = 0;
  /** The belly's wobble, which lags behind the squash, and its speed. */
  let wobbled = 0;
  let wobbling = 0;
  /** The size of the club, which pops in and out. */
  let clubSize = 0;
  let clock = 0;
  /** How far it has turned round, in whole turns, and how fast. */
  let turned = 0;
  let turning = 0;
  /** How far it has got into the music, from 0 to 1. */
  let grooving = 0;
  /** How many beats it has galloped. */
  let ridden = 0;
  /** Everyone sways the other way from the last, and has their own idea of how much of what. */
  const side = Math.round(offset / 7.3) % 2 ? -1 : 1;
  const [swaying, twisting] = [0.75 + 0.25 * Math.sin(offset * 1.3), 0.75 + 0.25 * Math.cos(offset * 2.1)];
  /** For how long nothing has moved but breath, blinks and the loose parts. */
  let rested = 0;

  function step(delta: number): void {
    let pose: Pose = {};
    let since = 0;
    if (action && elapsed < action.end) {
      const entry = still ? action.poses[action.still]! : action.poses.findLast(([time]) => time <= elapsed)!;
      since = elapsed - entry[0];
      pose = entry[1];
    }
    current = pose;
    const gentle = still ? 0.5 : 1;
    const wave = (rate: number): number => Math.sin(since * rate * Math.PI * 2 * (still ? 0.25 : 1));
    CHANNELS.forEach((channel, i) => (goal[i] = pose[channel] ?? 0));
    if (still) goal[SLOTS.jump] = goal[SLOTS.pep] = 0;
    for (const [channel, reach, rate] of pose.shake ?? []) {
      if (channel === 'hips') {
        // Quick from side to side, with a short stop at each.
        const sway = Math.sin((Math.PI / 2) * wave(rate));
        goal[SLOTS.hips]! += reach * sway * gentle;
        if (still) continue;
        // One arm goes in front and one behind, and every third swing they trade places, both in front.
        // So each arm goes behind once in every three times that it crosses, which it settles while out at its own side.
        const swings = since * rate * 2 - 0.5;
        const own = -now('hips') / reach;
        if (flossing < 0.1) inFront[1] = inFront[-1] = true;
        if (own > 0.6) inFront[1] = (2 * Math.ceil(swings / 2)) % 3 !== 1;
        if (own < -0.6) inFront[-1] = (2 * Math.ceil((swings - 1) / 2) + 1) % 3 !== 1;
        // The shoulder of an arm that crosses in front comes forward, and of one behind goes back. The head doesn't turn with them.
        const turn = SHOULDERS * (own > 0 === inFront[own > 0 ? -1 : 1] ? 1 : -1);
        goal[SLOTS.twist]! += turn;
        goal[SLOTS.turn]! -= turn;
        continue;
      } else if (still) continue;
      if (channel === 'rump') {
        // Up at once, held for a moment, and down more loosely.
        const beat = (since * rate) % 1;
        goal[SLOTS.rump]! += reach * (smoothstep(beat, 0, 0.12) - 1.3 * smoothstep(beat, 0.4, 0.85) + 0.3 * smoothstep(beat, 0.85, 1));
        continue;
      }
      if (channel === 'ride') {
        ridden = (elapsed - action!.poses[1]![0]) * rate;
        const beat = Math.floor(ridden + LEAD);
        const into = ridden + LEAD - beat;
        const up = Math.sin(Math.PI * into);
        const kept = beat % 4 === (into > 0.5 ? 2 : 3) ? 0.7 : 0;
        goal[SLOTS.ride]! += reach * STEPS[(beat + 1) % 8]! * Math.max(up, kept);
        goal[SLOTS.bob]! += reach * up;
        // The hands go up and down with it, and it sits down on every beat.
        goal[SLOTS.lift]! += reach * (0.32 * up - 0.18);
        goal[SLOTS.squash]! += reach * (0.1 - 0.15 * up);
        continue;
      }
      goal[SLOTS[channel]]! += reach * wave(rate) * gentle;
    }
    flossing += (+(pose.hands === 'floss' && !still) - flossing) * (1 - Math.exp(-delta * 14));
    arms.forEach((arm, i) => {
      const { side } = arm;
      let place = typeof pose.hands === 'object' ? pose.hands[i]! : (pose.hands ?? 'rest');
      // Arms swung round the body are never gentle, so the hips dance alone.
      if (still && place === 'floss') place = 'low';
      const target = placeHand(place, side);
      const pressed = place in spots;
      if (pressed) arm.spot = place as Spot;
      const closer = 1 - Math.exp(-delta * (still ? 4 : 14));
      arm.press += (+pressed - arm.press) * closer;
      arm.spread += (+(place === 'palm') - arm.spread) * closer;
      if (!pressed && place !== 'rest' && place !== 'iron') target.add(new Vector3(now('sway'), now('lift'), 0));
      target.toArray(goal, handSlot(i));
    });
    const pace = still ? 4.4 : (pose.speed ?? 13) * manner.pace;
    const drag = still ? 2 : damping;
    for (let i = 0; i < at.length; i++) {
      speed[i]! += ((goal[i]! - at[i]!) * pace - speed[i]! * drag) * pace * delta;
      at[i]! += speed[i]! * delta;
    }
    // Turns evenly, and slows down just in time. Once an action is over, the nearest way back is the right one.
    const left = (still || !action || elapsed >= action.end ? Math.round(turned) : (pose.rounds ?? 0)) - turned;
    const fastest = Math.sign(left) * Math.min((pose.rounds ?? 0) > 1 ? SPIN : TURN, Math.sqrt(1.6 * TURNING_UP * Math.abs(left)));
    turning += MathUtils.clamp(fastest - turning, -TURNING_UP * delta, TURNING_UP * delta);
    turned += turning * delta;
    elapsed += delta * (action?.onBeat ? 1 : tempo);
    rested = goal.some((each, i) => Math.abs(each - at[i]!) + Math.abs(speed[i]!) > 0.001) ? 0 : rested + delta;
    // Hops start from the ground, and one that is interrupted still lands.
    hops = now('jump') > 0.03 ? hops + delta * 2.6 * tempo : 0;
    strides += delta * 12 * tempo;
    wagged += delta * (6 + 14 * lively());
    wobbling += ((squash().total - wobbled) * 300 - wobbling * 6) * delta;
    wobbled += wobbling * delta;

    const golfing = action === moves.golf && elapsed < action.end;
    // A swing that cuts off another first gets back to its start, or its club would sweep through whatever is near.
    const ready = (still || elapsed > 0.9 || Math.abs(now('swing')) < 0.3) && Math.abs(turned) < 0.03;
    const shown = golfing && pose.grip === 1 && now('grip') > 0.9 && ready;
    clubSize += MathUtils.clamp(+shown - clubSize, -delta / 0.05, delta / 0.05);
  }

  /** How lively it is, from 0 to 1. */
  const lively = (): number => MathUtils.clamp(now('pep') + now('joy') + now('jump'), 0, 1);

  /** How high it is in a hop, from 0 to 1, and how squashed. */
  function squash(): { height: number; total: number } {
    const jump = Math.max(0, now('jump'));
    const height = jump * 4 * (hops % 1) * (1 - (hops % 1));
    const landing = jump * 0.2 * manner.weight * (1 - 4 * (hops % 1) * (1 - (hops % 1))) ** 3;
    return { height, total: now('squash') + landing - 0.03 * height };
  }

  /** Moves a hand out of the body and head, but not from where it rests. */
  function clear(point: Vector3, side: number): Vector3 {
    const gap = MathUtils.lerp(0.11, fist, MathUtils.clamp(now('akimbo'), 0, 1)) * smoothstep(point.distanceTo(placeHand('rest', side)), 0.02, 0.25);
    if (!gap) return point;
    point.addScaledVector(clay.body.normal(point), Math.max(0, gap - clay.body.distance(point)));
    const resting = offHead(point);
    const inside = gap - clay.head.distance(resting);
    return inside > 0 ? onHead(resting.addScaledVector(clay.head.normal(resting), inside)) : point;
  }

  /** Bends an arm so its hand is at `target`, or as near as it can stretch. */
  function reach(arm: (typeof arms)[number], target: Vector3, delta: number): void {
    // Worked out for the arm at +x.
    const shrug = now('shrug');
    const from = shoulder.clone().add(new Vector3(0.03, 0.13, 0.27).multiplyScalar(shrug));
    if (short) {
      const away = Math.max(MathUtils.clamp(shrug * 4, 0, 1), smoothstep(target.distanceTo(placeHand('rest', arm.side)), 0.02, 0.25));
      from.addScaledVector(clay.body.normal(from), -away * Math.max(0, clay.body.distance(from) + ROOTED));
    }
    const line = target.clone().setX(target.x * arm.side).sub(from);
    const [a, b] = [upper.length(), lower.length()];
    const { press } = arm;
    const most = MathUtils.lerp(stretch, Math.min(stretch, NATURAL), Math.min(1, press * 4));
    const wanted = line.length() / (a + b) / 0.98;
    // Elbows go out to the side, or in, only as far as the hand has left its rest.
    const elbows = MathUtils.clamp(now('elbows'), -1, 1);
    const out = Math.abs(elbows) * smoothstep(target.distanceTo(placeHand('rest', arm.side)), 0.05, 0.3);
    const longer = MathUtils.clamp(wanted, elbows < 0 ? MathUtils.lerp(1, most, out) : 1, most);
    const length = MathUtils.clamp(line.length() / longer, Math.abs(a - b) + 0.01, (a + b) * 0.995);
    line.normalize();
    const forward = (a * a - b * b + length * length) / (2 * length);
    /** The part of a direction that is square to the line from shoulder to hand. */
    const square = (way: Vector3): Vector3 => way.addScaledVector(line, -way.dot(line)).normalize();
    // In front of a bowed head, they go round its cheeks.
    const cheek = offHead(line.clone().multiplyScalar(forward).add(from));
    const way = square(elbows > 0 ? new Vector3(0.8, -0.6, 0.1) : clay.head.normal(cheek).applyQuaternion(head.quaternion));
    // A flossing elbow points out, and back unless the hand is behind already, as that is the only way that one folds.
    const back = 0.6 * smoothstep(line.z, -1.1, 0);
    const bend = square(square(square(upper.clone()).lerp(way, out)).lerp(square(new Vector3(0.6, -0.3, -back)), flossing));
    const lift = now('iron') > 0.01 ? lifted(arm.side) : undefined;
    if (lift?.pole?.lengthSq()) bend.lerp(square(lift.pole.clone()), Math.min(1, lift.pole.length())).normalize();
    const middle = line.clone().multiplyScalar(forward).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - forward * forward)));
    middle.multiplyScalar(longer).add(from);
    const end = line.multiplyScalar(length * longer).add(from);
    // For a hand on a hip it is far enough out to leave a gap beside the body, or as far as a short arm goes.
    const akimbo = MathUtils.clamp(now('akimbo'), 0, 1);
    const wide = new Vector3(target.x * arm.side + 0.46, 0.7, -0.08).sub(from).clampLength(0, a * most).add(from);
    middle.lerp(wide, akimbo);
    const flex = flexed(arm.side);
    middle.lerp(flex.bend, flex.share);
    if (lift?.bend) middle.lerp(lift.bend, lift.hinged * MathUtils.clamp(now('iron'), 0, 1));
    // An arm swinging past the belly bends round it.
    const buried = MathUtils.lerp(0.13, 0.08, flossing) - clay.body.distance(middle);
    if (buried > 0) middle.addScaledVector(clay.body.normal(middle), buried * Math.min(1, flossing + press * 20));
    // An arm far too short flails beside whatever it can't get to.
    const lacking = Math.max(out, akimbo) * smoothstep(wanted / most, 1, 1.2);
    end.x += (0.2 + 0.15 * press) * lacking;
    end.y += 0.1 * lacking * Math.sin(clock * 24 + arm.side);
    // The elbow lags a little, which hides the moment an arm passes straight and bends the other way.
    arm.bend.lerp(middle, MathUtils.lerp(1 - Math.exp(-delta * 18), 1, flossing));
    arm.bend.sub(from).clampLength(0, a * most).add(from);
    end.sub(arm.bend).clampLength(0, b * most).add(arm.bend);
    arm.lay(arm.bend, end, from, larger(arm));
    arm.end.copy(end).setX(end.x * arm.side);
  }

  /** Swings the loose parts. Each has a weight at its tip on a spring, which is left behind when its rest place moves. */
  function follow(delta: number, steps: number, flick: number, moving: number): void {
    for (const each of [root, hips, chest, head]) each.updateMatrix();
    const upper = root.matrix.clone().multiply(chest.matrix);
    const parents = { hips: root.matrix.clone().multiply(hips.matrix), chest: upper, head: upper.clone().multiply(head.matrix) };
    for (const { on, bone, pivotAt, line, twitch, wag, aim, at, speed } of loose) {
      const parent = parents[on];
      const turn = twitch * flick + wag * (0.35 + 0.65 * lively()) * Math.sin(wagged) * moving;
      const rest = line.clone().applyAxisAngle(on === 'hips' ? UP : FRONT, turn).add(pivotAt).applyMatrix4(parent);
      if (Number.isNaN(at.x)) at.copy(aim.copy(rest));
      const goal = aim.clone();
      for (let i = 1; i <= steps; i++) {
        goal.lerpVectors(aim, rest, i / steps);
        // As a pendulum, the longer the slower.
        speed.addScaledVector(goal.sub(at), (60 / line.length()) * (delta / steps)).multiplyScalar(Math.exp((-4.5 * delta) / steps));
        at.addScaledVector(speed, delta / steps);
      }
      aim.copy(rest);
      // Never far enough round to flip over.
      at.sub(rest).clampLength(0, line.length() * 0.6).add(rest);
      // A tail doesn't go down with the hips, or it would end up in the floor.
      if (on === 'hips') at.y = Math.max(at.y, rest.y - 0.01 + 1.8 * sunk());
      const now = at.clone().applyMatrix4(parent.clone().invert()).sub(pivotAt);
      const swing = new Quaternion().setFromUnitVectors(line.clone().normalize(), now.normalize());
      const angle = 2 * Math.acos(Math.min(1, swing.w));
      bone.quaternion.identity().slerp(swing, angle > 0.001 ? (0.6 * Math.tanh(angle / 0.6)) / angle : 1);
    }
  }

  function play(id: Act, long?: boolean): void {
    const { under } = moves[id];
    // Whoever is down already and ducks again just stays there.
    const start = under && action === moves[id] && elapsed > under[0] && elapsed < under[1] ? under[0] : 0;
    begin(long ? longer(moves[id]) : moves[id], id === 'sob', start);
  }

  function begin(next: Action, sobs = false, start = 0): void {
    action = next;
    sobbing = sobs;
    elapsed = start;
    // A turn that is cut off goes on to face the table, or back to it.
    turned -= Math.round(turned + turning * 0.1);
    rested = 0;
  }

  /** Carries a point on the resting chest to the body's space. */
  const onChest = (point: Vector3): Vector3 => {
    for (const each of [chest, root]) each.updateMatrix();
    return point.sub(new Vector3(...HEART)).applyMatrix4(chest.matrix).applyMatrix4(root.matrix);
  };

  let worn: Hat | undefined;
  return {
    body,
    wear(hat) {
      if (hat === worn) return false;
      worn = hat;
      wear(hat);
      return true;
    },
    play,
    throwAt(angle) {
      play('throw');
      aim = angle;
    },
    snowball() {
      if (action !== moves.throw || elapsed >= action.end) return undefined;
      const [other, thrower] = [arms[0]!.end, arms[1]!.end].map((end) => onChest(end.clone())) as [Vector3, Vector3];
      // From between both paws into the one that throws it.
      const own = smoothstep(elapsed, 1.5, 1.7);
      const at = other.add(thrower).divideScalar(2).lerp(thrower, own);
      at.y += 0.13 * own;
      return { size: MathUtils.clamp(now('ball'), 0, 1.1), at, thrown: elapsed >= action.release! };
    },
    hit: (turn) => begin(struck(turn)),
    onHead(onto, turn) {
      const point = clay.head.touch(0, eye[1] - 0.12, turn);
      const way = clay.head.normal(point);
      for (const each of [head, chest, root]) each.updateMatrix();
      const matrix = root.matrix.clone().multiply(chest.matrix).multiply(head.matrix);
      onto.position.copy(point.sub(neck)).applyMatrix4(matrix);
      onto.quaternion.setFromRotationMatrix(matrix).multiply(new Quaternion().setFromUnitVectors(FRONT, way));
    },
    under(soon) {
      if (!action?.under || elapsed >= action.end) return undefined;
      const [from, to] = action.under;
      const then = elapsed + soon * tempo;
      return then >= from && then <= to;
    },
    equip(always, behind = 0) {
      equipped = always;
      if (near - home.z === behind) return;
      home.z = near - behind;
      walk = Math.max(0, behind);
      for (const { lies, at } of irons) at.z = lies.z = home.z;
    },
    crying: () => sobbing && !!action && elapsed < action.end,
    rest: () => (action = undefined),
    update(frame, groove, gait) {
      const { seconds, delta } = frame;
      still = frame.still;
      clock = seconds;
      // Small steps keep the springs steady.
      const steps = Math.ceil(delta * 90);
      for (let i = 0; i < steps; i++) step(delta / steps);

      const t = seconds + offset;
      const moving = still ? 0 : 1;
      const breath = Math.sin(t * 1.7) * moving;
      const tilt = (pulse(t, 13, 3.2) - pulse(t + 6, 17, 3.6)) * moving;
      const flick = (pulse(t, 6.1, 0.4) + pulse(t + 0.45, 6.1, 0.4)) * moving;

      /** How much it walks, and where the foot on each side is in its step: lifted while the cosine is positive. */
      const trot = gait?.much ?? 0;
      const pace = (side: number): number => ((gait?.way ?? 0) / STRIDE) * Math.PI * 2 + (side * stance[0]! > 0 ? 0 : Math.PI);
      walking = trot > 0;
      if (trot) rested = 0;

      const busy = trot > 0 || (!!action && elapsed < action.end);
      grooving += (+(!!groove && !busy && !still) - grooving) * (1 - Math.exp(-delta * (busy ? 9 : 3)));
      if (grooving < 0.001) grooving = 0;
      const { beats, cheer } = groove ?? { beats: 0, cheer: 0 };
      const much = grooving * (1 + 0.45 * cheer);
      /** Into the knees on every beat, and from one hip to the other in two, held a little at each. */
      const drop = much * (0.5 + 0.5 * Math.cos(beats * Math.PI * 2)) ** 1.4;
      const sway = much * side * Math.sin(1.25 * Math.sin((beats + 0.5) * Math.PI));
      // The shoulders roll round at half that pace, and wind up a little more in every other bar.
      const roll4 = much * side * Math.sin((beats * Math.PI) / 2) * (Math.floor(beats / 8) % 2 ? 1.5 : 0.8);

      const { height, total: pressed } = squash();
      const total = pressed + 0.1 * drop;
      const pep = now('pep');
      const ride = now('ride');
      /** How far each foot has stepped out. */
      const wide = [smoothstep(now('splay'), 0.04, 0.46), smoothstep(now('splay'), 0.54, 0.96)];
      /** How high each foot is on its step to the side, from 0 to 1. */
      const lifts = wide.map((share) => Math.sin(Math.PI * share));
      // Over the foot that is on the ground.
      const roll = 0.07 * (lifts[0]! - lifts[1]!) + (manner.waddle ?? 0) * pep * Math.sin(strides) + 0.07 * trot * Math.cos(pace(1)) + 0.13 * ride;
      root.position.y = height * 0.25 * manner.hop + Math.abs(roll) * 0.25 + 0.04 * trot * Math.abs(Math.cos(pace(1))) + 0.09 * now('bob') + 0.02 * Math.abs(ride);
      const deep = sunk();
      const stride = MathUtils.clamp(now('stride'), -1.1, 1.1) * strided;
      const far = Math.abs(stride);
      root.position.y -= deep;
      // In a lunge one foot stays where it is, and its weight is between that and the other.
      const fetched = MathUtils.clamp(now('iron'), 0, 1);
      root.position.z = -now('back') - 0.34 * far - walk * fetched;
      // Turned round in a dance, or to the side that its target is on.
      root.rotation.set(0, turned * Math.PI * 2 + now('aim') * aim + now('aside') * (Math.sign(aim) || 1), roll);
      root.scale.set(1 + total * 0.5, 1 - total, 1 + total * 0.5);
      feet.forEach((foot, i) => {
        // Tucked up in a hop, or lifted in turn.
        const step = (manner.step ?? 0) * pep * Math.max(0, Math.sin(strides) * (i ? 1 : -1));
        // To the music, the foot without the weight on it taps.
        const toes = (i ? Math.max(0, now('tap')) : 0) + Math.max(0, i ? -sway : sway) * (1 - drop) * 0.5;
        const walked = pace(stance[i]!);
        const lift = 0.13 * trot * Math.max(0, Math.cos(walked));
        const knee = Math.max(0, i ? -ride : ride);
        foot.position.y = 0.1 + height * 0.12 + step + lift + toes * 0.12 + 0.2 * knee + 0.13 * lifts[i]!;
        foot.position.z = front[i]! + 0.17 * trot * Math.sin(walked) + 0.16 * knee;
        foot.rotation.x = height * 0.5 + step * 3 + lift * 2 - toes + 0.5 * knee;
        const dip = now('dip');
        const splay = wide[i]! * strided;
        foot.position.x = stance[i]! * (1 + 0.4 * dip + 0.7 * splay);
        foot.rotation.y = Math.sign(stance[i]!) * (0.45 * dip + 0.6 * splay);
        // The foot that goes back is lifted on the way, and stands on its toes.
        const behind = Math.max(0, i ? stride : -stride);
        foot.position.z += 0.34 * far - behind;
        const raised = 0.7 * behind;
        // Three small steps to its dumbbells.
        foot.position.y += Math.min(0.1, walk * 0.3) * Math.max(0, Math.sin(fetched * Math.PI * 3) * (i ? 1 : -1)) + deep / root.scale.y + long * Math.sin(raised) + 0.35 * behind * Math.max(0, 1 - behind);
        foot.rotation.x += raised;
      });
      chest.rotation.set(now('lean') + 0.06 * drop, now('twist') - now('turn') * 0.2 + 0.3 * twisting * roll4, 0);
      // Arms too short to dance leave it all to the hips.
      const swing = now('hips') * (stretch < LONGEST ? 1.7 : 1) + 0.15 * swaying * sway;
      const [rump, dip] = [now('rump'), now('dip')];
      hips.position.set(swing, WAIST[1] - GROUND[1] + Math.abs(swing) * 0.23 + 0.03 * dip + 0.09 * rump, -0.14 * dip - 0.06 * rump);
      hips.rotation.set(now('lean') * 0.4 + 0.5 * rump, chest.rotation.y * 0.4, swing * 1.5);
      // The shoulders and head go the other way from the hips.
      chest.position.set(-swing * 0.3, HEART[1] - GROUND[1] + 0.03 * dip, -0.05 * dip);
      chest.rotation.z = -swing * 0.9;
      const folded = FOLDED * now('crouch');
      for (const each of [hips, chest]) each.position.y -= folded;
      const jiggle = 1 + (wobbled - total) * (manner.jiggle ?? 0) * 0.5;
      hips.scale.set(jiggle, 1, jiggle);
      chest.scale.set(1 + breath * 0.008, 1 + breath * 0.012, 1 + breath * 0.014);
      const shrug = now('shrug');
      head.position.set(-swing * 0.5, NECK[1] - HEART[1] - 0.14 * shrug, 0.04 * shrug);
      head.rotation.set(
        now('nod') + Math.sin(t * 0.6) * 0.015 * moving + 0.17 * drop - 0.05 * much,
        now('turn') - 0.2 * twisting * roll4 + Math.sin(t * 0.43) * 0.05 * moving,
        now('tilt') + tilt * 0.13 - now('turn') * 0.12 + swing * 0.6 - roll * 0.6,
      );
      follow(delta, steps, flick, moving);
      const joy = MathUtils.clamp(now('joy'), 0, 1);
      const shut = Math.max(pulse(t, 4.7, 0.24) * moving, MathUtils.clamp(now('shut'), 0, 1));
      const wail = MathUtils.clamp(now('wail'), 0, 1);
      const wobble = 1 + (0.12 + 0.3 * Math.sin(t * 19)) * moving;
      const flat = MathUtils.clamp(now('flat'), 0, 1);
      const laugh = MathUtils.clamp(now('laugh'), 0, 1);
      face.morphTargetInfluences = [shut * (1 - joy), joy, flat * (1 - wail), wail * wobble, laugh * (1 - wail), MathUtils.clamp(now('cross'), 0, 1), MathUtils.clamp(now('worry'), 0, 1)];

      // The rest is for the arms and what they hold.
      const acting = rested <= 1 || busy;
      if (!acting && !grooving) {
        carry(delta, false, false);
        return false;
      }
      arms.forEach((each, i) => {
        // A top speed smooths the moment a hand slips from one side of the body to another.
        // On the club, both hands go exactly where the swing does, and in a floss where the hips do.
        const target = new Vector3().fromArray(at, handSlot(i)).lerp(placeHand('grip', each.side), MathUtils.clamp(now('grip'), 0, 1)).lerp(placeHand('floss', each.side), flossing);
        if (now('iron') > 0.01) target.lerp(placeHand('iron', each.side), MathUtils.clamp(now('iron'), 0, 1));
        const flex = flexed(each.side);
        if (flex.share) target.lerp(flex.at.setX(flex.at.x * each.side), flex.share);
        if (grooving) {
          // Loose fists before the chest, that pump in turn. For a celebration they go up.
          const pump = Math.sin(beats * Math.PI + (each.side * side > 0 ? 0 : Math.PI));
          const fists = new Vector3(each.side * (shoulder.x + 0.24), 0.84 + 0.15 * pump - 0.05 * drop, belly + 0.1 + 0.07 * pump);
          target.lerp(fists.lerp(placeHand('high', each.side).add(new Vector3(0.1 * sway, 0.14 * (1 - drop), 0)), cheer), grooving);
        }
        // Against the foot on its side.
        target.z -= 0.2 * trot * Math.sin(pace(each.side));
        // A hand behind the body comes round its own side, not through it: first out, then forward.
        if (flossing < 0.5 && each.hand.z < 0 && each.hand.y < 1.1 && target.z > 0) target.set(each.side * (girth.side + 0.1), each.hand.y, each.hand.x * each.side < girth.side * 0.9 ? -0.25 : 0.1);
        const to = clear(target, each.side);
        if (each.press > 0.001) to.lerp(against(each.spot, each), each.press);
        each.hand.add(to.sub(each.hand).clampLength(0, (still ? 3 : 11) * delta));
        reach(each, each.hand, delta);
      });

      const lifting = !!action && elapsed < action.end && action.poses.some(([, { carry }]) => carry);
      carry(delta, lifting && !!current?.carry, lifting);

      // The muscles bulge from the upper arms, on the side that the forearms fold to.
      muscles.forEach((muscle, i) => {
        const { side, bend, end } = arms[i]!;
        const along = bend.clone().sub(shoulder);
        const out = end.clone().setX(end.x * side).sub(bend).projectOnPlane(along.clone().normalize()).normalize();
        const size = Math.max(0, now('muscle')) * flexed(side).share;
        muscle.position.copy(shoulder).addScaledVector(along, 0.66).addScaledVector(out, 0.125 * size);
        muscle.position.x *= side;
        muscle.position.sub(new Vector3(...HEART));
        muscle.quaternion.setFromUnitVectors(UP, along.normalize().setX(along.x * side));
        muscle.scale.setScalar(size);
      });

      // The club is in the hand at -x, which leads, and one swing moves both. It reaches the ground at the bottom,
      // and lies back over a shoulder at the end.
      club.position.copy(arms[1]!.end).sub(new Vector3(...HEART));
      chest.updateMatrix();
      const held = club.position.clone().applyMatrix4(chest.matrix);
      const swung = now('swing');
      const round = swung * 2.35;
      const across = Math.min(1, (held.y - 0.06) / CLUB_LENGTH / Math.max(0.01, Math.cos(round)));
      const away = Math.max(MathUtils.lerp(0.2, swung > 0 ? -0.5 : -0.65, smoothstep(Math.abs(swung), 0.3, 1)), Math.cos(round) > 0 ? Math.sqrt(1 - across ** 2) : -1);
      const broad = Math.sqrt(1 - away ** 2);
      const down = new Vector3(Math.sin(round) * broad, -Math.cos(round) * broad, away);
      club.quaternion.setFromUnitVectors(UP.clone().negate(), down.applyQuaternion(chest.quaternion.clone().invert()));
      club.scale.setScalar(clubSize);

      const crying = MathUtils.clamp(now('tears'), 0, 1);
      const sweating = MathUtils.clamp(now('sweat'), 0, 1);
      tears.forEach((tear, i) => {
        const side = i % 2 ? 1 : -1;
        // The same drops are tears or sweat, and out of sight as they change from one to the other.
        if (sweating > crying) {
          const gone = (moving * t * (i < 2 ? 0.8 : 1.5) + i * 0.29) % 1;
          if (i < 2) {
            // Two roll down beside the eyes.
            tear.position.copy(clay.head.touch(0, eye[1] + 0.22 - 0.6 * gone, side * 0.85)).sub(neck);
            tear.quaternion.identity();
          } else {
            // The others fly off the brow.
            const [out, up] = [0.5 + 0.1 * (i % 3), 0.75 + 0.15 * (i % 3)];
            tear.position.set(side * (0.42 + gone * out), eye[1] - NECK[1] + 0.3 + gone * up - gone * gone * 0.9, 0.25);
            tear.quaternion.setFromUnitVectors(UP, new Vector3(-side * out, 1.8 * gone - up, 0).normalize());
          }
          tear.scale.setScalar((sweating - crying) * Math.sin(Math.PI * gone) ** 0.4);
          return;
        }
        // Each spurts from an eye and falls, at its own time and pace.
        const fall = (moving * t * (1.35 + 0.13 * (i % 3)) + i * 0.37) % 1;
        const [out, up] = [0.6 + 0.16 * (i % 3), 1.15 + 0.2 * ((i * 2) % 3)];
        tear.position.set(side * (eye[0] + 0.14 + fall * out), eye[1] - NECK[1] + 0.06 + fall * up - fall * fall * 2, 0.4 + fall * 0.12);
        tear.quaternion.setFromUnitVectors(UP, new Vector3(-side * out, 4 * fall - up, -0.12).normalize());
        tear.scale.setScalar((crying - sweating) * Math.sqrt(Math.sin(Math.PI * fall)));
      });

      const cursing = MathUtils.clamp(now('curse'), 0, 1);
      // Out of sight they stay in the neck, or the animal would be measured as taller.
      const out = Math.min(1, cursing * 20);
      curses.forEach((sign, i) => {
        const side = i % 2 ? 1 : -1;
        // Each pops up beside the mouth and flies off past the ears, clear of the name above them.
        const flown = (moving * t * 1.1 + (i % 2 ? i / 4 : i / 6)) % 1;
        sign.position.set(side * (0.72 + 0.09 * (i % 3) + 0.42 * flown), 0.35 + 0.95 * flown, 0.35).multiplyScalar(out);
        sign.rotation.z = Math.sin(t * 9 + i * 2) * 0.3 * moving;
        sign.scale.setScalar(1.25 * cursing * Math.sin(Math.PI * flown) ** 0.4);
      });
      return acting;
    },
  };
}
