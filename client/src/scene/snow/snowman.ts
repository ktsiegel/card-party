import { BoxGeometry, type BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, LatheGeometry, MathUtils, Matrix4, Mesh, type PerspectiveCamera, Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3 } from 'three/webgpu';
import { seededRandom } from '../shared';
import { merged, paint, propMaterial } from './lodge';
import { SNOWMAN, snowAt } from './terrace';

/** Lit a little by the snow around it. */
const GLOW = 0.17;
const [PACKED, RED, CREAM, COAL, BARK] = ['#d3d8e8', '#c8342f', '#efe3cc', '#16151c', '#4a2c1b'];
/** The body and the head: how far up, how wide, and how high. */
const [BODY, HEAD] = [{ up: 0.6, wide: 0.84, tall: 0.76 }, { up: 1.63, wide: 0.6, tall: 0.55 }];
type Ball = typeof BODY;

/** A point on a ball, by how far round and how far up it is, in radians. The front is at 0. */
function on({ up, wide, tall }: Ball, round: number, high: number, off = 0): Vector3 {
  return new Vector3(Math.sin(round) * Math.cos(high) * (wide + off), up + Math.sin(high) * (tall + off), Math.cos(round) * Math.cos(high) * (wide + off));
}

/** Snow rolled and patted by paws, so not quite round. */
function rolled({ up, wide, tall }: Ball, seed: number): BufferGeometry {
  const shape = new SphereGeometry(1, 56, 40);
  const position = shape.getAttribute('position');
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const { x, y, z } = point.fromBufferAttribute(position, i);
    const pats = Math.sin(x * 3.1 + seed) * Math.sin(y * 3.7 + seed * 2) * Math.sin(z * 3.3 - seed) + 0.35 * Math.sin(x * 8 + z * 5 + seed) * Math.sin(y * 9 - seed);
    point.multiplyScalar(1 + pats * 0.028);
    position.setXYZ(i, point.x * wide, point.y * tall + up, point.z * wide);
  }
  shape.computeVertexNormals();
  return shape;
}

/** Colors each point anew, by where it is and what color it has. */
function tint(shape: BufferGeometry, change: (at: Vector3, color: Color) => void): BufferGeometry {
  const [position, colors] = [shape.getAttribute('position'), shape.getAttribute('aColor')];
  const [at, color] = [new Vector3(), new Color()];
  for (let i = 0; i < position.count; i++) {
    change(at.fromBufferAttribute(position, i), color.fromBufferAttribute(colors, i));
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  return shape;
}

/** Colors whole triangles, so that the stripes of something knitted have clean edges. */
function striped(shape: BufferGeometry, isCream: (at: Vector3) => boolean): BufferGeometry {
  const part = paint(shape, RED, 0.08);
  const [position, colors] = [part.getAttribute('position'), part.getAttribute('aColor') as Float32BufferAttribute];
  const [cream, middle, corner] = [new Color(CREAM), new Vector3(), new Vector3()];
  for (let i = 0; i < position.count; i += 3) {
    middle.set(0, 0, 0);
    for (let j = 0; j < 3; j++) middle.add(corner.fromBufferAttribute(position, i + j));
    if (isCream(middle.divideScalar(3))) for (let j = 0; j < 3; j++) colors.setXYZ(i + j, cream.r, cream.g, cream.b);
  }
  return part;
}

function makeHead(): BufferGeometry[] {
  const pink = new Color('#f08f9b');
  const cheeks = [-1, 1].map((side) => on(HEAD, side * 0.68, -0.16));
  const parts = [tint(paint(rolled(HEAD, 2), PACKED, GLOW), (at, color) => {
    const near = Math.min(...cheeks.map((cheek) => cheek.distanceTo(at)));
    color.lerp(pink, 0.62 * (1 - MathUtils.smoothstep(near, 0.05, 0.16)));
  })];
  for (const side of [-1, 1]) {
    const eye = on(HEAD, side * 0.36, 0.12);
    parts.push(paint(new SphereGeometry(0.082, 20, 14).scale(0.88, 1.12, 0.6).rotateY(side * 0.36).translate(...eye.toArray()), COAL));
    // The same gleam as in the animals' eyes, on the same side of both.
    const gleam = on(HEAD, side * 0.36 - 0.045, 0.18, 0.045);
    parts.push(paint(new SphereGeometry(0.026, 10, 8).translate(...gleam.toArray()), '#ffffff', 1));
  }
  // A smile of little coals.
  for (let i = -3; i <= 3; i++) {
    parts.push(paint(new SphereGeometry(0.027, 10, 8).translate(...on(HEAD, i * 0.1, -0.43 + (i / 3) ** 2 * 0.13).toArray()), COAL));
  }
  // A short carrot with rings, a bit crooked.
  const carrot = Array.from({ length: 15 }, (_, i) => {
    const along = i / 14;
    return new Vector2(0.088 * Math.sqrt(1 - along) * (1 - along * 0.35) * (1 + 0.07 * Math.sin(along * 26)), along * 0.29);
  });
  parts.push(paint(new LatheGeometry(carrot, 18).rotateX(Math.PI / 2 - 0.2).rotateY(0.1).translate(...on(HEAD, 0, -0.03, -0.04).toArray()), '#f57f22', 0.12));

  // A knitted hat with a bobble, pulled down on one side.
  const wear = (shape: BufferGeometry): BufferGeometry => shape.rotateZ(-0.16).rotateX(-0.2).translate(0.03, HEAD.up + 0.29, -0.06);
  const knit = (shape: BufferGeometry, ribs: number, deep: number): BufferGeometry => {
    const position = shape.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      const out = 1 + deep * Math.abs(Math.sin((Math.atan2(z, x) * ribs) / 2));
      position.setXYZ(i, x * out, position.getY(i), z * out);
    }
    shape.computeVertexNormals();
    return shape;
  };
  const dome = Array.from({ length: 25 }, (_, i) => new Vector2(Math.cos((i / 24) * (Math.PI / 2)) ** 0.8 * 0.56, Math.sin((i / 24) * (Math.PI / 2)) * 0.5));
  parts.push(wear(striped(knit(new LatheGeometry(dome, 144), 36, 0.035), ({ y }) => y > 0.21 && y < 0.31)));
  parts.push(paint(wear(knit(new TorusGeometry(0.535, 0.092, 14, 144).rotateX(Math.PI / 2).scale(1, 1.25, 1), 48, 0.05)), CREAM, 0.1));
  const bobble = new SphereGeometry(0.17, 28, 20);
  const position = bobble.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const tuft = 1 + 0.1 * Math.sin(x * 47) * Math.sin(y * 53 + 1) * Math.sin(z * 49 + 2);
    position.setXYZ(i, x * tuft, y * tuft, z * tuft);
  }
  bobble.computeVertexNormals();
  parts.push(paint(wear(bobble.translate(0, 0.6, 0)), CREAM, 0.1));
  return parts;
}

/** A piece of an arm. */
function twig(thick: number, ...points: [number, number, number][]): BufferGeometry[] {
  const curve = new CatmullRomCurve3(points.map((point) => new Vector3(...point)));
  return [paint(new TubeGeometry(curve, 14, thick, 7), BARK, 0.1), paint(new SphereGeometry(thick, 8, 6).translate(...points.at(-1)!), BARK, 0.1)];
}

function makeBody(): BufferGeometry[] {
  // Darker towards the ground, where little light reaches.
  const parts = [tint(paint(rolled(BODY, 5), PACKED, GLOW), ({ y }, color) => color.multiplyScalar(0.72 + 0.28 * MathUtils.smoothstep(y, 0, 0.6)))];
  for (const high of [0.36, 0.02]) parts.push(paint(new SphereGeometry(0.058, 14, 10).scale(1, 1, 0.6).translate(...on(BODY, -0.04, high).toArray()), COAL));
  // The scarf goes round its neck, and both ends hang down its front.
  parts.push(striped(new TorusGeometry(0.47, 0.13, 14, 96).rotateX(Math.PI / 2).scale(1, 0.85, 1).rotateX(0.06).translate(0, 1.2, 0.02), ({ x, z }) => Math.sin(Math.atan2(z, x) * 11) > 0.35));
  parts.push(paint(new SphereGeometry(0.135, 18, 14).scale(1, 0.95, 0.75).translate(0.24, 1.14, 0.5), RED, 0.08));
  for (const [round, long, slant] of [[0.32, 0.56, 0.16], [0.6, 0.42, 0.42]] as const) {
    const end = new BoxGeometry(0.21, long, 0.055, 6, 28, 1);
    const at = end.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const down = 0.5 - at.getY(i) / long;
      const across = at.getX(i);
      const place = on(BODY, round + slant * down + across / 0.72, 0.82 - down * long * 1.35, 0.05 + at.getZ(i) + 0.012 * Math.cos(across * 60));
      at.setXYZ(i, ...place.toArray());
    }
    end.computeVertexNormals();
    const [top, bottom] = [on(BODY, round, 0.82).y, on(BODY, round, 0.82 - long * 1.35).y];
    parts.push(striped(end, ({ y }) => Math.sin(((top - y) / (top - bottom)) * Math.PI * 6) < -0.3));
    // A fringe.
    for (let i = -2; i <= 2; i++) {
      const tip = on(BODY, round + slant + (i * 0.042) / 0.72, 0.82 - long * 1.35 - 0.05, 0.05);
      parts.push(paint(new CylinderGeometry(0.014, 0.02, 0.1, 6).translate(...tip.toArray()), CREAM, 0.08));
    }
  }
  return parts;
}

/** An arm: where it is stuck in the body, its elbow, and where it holds things, between the fingers. This is how it is at rest. */
interface Limb {
  shoulder: Vector3;
  elbow: Vector3;
  palm: Vector3;
}
/** The arm that waves, and throws, and the other one. */
const RIGHT: Limb = { shoulder: new Vector3(0.62, 0.86, 0.1), elbow: new Vector3(0.94, 1.06, 0.16), palm: new Vector3(1.22, 1.64, 0.24) };
const LEFT_ARM: Limb = { shoulder: new Vector3(-0.62, 0.86, 0.1), elbow: new Vector3(-0.92, 0.9, 0.2), palm: new Vector3(-1.32, 0.72, 0.38) };
/** How much longer an arm can get to reach something. */
const STRETCH = 1.3;

interface Arm {
  parts: [upper: Mesh, lower: Mesh];
  /** Brings its hand to a point of the body's space, or as near as it gets. At 1 the elbow gives way as in work, and at 0 as it does at rest. */
  reach(to: Vector3, work: number): void;
  /** Where the hand is, in the body's space. */
  hand(): Vector3;
}

/** `upper` and `lower` are the twigs above and below the elbow, as they are at rest. */
function makeArm({ shoulder, elbow, palm }: Limb, upper: BufferGeometry[], lower: BufferGeometry[]): Arm {
  const side = Math.sign(shoulder.x);
  const make = (parts: BufferGeometry[], from: Vector3): Mesh => new Mesh(merged(parts).translate(-from.x, -from.y, -from.z), propMaterial());
  const parts: Arm['parts'] = [make(upper, shoulder), make(lower, elbow)];
  const [a, b] = [shoulder.distanceTo(elbow), elbow.distanceTo(palm)];
  const bent = elbow.clone().sub(shoulder);
  /** Turned so that something along x points one way, and z out of the plane that the arm bends in. */
  const turnedTo = (along: Vector3, z: Vector3): Quaternion => {
    const x = along.clone().normalize();
    return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, z.clone().cross(x), z));
  };
  /** The same at rest, undone. */
  const across = palm.clone().sub(shoulder).cross(bent).normalize();
  const unturned = [bent, palm.clone().sub(elbow)].map((way) => turnedTo(way, across).invert()) as [Quaternion, Quaternion];
  const hand = new Vector3();
  return {
    parts,
    reach(to, work) {
      const line = to.clone().sub(shoulder);
      const longer = MathUtils.clamp(line.length() / (a + b) / 0.985, 1, STRETCH);
      const length = MathUtils.clamp(line.length() / longer, Math.abs(a - b) + 0.02, (a + b) * 0.985);
      line.normalize();
      // The elbow goes out. That of the right arm hangs, but goes up while the hand is down in the snow, and the other's always does.
      const low = 1 - MathUtils.smoothstep(to.y, 0.2, 0.9);
      const way = (side > 0 ? new Vector3(0.9, -0.4 + 0.8 * low, -0.4) : new Vector3(-0.5, 0.9, -0.4)).multiplyScalar(a).lerp(bent, 1 - work);
      way.addScaledVector(line, -way.dot(line)).normalize();
      const along = (a * a - b * b + length * length) / (2 * length);
      const middle = line.clone().multiplyScalar(along).addScaledVector(way, Math.sqrt(Math.max(0, a * a - along * along)));
      const out = line.clone().cross(way);
      const end = line.multiplyScalar(length);
      [middle, end.clone().sub(middle)].forEach((each, i) => parts[i]!.quaternion.copy(turnedTo(each, out)).multiply(unturned[i]!));
      for (const part of parts) part.scale.setScalar(longer);
      parts[0].position.copy(shoulder);
      parts[1].position.copy(middle).multiplyScalar(longer).add(shoulder);
      hand.copy(end).multiplyScalar(longer).add(shoulder);
    },
    hand: () => hand.clone(),
  };
}

/** One moment of a throw. Hands are given in the snowman's own space, from the snow below them up. */
interface Moment {
  /** How far it has turned to its target, and beside that, how far it leans forward and to the side of its right arm, and how much it is squashed. */
  body: [turned: number, beside: number, lean: number, aside: number, squash: number];
  /** How far its head nods and turns to its right arm. */
  head: [nod: number, look: number];
  /** How far the right hand has left its rest, and where it goes. */
  right: [free: number, x: number, y: number, z: number];
  left: [free: number, x: number, y: number, z: number];
}
const REST: Moment = { body: [0, 0, 0, 0, 0], head: [0, 0], right: [0, 1.25, 1.5, 0.3], left: [0, -1.3, 0.75, 0.35] };

/** How it throws a snowball, by seconds. In between, everything goes on smoothly from one to the next, without a stop. */
const THROW: readonly [seconds: number, moment: Moment][] = [
  [0, REST],
  // Spots a good place before it, and straightens up a little first.
  [0.25, { body: [0, -0.2, -0.07, -0.05, -0.03], head: [0.16, 0.1], right: [0.6, 1.35, 1.2, 0.3], left: [0.2, -1.3, 0.85, 0.2] }],
  // Bends down to it, with the other arm out behind for balance.
  [0.58, { body: [0, -0.6, 0.24, 0.16, 0.1], head: [0.24, 0.25], right: [1, 1.12, 0.2, 0.74], left: [0.8, -1.25, 1.1, -0.2] }],
  [0.74, { body: [0, -0.68, 0.34, 0.18, 0.15], head: [0.26, 0.25], right: [1, 0.98, 0.02, 0.96], left: [0.8, -1.2, 1.2, -0.25] }],
  // Drags its hand through the snow, which gathers in it, and lifts that out.
  [1.08, { body: [0, -0.68, 0.4, 0.04, 0.15], head: [0.24, -0.04], right: [1, 0.22, 0.08, 1.3], left: [0.8, -1.2, 1.1, -0.15] }],
  [1.34, { body: [0, -0.62, 0.12, 0, 0], head: [0.3, 0], right: [1, 0.1, 0.72, 1.26], left: [1, -0.85, 0.9, 0.6] }],
  // Pats it firm with the other hand, twice.
  [1.54, { body: [0, -0.55, 0.02, 0, 0.03], head: [0.34, 0], right: [1, 0.12, 1, 1.06], left: [1, -0.12, 1.04, 1.06] }],
  [1.67, { body: [0, -0.5, -0.01, 0, -0.01], head: [0.28, 0], right: [1, 0.16, 1.02, 1.07], left: [1, -0.42, 1.2, 0.98] }],
  [1.79, { body: [0, -0.45, 0.02, 0, 0.03], head: [0.34, 0], right: [1, 0.12, 1, 1.06], left: [1, -0.12, 1.06, 1.06] }],
  [1.92, { body: [0.15, -0.25, 0, 0, -0.01], head: [0.18, 0], right: [1, 0.24, 1.04, 1.05], left: [1, -0.42, 1.2, 0.98] }],
  // Takes aim along the other arm, all the way back.
  [2.25, { body: [0.9, 0, -0.12, 0.08, 0], head: [0, -0.08], right: [1, 1.02, 1.3, -0.1], left: [1, -0.52, 1.12, 0.98] }],
  [2.52, { body: [1, 0, -0.22, 0.1, 0.03], head: [-0.04, -0.12], right: [1, 0.98, 1.6, -0.5], left: [1, -0.44, 1.2, 1.02] }],
  [2.72, { body: [1, 0, 0.12, -0.03, -0.03], head: [0, 0], right: [1, 0.6, 1.78, 0.68], left: [1, -1.1, 0.9, 0.4] }],
  [2.84, { body: [1, 0, 0.25, -0.08, 0.03], head: [-0.08, 0], right: [1, 0.34, 1.2, 1.12], left: [1, -1.25, 0.85, 0] }],
  // Watches it fly.
  [3.15, { body: [1, 0, 0.1, -0.02, 0], head: [-0.1, 0], right: [0.7, 0.7, 0.8, 1], left: [0.5, -1.3, 0.75, 0.2] }],
  [3.85, REST],
];
/** When the hand goes into the snow and comes out, when the ball is firm, and when it leaves the hand. */
const [DIGS, LIFTS, FIRM, RELEASE] = [0.7, 1.1, 1.8, 2.7];
/** When it is over. */
const DONE = THROW.at(-1)![0];

/** How everything is at a moment. The speed at each step is that of the steps around it, so nothing stops on the way. */
function momentAt(seconds: number): Moment {
  const next = Math.max(1, THROW.findIndex(([at]) => at > seconds));
  const at = (i: number) => THROW[MathUtils.clamp(i, 0, THROW.length - 1)]!;
  const [[t0], [t1, from], [t2, to], [t3]] = [at(next - 2), at(next - 1), at(next), at(next + 1)];
  const [long, s] = [t2 - t1, MathUtils.clamp((seconds - t1) / (t2 - t1), 0, 1)];
  const blend = <Part extends number[]>(part: (moment: Moment) => Part): Part => {
    const [before, after] = [part(at(next - 2)[1]), part(at(next + 1)[1])];
    const [start, end] = [part(from), part(to)];
    return start.map((value, i) => {
      const [goal, speedIn, speedOut] = [end[i]!, next > 1 ? ((end[i]! - before[i]!) / (t2 - t0)) * long : 0, next < THROW.length - 1 ? ((after[i]! - value) / (t3 - t1)) * long : 0];
      return value + speedIn * s + (3 * (goal - value) - 2 * speedIn - speedOut) * s ** 2 + (2 * (value - goal) + speedIn + speedOut) * s ** 3;
    }) as Part;
  };
  return { body: blend(({ body }) => body), head: blend(({ head }) => head), right: blend(({ right }) => right), left: blend(({ left }) => left) };
}

/** Crumbs of snow that its hand throws up, that fall from the handful, and that come off with each pat. */
const [THROWN_UP, FALLING, PATTED] = [18, 9, 8];
const CRUMBS = THROWN_UP + FALLING + PATTED;
/** How fast they fall, and seconds that they need to sink into the snow at the end. */
const [GRAVITY, SINK] = [8, 0.5];

/** Where it stands: this far back, and at most this far to the left. */
const [BACK, LEFT] = [-3.9, -10.9];
/** How much room it needs to the edge of the picture. */
const ROOM = 1.6;
/** Nearer to the table it would be in the way. */
const NEAREST = -9.2;

/** How high its head sits on the body. */
const NECK = 1.18;
/** Which way it looks at rest, and how it leans in, as whatever stands at the edge of the picture seems to fall out of it. */
const [LOOKS, LEANS] = [0.62, -0.13];

export interface Snowman {
  mesh: Group;
  /** All of it is in the picture, or in a narrow one nothing of it. */
  arrange(camera: PerspectiveCamera): void;
  /** Throws a snowball at a point. Out of the picture it does so too. */
  throwAt(target: Vector3): void;
  held(): { size: number; at: Vector3; thrown: boolean } | undefined;
  /** Which way its surface looks at a point inside it. */
  meets(at: Vector3): Vector3 | undefined;
  update(delta: number, still: boolean): void;
}

/** A snowman that watches the game from the left. */
export function makeSnowman(): Snowman {
  const mesh = new Group();
  /** All of it but the crumbs, which don't turn with it. */
  const figure = new Group();
  const body = new Mesh(merged(makeBody()), propMaterial());
  const head = new Mesh(merged(makeHead()).translate(0, -NECK, 0), propMaterial());
  head.position.y = NECK;
  const right = makeArm(RIGHT, twig(0.036, [0.55, 0.82, 0.09], [0.76, 0.93, 0.13], [0.94, 1.06, 0.16]), [
    ...twig(0.036, [0.94, 1.06, 0.16], [1.12, 1.36, 0.18], [1.2, 1.66, 0.2]),
    ...twig(0.025, [1.11, 1.34, 0.18], [1.24, 1.48, 0.2], [1.35, 1.54, 0.22]),
    ...twig(0.025, [1.14, 1.42, 0.18], [1.06, 1.56, 0.2], [1.03, 1.66, 0.22]),
  ]);
  const left = makeArm(LEFT_ARM, twig(0.036, [-0.55, 0.84, 0.08], [-0.75, 0.89, 0.14], [-0.92, 0.9, 0.2]), [
    ...twig(0.036, [-0.92, 0.9, 0.2], [-1.14, 0.76, 0.3], [-1.32, 0.7, 0.38]),
    ...twig(0.025, [-1.1, 0.78, 0.28], [-1.24, 0.86, 0.34], [-1.36, 0.9, 0.38]),
    ...twig(0.025, [-1.12, 0.77, 0.29], [-1.2, 0.64, 0.34], [-1.24, 0.53, 0.38]),
  ]);
  body.add(head, ...right.parts, ...left.parts);
  figure.add(body);
  const crumbs = new InstancedMesh(merged([paint(new IcosahedronGeometry(1, 1), PACKED, GLOW)]), propMaterial(), CRUMBS);
  crumbs.frustumCulled = false;
  mesh.add(figure, crumbs);

  const random = seededRandom(12);
  /** Each of them, from the moment that it comes off, in the space around the snowman. */
  const bits = Array.from({ length: CRUMBS }, (_, i) => {
    const [up, fall] = [i < THROWN_UP, i < THROWN_UP + FALLING];
    const share = random();
    const starts = up ? DIGS + 0.03 + share * (LIFTS - DIGS) : fall ? LIFTS + 0.02 + share * 0.35 : (i % 2 ? 1.54 : 1.79) + share * 0.03;
    const round = random() * Math.PI * 2;
    const speed = new Vector3(Math.cos(round), 0, Math.sin(round)).multiplyScalar(up ? 0.5 : fall ? 0.15 : 0.7).setY(up ? 0.7 + random() * 1.1 : fall ? 0 : 0.3 + random() * 0.7);
    return { starts, speed, size: 0.022 + random() ** 2 * (up ? 0.05 : 0.03), at: undefined as Vector3 | undefined, way: new Vector3() };
  });

  /** Seconds since it began to throw. Undefined while it only watches. */
  let throwing: number | undefined;
  /** How far it has to turn to its target. */
  let aim = 0;

  /** Where a hand goes, in the body's space. */
  function handTo([free, x, y, z]: Moment['right'], { palm }: Limb): Vector3 {
    const to = new Vector3(x, 0, z).applyMatrix4(figure.matrix);
    // From the snow that is really there, as the ground isn't flat, but no more so the higher it is.
    const ground = snowAt(to.x + mesh.position.x, to.z + mesh.position.z) - mesh.position.y;
    to.y = y + ground * (1 - MathUtils.smoothstep(y, 0.2, 1));
    return to.applyMatrix4(figure.matrix.clone().multiply(body.matrix).invert()).lerp(palm, 1 - MathUtils.clamp(free, 0, 1));
  }

  function pose(moment = REST): void {
    const [turned, beside, lean, aside, squash] = moment.body;
    figure.rotation.set(0, LOOKS + aim * turned + beside, LEANS * (1 - turned), 'ZYX');
    body.rotation.set(lean, 0, -aside);
    body.scale.set(1 + squash * 0.45, 1 - squash, 1 + squash * 0.45);
    for (const each of [figure, body]) each.updateMatrix();
    const [nod, look] = moment.head;
    head.rotation.set(nod, look, 0, 'YXZ');
    right.reach(handTo(moment.right, RIGHT), moment.right[0]);
    left.reach(handTo(moment.left, LEFT_ARM), moment.left[0]);
  }

  /** Where its right hand holds something, in the space around it. */
  const palm = (): Vector3 => right.hand().applyMatrix4(body.matrix).applyMatrix4(figure.matrix);

  /** Lets the crumbs fly, fall, lie and sink in. */
  function crumble(delta: number): void {
    const [matrix, size, turn] = [new Matrix4(), new Vector3(), new Quaternion()];
    bits.forEach((bit, i) => {
      const { starts, speed, way } = bit;
      if (throwing === undefined || throwing < starts) bit.at = undefined;
      else if (!bit.at) {
        const spread = 0.1;
        bit.at = palm().add(new Vector3(speed.x, 0, speed.z).normalize().multiplyScalar(spread));
        way.copy(speed);
      } else {
        way.y -= GRAVITY * delta;
        bit.at.addScaledVector(way, delta);
        const ground = snowAt(bit.at.x + mesh.position.x, bit.at.z + mesh.position.z) - mesh.position.y;
        if (bit.at.y < ground) {
          bit.at.y = ground;
          way.set(0, 0, 0);
        }
      }
      const left = bit.at ? 1 - MathUtils.smoothstep(throwing!, DONE - SINK - 0.1, DONE - 0.1) : 0;
      crumbs.setMatrixAt(i, matrix.compose(bit.at ?? size.set(0, 0, 0), turn, size.setScalar(bit.size * left)));
    });
    crumbs.instanceMatrix.needsUpdate = true;
  }

  function place(x: number): void {
    mesh.position.set(x, snowAt(x, BACK) - 0.04, BACK);
    pose(throwing === undefined ? REST : momentAt(throwing));
    SNOWMAN.value.set(x, BACK);
  }
  place(LEFT);
  crumble(0);
  return {
    mesh,
    throwAt(target) {
      const turn = Math.atan2(target.x - mesh.position.x, target.z - mesh.position.z) - LOOKS;
      aim = MathUtils.euclideanModulo(turn + Math.PI, Math.PI * 2) - Math.PI;
      throwing = 0;
    },
    held() {
      if (throwing === undefined) return undefined;
      // It grows as the hand gathers snow, and gets smaller and firmer with the pats.
      const size = 1.28 * MathUtils.smoothstep(throwing, DIGS, LIFTS + 0.05) - 0.13 * MathUtils.smoothstep(throwing, 1.5, FIRM);
      return { size, at: palm().add(mesh.position), thrown: throwing >= RELEASE };
    },
    meets(at) {
      const out = at.clone().sub(mesh.position);
      if (!mesh.visible || out.y > HEAD.up + HEAD.tall || Math.hypot(out.x, out.z) > (out.y > 1.2 ? HEAD.wide : BODY.wide)) return undefined;
      return out.setY(0.1).normalize();
    },
    update(delta, still) {
      if (throwing === undefined) return;
      throwing += delta;
      if (throwing >= DONE) throwing = undefined;
      pose(still || throwing === undefined ? REST : momentAt(throwing));
      if (!still || throwing === undefined) crumble(delta);
    },
    arrange(camera) {
      const whole = camera.clone();
      whole.clearViewOffset();
      whole.updateMatrixWorld();
      // The left edge of the picture, where it is as far off as the snowman's middle.
      const middle = new Vector3(0, 1, BACK).project(whole);
      const [near, far] = [-1, 1].map((deep) => new Vector3(-1, middle.y, deep).unproject(whole)) as [Vector3, Vector3];
      const edge = near.lerp(far, (BACK - near.z) / (far.z - near.z)).x;
      const x = Math.max(LEFT, edge + ROOM);
      place(x < NEAREST ? x : LEFT);
      mesh.visible = x < NEAREST;
    },
  };
}
