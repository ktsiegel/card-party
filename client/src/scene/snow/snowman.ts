import { BoxGeometry, type BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute, LatheGeometry, MathUtils, Mesh, type PerspectiveCamera, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3 } from 'three/webgpu';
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

  parts.push(...twig(0.036, [-0.62, 0.86, 0.1], [-0.92, 0.9, 0.2], [-1.14, 0.76, 0.3], [-1.32, 0.7, 0.38]));
  parts.push(...twig(0.025, [-1.1, 0.78, 0.28], [-1.24, 0.86, 0.34], [-1.36, 0.9, 0.38]));
  parts.push(...twig(0.025, [-1.12, 0.77, 0.29], [-1.2, 0.64, 0.34], [-1.24, 0.53, 0.38]));
  return parts;
}

/** Where the arm that waves, and throws, is stuck in the body. */
const SHOULDER = new Vector3(0.62, 0.86, 0.1);
/** Where that arm holds a snowball, from its shoulder: between the fingers. */
const PALM = new Vector3(0.6, 0.78, 0.14);

/** From its shoulder. */
function makeArm(): Mesh {
  const parts = [
    ...twig(0.036, [0.55, 0.82, 0.09], [0.94, 1.06, 0.16], [1.12, 1.36, 0.18], [1.2, 1.66, 0.2]),
    ...twig(0.025, [1.11, 1.34, 0.18], [1.24, 1.48, 0.2], [1.41, 1.56, 0.22]),
    ...twig(0.025, [1.14, 1.42, 0.18], [1.06, 1.56, 0.2], [0.99, 1.68, 0.22]),
  ];
  const arm = new Mesh(merged(parts).translate(-SHOULDER.x, -SHOULDER.y, -SHOULDER.z), propMaterial());
  arm.position.copy(SHOULDER);
  return arm;
}

/**
 * How it throws a snowball, by seconds: how far it has turned to its target, how far it leans forward and to the side of
 * its arm, and how the arm is turned: down to the side, and forward. In between, it goes evenly from one to the next.
 */
const THROW: readonly [seconds: number, turned: number, lean: number, aside: number, down: number, forward: number][] = [
  [0, 0, 0, 0, 0, 0],
  // Down to the snow beside it, and a good handful of that.
  [0.45, 0.1, 0.02, 0.3, 1.7, 0.1],
  [0.7, 0.1, 0.05, 0.33, 1.8, 0.35],
  [0.95, 0.1, 0.02, 0.33, 1.8, -0.1],
  // Takes aim, all the way back.
  [1.5, 1, -0.16, 0.06, 0.05, -0.75],
  [1.85, 1, -0.22, 0.08, 0.05, -1],
  [2.14, 1, 0.24, -0.08, -0.25, 1.35],
  [2.5, 1, 0.12, -0.03, -0.1, 1.1],
  [3.3, 0, 0, 0, 0, 0],
];
/** When the ball is whole, and when it leaves the hand. */
const [PACKED_AT, RELEASE] = [0.95, 2.02];

/** Where it stands: this far back, and at most this far to the left. */
const [BACK, LEFT] = [-3.9, -10.9];
/** How much room it needs to the edge of the picture. */
const ROOM = 1.6;
/** Nearer to the table it would be in the way. */
const NEAREST = -9.2;

/** Which way it looks at rest, and how it leans in, as whatever stands at the edge of the picture seems to fall out of it. */
const [LOOKS, LEANS] = [0.62, -0.13];

export interface Snowman {
  mesh: Mesh;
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
  const mesh = new Mesh(merged([...makeBody(), ...makeHead()]), propMaterial());
  const arm = makeArm();
  mesh.add(arm);
  /** Seconds since it began to throw. Undefined while it only watches. */
  let throwing: number | undefined;
  /** How far it has to turn to its target. */
  let aim = 0;
  function pose(still = false): void {
    const next = throwing === undefined || still ? 0 : THROW.findIndex(([seconds]) => seconds > throwing!);
    const [to, from] = [THROW[Math.max(0, next)]!, THROW[Math.max(0, next - 1)]!];
    const share = next > 0 ? MathUtils.smoothstep(throwing!, from[0], to[0]) : 0;
    const [, turned, lean, aside, down, forward] = from.map((each, i) => MathUtils.lerp(each, to[i]!, share)) as [number, number, number, number, number, number];
    mesh.rotation.set(lean, LOOKS + aim * turned, LEANS * (1 - turned) - aside, 'ZYX');
    arm.rotation.set(forward, 0, -down);
  }
  function place(x: number): void {
    mesh.position.set(x, snowAt(x, BACK) - 0.04, BACK);
    pose();
    SNOWMAN.value.set(x, BACK);
  }
  place(LEFT);
  return {
    mesh,
    throwAt(target) {
      const turn = Math.atan2(target.x - mesh.position.x, target.z - mesh.position.z) - LOOKS;
      aim = MathUtils.euclideanModulo(turn + Math.PI, Math.PI * 2) - Math.PI;
      throwing = 0;
    },
    held() {
      if (throwing === undefined) return undefined;
      mesh.updateMatrix();
      arm.updateMatrix();
      const at = PALM.clone().applyMatrix4(arm.matrix).applyMatrix4(mesh.matrix);
      return { size: MathUtils.smoothstep(throwing, 0.5, PACKED_AT) * 1.15, at, thrown: throwing >= RELEASE };
    },
    meets(at) {
      const out = at.clone().sub(mesh.position);
      if (!mesh.visible || out.y > HEAD.up + HEAD.tall || Math.hypot(out.x, out.z) > (out.y > 1.2 ? HEAD.wide : BODY.wide)) return undefined;
      return out.setY(0.1).normalize();
    },
    update(delta, still) {
      if (throwing === undefined) return;
      throwing += delta;
      if (throwing >= THROW.at(-1)![0]) throwing = undefined;
      pose(still);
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
