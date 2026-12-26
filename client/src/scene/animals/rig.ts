import { Bone, type BufferAttribute, type BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, MathUtils, Matrix4, Mesh, Quaternion, Skeleton, SkinnedMesh, SphereGeometry, TubeGeometry, Uint16BufferAttribute, Vector3 } from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Hat } from '../../messages';
import { dumbbell, FLAT, type Stuff } from '../dumbbell';
import { ON_TABLE, UNREFLECTED } from '../shared';
import { ball, type Clay, limb, mirror, type Paint, paint, type Point, repaint } from './clay';
import { type HatFit, makeHat, showsHair } from './hats';
import { felt } from './material';
import type { Act, Action, Manner } from './moves';

const { smoothstep } = MathUtils;
const UP = new Vector3(0, 1, 0);

/** How far the legs hold the body off the ground. Everything is measured from the top of them. */
export const LEGS = 0.3;
export const GROUND: Point = [0, -LEGS, 0];
export const WAIST: Point = [0, 0.2, 0];
export const HEART: Point = [0, 0.3, 0];
export const NECK: Point = [0, 0.95, 0];

/** An ear or a tail, which swings about `pivot`. */
export interface Loose {
  part: BufferGeometry;
  on: 'head' | 'hips';
  pivot: Point;
  tip: Point;
  /** Radians it turns by now and then. */
  twitch?: number;
  /** Radians it turns by all the time when lively, which is about a third as far at rest. */
  wag?: number;
}

/** An arm that rests along these joints. */
interface Arm {
  shoulder: Point;
  elbow: Point;
  hand: Point;
  parts: BufferGeometry[];
}

/** What an animal is made of. It faces +z, and is about 2.3 units tall without its ears. */
export interface Parts {
  /** What hands stay out of, and rest on. */
  clay: { body: Clay; head: Clay };
  /** The trunk first. */
  body: BufferGeometry[];
  head: BufferGeometry[];
  /** The hair on top of its head, which a hat hides. */
  tuft?: BufferGeometry[];
  /** How it wears a hat, if not in the usual way. */
  hat?: HatFit;
  /** Where the eye at +x is, and its size. */
  eye: Point;
  /** What else moves in its face. All of these have expressions. */
  face: BufferGeometry[];
  /** The arm at +x. The other is its mirror image. */
  arm: Arm;
  /** How much longer an arm can grow to reach something, if not by a third. */
  stretch?: number;
  /** At most `MOST_LOOSE`. */
  loose: Loose[];
  manner: Manner;
  /** How far round its head it scratches, if its ears are in the way of the usual place. */
  itch?: number;
  /** How far above the middle of its eyes it holds its paws in a sob, if not the usual. */
  cover?: number;
  /** The color of its dumbbells. */
  weights?: string;
  /** Its own way to do some of the actions. */
  moves?: Partial<Record<Act, Action>>;
}

/** The height of a foot's center, so that it stands on the ground. */
export const foot = (height: number): number => height - LEGS;

/** An arm that bends at the elbow, with a `paw` of another color, and what `more` there is at its end. */
export function bent(
  body: Clay, coat: Paint, shoulder: Point, elbow: Point, hand: Point, radii: number[],
  { paw = coat.color, flat = 1, more = [] }: { paw?: string; flat?: number; more?: BufferGeometry[] } = {},
): Arm {
  const end = new Vector3(...hand);
  const arm = repaint(body.join(limb(coat, [shoulder, elbow, hand], radii, flat), shoulder), (point) => [paw, (0.235 - point.distanceTo(end)) / 0.07]);
  return { shoulder, elbow, hand, parts: [arm, ...more] };
}

/** A short leg at `x`, which ends inside its foot. */
export function leg(body: Clay, coat: Paint, x: number, radius: number): BufferGeometry {
  return body.join(limb(coat, [[x * 0.9, 0.2, 0], [x, foot(0.1), 0.02]], [radius, radius * 0.85]));
}

/**
 * A hoof at the end of an arm, with fur over the back of it. That is the side that shows when it covers an eye in a sob,
 * where a dark one would look like an empty socket, or a second nose.
 */
export function hoofed(hoof: Paint, fur: Paint, at: Point): BufferGeometry {
  const middle = new Vector3(...at);
  const back = new Vector3(-0.2, -0.5, -0.84);
  return repaint(ball(hoof, at, [0.105, 0.105, 0.105]), (point) => [fur.color, (point.clone().sub(middle).normalize().dot(back) + 0.4) / 0.15]);
}

/** A pair of ears. Only the one at +x twitches. */
export const ears = (part: BufferGeometry, [px, py, pz]: Point, [tx, ty, tz]: Point, twitch: number): Loose[] => [
  { part, on: 'head', pivot: [px, py, pz], tip: [tx, ty, tz], twitch },
  { part: mirror(part), on: 'head', pivot: [-px, py, pz], tip: [-tx, ty, tz] },
];

/** The bones, in the order they are made. An arm has four: upper, elbow, lower and hand. */
const [ROOT, HIPS, CHEST, HEAD, FOOT, OTHER_FOOT, ARM, OTHER_ARM, CLUB, TEAR] = [0, 1, 2, 3, 4, 5, 6, 10, 14, 15] as const;
const TEARS = 6;
/** Each loose part has one more. There are as many for every animal, because each number of bones takes a shader of its own. */
const CURSE = TEAR + TEARS;
const CURSES = 5;
const WEIGHT = CURSE + CURSES;
const WEIGHTS = 2;
/** One on each upper arm, for a flex. */
const MUSCLE = WEIGHT + WEIGHTS;
const MUSCLES = 2;
const LOOSE = MUSCLE + MUSCLES;
const MOST_LOOSE = 3;
/** Everything that an animal only has during some actions: the first bone and how many there are, before those of the loose parts. */
export const PROPS = { first: CLUB, count: LOOSE - CLUB, loose: MOST_LOOSE };

/** The shortest turn from one direction to another, or a `share` of it. */
function fold(from: Vector3, to: Vector3, share: number): Quaternion {
  return new Quaternion().slerp(new Quaternion().setFromUnitVectors(from, to), share);
}

/** Ties each vertex to up to four bones, by weight. */
function tie(part: BufferGeometry, weigh: (point: Vector3) => [bone: number, weight: number][]): BufferGeometry {
  const position = part.getAttribute('position');
  const joints = new Uint16BufferAttribute(position.count * 4, 4);
  const weights = new Float32BufferAttribute(position.count * 4, 4);
  for (let i = 0; i < position.count; i++) {
    weigh(new Vector3().fromBufferAttribute(position, i)).forEach(([bone, weight], j) => {
      joints.setComponent(i, j, bone);
      weights.setComponent(i, j, weight);
    });
  }
  part.setAttribute('skinIndex', joints);
  part.setAttribute('skinWeight', weights);
  return part;
}

/** From the hands to the middle of the club's head. Any longer, and it reaches the table. */
export const CLUB_LENGTH = 0.68;

/** A golf club, held at the origin and hanging down, with its toe turned up towards +z. */
function makeClub(): BufferGeometry[] {
  return [
    limb({ color: '#f2eee2', roughness: 0.3 }, [[0, 0.1, 0], [0, -CLUB_LENGTH, 0]], [0.019, 0.017]),
    limb({ color: '#b8423a' }, [[0, 0.15, 0], [0, -0.2, 0]], [0.03, 0.026]),
    limb({ color: '#ffb52e', roughness: 0.3 }, [[0, 0.03 - CLUB_LENGTH, -0.03], [0, -0.09 - CLUB_LENGTH, 0.19]], [0.045, 0.065]),
  ];
}

/** A tear with its tip up. */
function makeTear(): BufferGeometry {
  const tear = new SphereGeometry(0.07, 10, 8);
  const position = tear.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const up = Math.max(0, position.getY(i)) / 0.07;
    position.setXYZ(i, position.getX(i) * (1 - up * 0.6), position.getY(i) * (1 + up), position.getZ(i) * (1 - up * 0.6));
  }
  return paint(tear, { color: '#6cc8ff', roughness: 0.1, glow: 0.45 });
}

/** What stands for words that can't be printed: #, !, a star, a bolt and a spiral, each around the origin and as clear from behind. */
function makeCurses(): BufferGeometry[][] {
  const coat = (color: string): Paint => ({ color, roughness: 0.4, glow: 0.4 });
  /** A straight line with round ends. */
  const stroke = (color: string, [x, y]: [number, number], [endX, endY]: [number, number]): BufferGeometry => {
    const line = new Vector3(endX - x, endY - y);
    const bar = new CapsuleGeometry(0.036, line.length(), 2, 6, 1).applyQuaternion(new Quaternion().setFromUnitVectors(UP, line.normalize()));
    return paint(bar.translate((x + endX) / 2, (y + endY) / 2, 0), coat(color));
  };
  const winding = (i: number): Vector3 => new Vector3(Math.cos(i * 1.15), Math.sin(i * 1.15)).multiplyScalar(0.02 + i * 0.017);
  const spiral = new TubeGeometry(new CatmullRomCurve3(Array.from({ length: 11 }, (_, i) => winding(i))), 22, 0.034, 4);
  return [
    [-0.07, 0.07].flatMap((at) => [stroke('#ff5a4a', [at - 0.03, -0.18], [at + 0.03, 0.18]), stroke('#ff5a4a', [-0.17, at], [0.17, at])]),
    [stroke('#ffd23e', [0, -0.05], [0, 0.2]), stroke('#ffd23e', [0, -0.18], [0, -0.17])],
    [[0, 0.18], [0.155, 0.09], [0.155, -0.09]].map(([x, y]) => stroke('#ff8a3c', [-x!, -y!], [x!, y!])),
    [stroke('#ffe98a', [0.07, 0.21], [-0.08, 0.02]), stroke('#ffe98a', [-0.08, 0.02], [0.08, -0.01]), stroke('#ffe98a', [0.08, -0.01], [-0.06, -0.21])],
    [paint(spiral, coat('#d97bff'))],
  ];
}

/** The dumbbells: the radius of their heads, half the length of the handle, how high it is when they lie on the floor, and half their whole length. */
export const WEIGHTS_SIZE = { size: 0.175, grip: 0.16, high: 0.175 * FLAT, half: 0.16 + 0.175 * 1.15 };

/** One of a pair, held at the origin with its handle along x. */
function makeWeight(color: string): BufferGeometry[] {
  const looks: Record<Stuff, Paint> = { rubber: { color, roughness: 0.55, glow: 0.1 }, color: { color: '#25262c', roughness: 0.5 }, steel: { color: '#c9ced8', roughness: 0.25, glow: 0.1 } };
  return dumbbell(WEIGHTS_SIZE.size, WEIGHTS_SIZE.grip).map(({ part, stuff }) => mergeVertices(paint(part, looks[stuff])));
}

/** An upper arm's muscle around the origin, with the arm along y, as thick as the arm and in the color of its middle. */
function makeMuscle({ parts: [part], shoulder, elbow }: Arm): BufferGeometry {
  const middle = new Vector3(...shoulder).add(new Vector3(...elbow)).divideScalar(2);
  const [position, colors] = [part!.getAttribute('position'), part!.getAttribute('color')];
  let nearest = 0;
  const far = (i: number): number => new Vector3().fromBufferAttribute(position, i).distanceTo(middle);
  for (let i = 1; i < position.count; i++) if (far(i) < far(nearest)) nearest = i;
  const color = `#${new Color().fromBufferAttribute(colors as BufferAttribute, nearest).getHexString()}`;
  return paint(new SphereGeometry(far(nearest) * 1.12, 12, 8).scale(0.95, 1.5, 0.95), { color });
}

/** Puts an animal together in two meshes, its face and the rest, with the bones that move it. The club, the tears, the curses, the dumbbells and the muscles are out of sight. */
export function makeRig({ body: trunk, head: skull, tuft = [], hat: fit, clay, eye, face: features, arm, loose, weights = '#e8503f' }: Parts) {
  const shoulder = new Vector3(...arm.shoulder);
  const hand = new Vector3(...arm.hand);
  const elbow = new Vector3(...arm.elbow);
  const upper = elbow.clone().sub(shoulder);
  const lower = hand.clone().sub(elbow);
  const upperWay = upper.clone().normalize();
  const lowerWay = lower.clone().normalize();
  const crease = upperWay.clone().add(lowerWay).normalize();
  /** The shoulder gives way a little into the chest, and the elbow bends smoothly. */
  const tieArm = (part: BufferGeometry, side: number, first: number) =>
    tie(part, (point) => {
      point.x *= side;
      const free = smoothstep(point.clone().sub(shoulder).dot(upperWay), -0.1, 0.1);
      const held = 1 - smoothstep(point.distanceTo(hand), 0.12, 0.2);
      const past = point.sub(elbow).dot(crease);
      const bending = (1 - smoothstep(Math.abs(past), 0, 0.17)) * (1 - held);
      return [[CHEST, 1 - free], [first + 1, free * bending], [first + 3, free * held], [first + (past > 0 ? 2 : 0), free * (1 - bending - held)]];
    });

  const tieArms = (part: BufferGeometry) => [tieArm(mirror(part), -1, OTHER_ARM), tieArm(part, 1, ARM)];
  /** The trunk, and what is on it, stays down when the feet lift. */
  const tieBody = (part: BufferGeometry, isTrunk = true) =>
    tie(part, ({ x, y }) => {
      const legs = 1 - smoothstep(y, 0.05 - LEGS, 0.05);
      const top = smoothstep(y, 0.2, 0.7);
      return [[isTrunk ? ROOT : x > 0 ? FOOT : OTHER_FOOT, legs], [HIPS, 1 - legs - top], [CHEST, top]];
    });
  /** Whether something is a patch across the belly, which no foot may drag along, also where it goes down to them. */
  const onBelly = (part: BufferGeometry): boolean => {
    part.computeBoundingBox();
    const { min, max } = part.boundingBox!;
    return min.x < -0.1 && max.x > 0.1 && max.y > 0.4;
  };
  const tieHead = (part: BufferGeometry) => tie(part, () => [[HEAD, 1]]);

  const bare = [
    ...trunk.map((part, i) => tieBody(part, i === 0 || onBelly(part))),
    ...arm.parts.flatMap(tieArms),
    ...skull.map(tieHead),
    ...loose.map(({ part, on, pivot, tip }, i) => {
      const parent = on === 'head' ? HEAD : HIPS;
      const from = new Vector3(...pivot);
      const line = new Vector3(...tip).sub(from);
      return tie(part, (point) => {
        const along = smoothstep(point.sub(from).dot(line) / line.lengthSq(), -0.1, 0.35);
        return [[LOOSE + i, along], [parent, 1 - along]];
      });
    }),
    ...makeClub().map((part) => tie(part, () => [[CLUB, 1]])),
    ...Array.from({ length: TEARS }, (_, i) => tie(makeTear(), () => [[TEAR + i, 1]])),
    ...makeCurses().flatMap((sign, i) => sign.map((part) => tie(part, () => [[CURSE + i, 1]]))),
    ...Array.from({ length: WEIGHTS }, (_, i) => makeWeight(weights).map((part) => tie(part, () => [[WEIGHT + i, 1]]))).flat(),
    ...Array.from({ length: MUSCLES }, (_, i) => tie(makeMuscle(arm), () => [[MUSCLE + i, 1]])),
  ];
  const hair = tuft.map(tieHead);
  /** One mesh and one skeleton for everything but the face, a hat included, so that it costs no drawing step of its own. */
  const sew = (hat?: Hat): BufferGeometry => mergeGeometries([...bare, ...(hat ? makeHat(hat, clay.head, eye, fit).map(tieHead) : []), ...(hat && !showsHair(hat) ? [] : hair)]);

  const bones: Bone[] = [];
  const inverses: Matrix4[] = [];
  /** A bone at `pivot`. Its parts are made in place, or for props around the origin. */
  const bone = (pivot: Point, parent?: Bone, parentPivot = pivot, made = pivot): Bone => {
    const next = new Bone();
    next.position.set(...pivot).sub(new Vector3(...parentPivot));
    parent?.add(next);
    bones.push(next);
    inverses.push(new Matrix4().makeTranslation(-made[0], -made[1], -made[2]));
    return next;
  };
  const root = bone(GROUND);
  const hips = bone(WAIST, root, GROUND);
  const chest = bone(HEART, root, GROUND);
  const head = bone(NECK, chest, HEART);
  const feet = [1, -1].map((side) => bone([side * 0.25, 0.1 - LEGS, 0], root, GROUND));
  const arms = [1, -1].map((side) => {
    const flip = (line: Vector3): Vector3 => line.clone().setX(line.x * side);
    const middle = upperWay.clone().add(lowerWay);
    const ways = { upper: flip(upperWay), lower: flip(lowerWay) };
    const parts = [upper, middle, lower, lower].map((line, i) => ({
      bone: bone(HEART, chest, HEART),
      length: line.length(),
      bend: Math.min(i / 2, 1),
      // Which way it lies at rest, before the elbow bends.
      turn: fold(ways.upper, ways.lower, Math.min(i / 2, 1)).invert().multiply(new Quaternion().setFromUnitVectors(UP, flip(line).normalize())),
    }));
    /** Lays the arm along points measured on the resting chest at +x, stretching it to fit. */
    const lay = (bend: Vector3, end: Vector3, from = shoulder, larger = 1): void => {
      const lines = [bend.clone().sub(from), middle, end.clone().sub(bend), lower];
      const [down, on] = [flip(lines[0]!).normalize(), flip(lines[2]!).normalize()];
      const swung = fold(ways.upper, down, 1);
      parts.forEach(({ bone, length, bend: share, turn }, i) => {
        const longer = lines[i]!.length() / length;
        const wider = 1 + (longer - 1) * 0.12;
        bone.position.copy(flip([from, bend, bend, end][i]!)).sub(new Vector3(...HEART));
        bone.quaternion.copy(fold(down, on, share)).multiply(swung).multiply(turn);
        bone.scale.set(wider, longer, wider).multiplyScalar(i === 3 ? larger : 1);
      });
    };
    lay(elbow, hand);
    parts.forEach(({ bone }, i) => {
      bone.updateMatrix();
      inverses[inverses.length - parts.length + i] = new Matrix4().makeTranslation(...HEART).multiply(bone.matrix).invert();
    });
    const still = parts[3]!.bone.quaternion.clone().invert();
    /** How the hand is turned from the way it rests. */
    const lying = (): Quaternion => parts[3]!.bone.quaternion.clone().multiply(still);
    return { side, lay, lying };
  });
  const club = bone(HEART, chest, HEART, [0, 0, 0]);
  const tears = Array.from({ length: TEARS }, () => bone(NECK, head, NECK, [0, 0, 0]));
  const curses = Array.from({ length: CURSES }, () => bone(NECK, head, NECK, [0, 0, 0]));
  // On their own, as they stay on the floor while the animal moves.
  const dumbbells = Array.from({ length: WEIGHTS }, () => bone([0, 0, 0]));
  const muscles = Array.from({ length: MUSCLES }, () => bone(HEART, chest, HEART, [0, 0, 0]));
  for (const prop of [club, ...tears, ...curses, ...dumbbells, ...muscles]) prop.scale.setScalar(0);
  const ends = Array.from({ length: MOST_LOOSE }, (_, i) => {
    const { on = 'head', pivot = NECK, tip = [0, 2, 0], twitch = 0, wag = 0 }: Partial<Loose> = loose[i] ?? {};
    const [parent, from] = on === 'head' ? [head, NECK] : [hips, WAIST];
    const pivotAt = new Vector3(...pivot).sub(new Vector3(...from));
    const line = new Vector3(...tip).sub(new Vector3(...pivot));
    return { on, bone: bone(pivot, parent, from), pivotAt, line, twitch, wag };
  });

  const body = new SkinnedMesh(sew(), felt);
  body.add(root, ...dumbbells);
  body.bind(new Skeleton(bones, inverses), new Matrix4());
  root.position.y = 0; // Stands on the origin from the start.
  body.frustumCulled = false; // Raised arms go beyond the sphere that is checked.
  const face = new Mesh(mergeGeometries([...clay.head.eyes(...eye), ...features]), felt);
  face.position.set(...NECK).negate();
  head.add(face);
  body.castShadow = true;
  for (const mesh of [body, face]) {
    mesh.receiveShadow = true;
    mesh.layers.set(UNREFLECTED);
    mesh.layers.enable(ON_TABLE);
  }
  /** Puts this hat on, or takes it off. */
  function wear(hat?: Hat): void {
    body.geometry.dispose();
    body.geometry = sew(hat);
    Object.assign(body, { boundingBox: null, boundingSphere: null }); // Three.js only works them out once.
  }
  /** How far a foot reaches in front of the point that it turns round. */
  const [places, on, held] = ['position', 'skinIndex', 'skinWeight'].map((name) => body.geometry.getAttribute(name)) as [BufferAttribute, BufferAttribute, BufferAttribute];
  const long = Math.max(...Array.from({ length: places.count }, (_, i) => (on.getX(i) === FOOT && held.getX(i) > 0.9 ? places.getZ(i) : 0)));
  return { wear, body, face, root, hips, chest, head, feet, arms, club, tears, curses, dumbbells, muscles, long, ends, shoulder, elbow, hand };
}
