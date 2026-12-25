import { AdditiveBlending, Color, DoubleSide, type Group, InstancedBufferAttribute, InstancedBufferGeometry, MathUtils, Mesh, MeshBasicNodeMaterial, type Node, PlaneGeometry, Vector3, Vector4 } from 'three/webgpu';
import { attribute, cameraPosition, cross, exp, float, mix, positionGeometry, positionWorld, smoothstep, step, uniform, uniformArray, uv, varying, vec2, vec3 } from 'three/tsl';
import type { Float, Vec2, Vec3 } from '../shared';
import { noise, seededRandom, time, UNREFLECTED } from '../shared';
import { beat, cheer, kick, PARTY, partyAge, power, TEMPO } from './beat';

/** A lamp that swings to and fro. Its light falls in a pool on the crowd. */
interface Mover {
  from: Vector3;
  /** Where on the floor it points at rest, and how far it swings. */
  to: [x: number, z: number];
  swing: [x: number, z: number];
  rate: number;
  phase: number;
  color: number;
}

/** The night's colors, which take turns. */
const PALETTES = [
  ['#ff1fa0', '#1fd8ff', '#7a2bff'],
  ['#2b5bff', '#ff2d6b', '#20ffc8'],
  ['#ff7a18', '#c724ff', '#2be0ff'],
  ['#35ff6b', '#7a2bff', '#ff2bd0'],
].map((colors) => colors.map((color) => new Color(color)));
/** How many beats a palette lasts, and how many it takes to change. */
const [LASTS, CHANGES] = [16, 2];

export const MOVERS: Mover[] = Array.from({ length: 10 }, (_, i) => {
  const side = i % 2 ? 1 : -1;
  const row = Math.floor(i / 2);
  return {
    from: new Vector3(side * [3.2, 6.4, 9.6, 10.5, 8.5][row]!, [8.6, 8.8, 9, 9.4, 9.6][row]!, [-12.4, -12.4, -12, -5.5, 0][row]!),
    to: [side * [2.5, 5, 9, 8, 9.5][row]!, [-7.5, -9, -7, -5, 0.5][row]!] as [number, number],
    swing: [[3, 3.4, 2.8, 2.4, 1.6][row]!, [1.6, 1.8, 2, 2, 2.4][row]!] as [number, number],
    rate: [0.25, 0.125, 0.25, 0.125, 0.125][row]!,
    phase: row * 1.3 + (side > 0 ? Math.PI : 0),
    color: (row + (side > 0 ? 1 : 0)) % 3,
  };
});

/** Where the lasers stand, high up beside the screen. */
export const LASER = new Vector3(9.6, 7.4, -15.3);

/** Each pool of light: its middle on the floor, its radius, and how bright it is. */
const pools = uniformArray(MOVERS.map(() => new Vector4(0, 0, 1, 0)), 'vec4');
const poolColors = uniformArray(MOVERS.map(() => new Color()), 'color');
/** The colors of the moment. */
const inks = [new Color(), new Color(), new Color()];
export const palette = uniformArray(inks, 'color');
export const ink = (i: number | Node<'int'>): Vec3 => palette.element(i as number) as unknown as Vec3;

/** The light of the moving lamps at a place in the crowd. */
export function wash(at: Vec2): Vec3 {
  let sum: Vec3 = vec3(0);
  MOVERS.forEach((_, i) => {
    const pool = pools.element(i) as unknown as ReturnType<typeof attribute<'vec4'>>;
    const away = at.sub(pool.xy).length().div(pool.z);
    sum = sum.add((poolColors.element(i) as unknown as Vec3).mul(exp(away.mul(away).mul(-1.6)).mul(pool.w)));
  });
  return sum;
}

/** The same on something that faces a way, so that it has a bright side and a dark one. */
export function washOn(point: Vec3, facing: Vec3): Vec3 {
  let sum: Vec3 = vec3(0);
  MOVERS.forEach(({ from }, i) => {
    const pool = pools.element(i) as unknown as ReturnType<typeof attribute<'vec4'>>;
    // The pool of light leans towards its lamp further up.
    const way = vec3(from.x, from.y, from.z).sub(point);
    const middle = pool.xy.add(vec2(from.x, from.z).sub(pool.xy).mul(point.y.div(from.y)));
    const away = point.xz.sub(middle).length().div(pool.z);
    const side = facing.dot(way.normalize()).mul(0.72).add(0.28).clamp(0, 1);
    sum = sum.add((poolColors.element(i) as unknown as Vec3).mul(exp(away.mul(away).mul(-1.4)).mul(pool.w).mul(side)));
  });
  return sum;
}

interface Ray {
  from: Vector3;
  to: Vector3;
  /** Half its width at both ends. */
  width: [number, number];
  ink: number;
  strength: number;
}

/** Light seen from the side, in the smoke. Each ray is a flat ribbon that turns to face the viewer. */
function makeRays(rays: Ray[], thin: boolean): { mesh: Mesh; update(): void } {
  const plane = new PlaneGeometry(2, 1, 1, thin ? 1 : 12).translate(0, 0.5, 0);
  const geometry = new InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setAttribute('uv', plane.getAttribute('uv'));
  geometry.instanceCount = rays.length;
  const fields = { aFrom: 3, aTo: 3, aLook: 4 } as const;
  const data = Object.fromEntries(
    Object.entries(fields).map(([name, size]) => {
      const values = new InstancedBufferAttribute(new Float32Array(rays.length * size), size);
      geometry.setAttribute(name, values);
      return [name, values];
    }),
  ) as Record<keyof typeof fields, InstancedBufferAttribute>;

  const [from, to] = [attribute('aFrom', 'vec3'), attribute('aTo', 'vec3')];
  const look = attribute('aLook', 'vec4');
  const along = positionGeometry.y;
  const middle = mix(from, to, along);
  const half = mix(look.x, look.y, along);
  const way = to.sub(from).normalize();
  const side = cross(way, cameraPosition.sub(middle)).normalize();
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  material.positionNode = middle.add(side.mul(positionGeometry.x.mul(half)));
  const color = varying(palette.element(look.z.toInt()) as unknown as Vec3);
  const strength = varying(look.w);
  const out = uv().x.sub(0.5).abs().mul(2);
  const down = uv().y;
  if (thin) {
    // It shows only where there is smoke.
    const smoke = noise(positionWorld.xy.mul(0.09).add(positionWorld.zx.mul(0.05)).add(time.mul(vec2(0.012, -0.02)))).r;
    material.colorNode = color.mul(1.5).add(0.12).mul(smoothstep(1, 0.1, out)).mul(strength).mul(smoothstep(0.3, 0.68, smoke).mul(1.1).add(0.08)).mul(smoothstep(1, 0.55, down)).mul(smoothstep(0, 0.09, down));
  } else {
    // Brightest along its middle, and weaker as it spreads.
    const body = exp(out.mul(out).mul(-3.4)).sub(0.0334).max(0);
    const smoke = noise(positionWorld.xy.mul(0.045).add(positionWorld.zx.mul(0.03)).add(time.mul(vec2(0.006, -0.011)))).r;
    const fade = smoothstep(0, 0.03, down).mul(0.75).add(0.25).mul(down.mul(2.1).add(0.35).reciprocal()).mul(smoothstep(1, 0.72, down));
    // Thin near the floor, or it would hide whoever dances in it. They are lit up instead.
    const low = smoothstep(2.2, 5.2, positionWorld.y).mul(0.9).add(0.1);
    material.colorNode = color.mul(body).mul(low).mul(smoothstep(0.2, 0.75, smoke).mul(1.2).add(0.25)).mul(fade).mul(strength);
  }
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  mesh.renderOrder = 2;
  return {
    mesh,
    update() {
      rays.forEach(({ from, to, width, ink, strength }, i) => {
        data.aFrom.setXYZ(i, from.x, from.y, from.z);
        data.aTo.setXYZ(i, to.x, to.y, to.z);
        data.aLook.setXYZW(i, width[0], width[1], ink, strength);
      });
      for (const each of Object.values(data)) each.needsUpdate = true;
    },
  };
}

export interface Lights {
  /** Call every frame with the count of beats and the seconds since the last. `still` keeps them steady. */
  update(beats: number, delta: number, still: boolean): void;
  /** All of them take these colors for a while, and grow ever brighter. */
  celebrate(colors: readonly string[]): void;
}

/** The color of a lamp for a suit: purer than on its cards, as light bleaches it. Even black gives a little. */
function lampColor(suit: string): Color {
  const color = new Color(suit);
  const strongest = Math.max(color.r, color.g, color.b, 0.02);
  const strength = 0.3 + 0.7 * Math.sqrt(strongest);
  const pure = (value: number): number => strength * (0.03 + 0.97 * (value / strongest) ** 1.35);
  return color.setRGB(pure(color.r), pure(color.g), pure(color.b));
}

/** Paper shot into the air from both ends of the stage when the lights are at their brightest. */
function makeConfetti(): Mesh {
  const COUNT = 420;
  const geometry = new InstancedBufferGeometry();
  const paper = new PlaneGeometry(0.2, 0.13);
  geometry.index = paper.index;
  geometry.setAttribute('position', paper.getAttribute('position'));
  geometry.instanceCount = COUNT;
  const random = seededRandom(31);
  const [from, speed, own] = [3, 3, 4].map((size) => new InstancedBufferAttribute(new Float32Array(COUNT * size), size)) as [InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute];
  for (let i = 0; i < COUNT; i++) {
    const side = i % 2 ? 1 : -1;
    from.setXYZ(i, side * 8.8, 1.8, -11.6);
    const out = random() ** 0.7;
    speed.setXYZ(i, -side * (0.5 + out * 9.5), 9 + random() * 9, (random() - 0.35) * 9);
    own.setXYZW(i, random(), random(), random(), random() * 0.5);
  }
  geometry.setAttribute('aFrom', from).setAttribute('aSpeed', speed).setAttribute('aOwn', own);
  const mine = attribute('aOwn', 'vec4');
  const age = partyAge.sub(PARTY.grown).mul(60 / TEMPO).sub(mine.w);
  const t = age.max(0);
  // Air stops it soon, and then it flutters down.
  const flown = t.mul(-1.7).exp().oneMinus().div(1.7);
  const flutter = t.mul(mine.x.mul(2).add(2.2)).add(mine.y.mul(6.3));
  const middle = attribute('aFrom', 'vec3').add(attribute('aSpeed', 'vec3').mul(flown)).add(vec3(flutter.sin().mul(0.3), t.mul(mine.z.mul(0.35).add(0.75)).negate(), flutter.cos().mul(0.2)));
  const [a, b] = [t.mul(mine.y.mul(5).add(4)).add(mine.x.mul(6)), t.mul(mine.x.mul(4).add(2))];
  const flat = positionGeometry;
  const tipped = vec3(flat.x, flat.y.mul(a.cos()), flat.y.mul(a.sin()));
  const turned = vec3(tipped.x.mul(b.cos()).add(tipped.z.mul(b.sin())), tipped.y, tipped.z.mul(b.cos()).sub(tipped.x.mul(b.sin())));
  const shown = step(0.001, age).mul(smoothstep(PARTY.end, PARTY.end - 3, partyAge));
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  material.positionNode = middle.max(vec3(-99, 0.02, -99)).add(turned.mul(shown));
  const color = varying(mix(palette.element(mine.x.mul(2.99).toInt()) as unknown as Vec3, vec3(0.9), step(0.72, mine.z)));
  material.colorNode = color.mul(varying(a.sin().abs()).mul(0.9).add(0.35));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  return mesh;
}

/** The lamps on the trusses, with their beams, and the lasers over the stage. */
export function makeLights(group: Group): Lights {
  const beams: Ray[] = MOVERS.map(({ from, color }) => ({ from, to: new Vector3(), width: [0.2, 1.25], ink: color, strength: 1 }));
  // Behind the DJ, shining up and out over the crowd.
  const FAN = 8;
  const fan: Ray[] = Array.from({ length: FAN }, (_, i) => {
    const x = ((i + 0.5) / FAN) * 2 - 1;
    return { from: new Vector3(x * 8.5, 2.09, -16.4), to: new Vector3(), width: [0.09, 0.8], ink: 0, strength: 1 };
  });
  const random = seededRandom(8);
  const LASERS = 7;
  const lasers: Ray[] = [-1, 1].flatMap((side) =>
    Array.from({ length: LASERS }, () => ({ from: LASER.clone().setX(side * LASER.x), to: new Vector3(), width: [0.016, 0.03] as [number, number], ink: 2, strength: 0.6 + random() * 0.25 })),
  );
  const drawn = [makeRays([...beams, ...fan], false), makeRays(lasers, true)];
  group.add(...drawn.map(({ mesh }) => mesh), makeConfetti());

  let party: Color[] = [];
  let age: number = PARTY.end;
  /** The confetti's own count, as it falls to the floor whatever else is completed. */
  let flown: number = PARTY.end;
  const wanted = new Color();

  return {
    celebrate(colors) {
      party = colors.map(lampColor);
      // One that is under way goes on, and starts its brightest part again.
      age = age < PARTY.over ? Math.min(age, PARTY.grown) : 0;
      if (flown > PARTY.over) flown = age;
    },
    update(beats, delta, still) {
      age = Math.min(PARTY.end, age + (delta * TEMPO) / 60);
      flown = Math.min(PARTY.end, flown + (delta * TEMPO) / 60);
      // Nothing flies about for someone who prefers reduced motion.
      partyAge.value = still && flown < PARTY.end ? Math.min(flown, PARTY.grown) : flown;
      const { grown, over, end } = PARTY;
      const partying = age < end - 4;
      // First they sink a little, which makes more of what follows.
      const sunk = 1 - 0.5 * MathUtils.smoothstep(age, 0, 1.5);
      const growing = age < grown ? sunk + 1.7 * (age / grown) ** 2.2 : MathUtils.lerp(2.5, 1, MathUtils.smoothstep(age, over, end));
      cheer.value = still ? 0 : MathUtils.smoothstep(age, grown - 0.6, grown) * (1 - MathUtils.smoothstep(age, over, over + 1));
      const screen = age < end ? MathUtils.smoothstep(age, 0, 1) * (1 - MathUtils.smoothstep(age, over + 2, end)) : 0;
      onScreen.value = screen;

      const at = beats / LASTS;
      const [now, next] = [PALETTES[Math.floor(at) % PALETTES.length]!, PALETTES[(Math.floor(at) + 1) % PALETTES.length]!];
      const change = Math.max(0, (beats % LASTS) - (LASTS - CHANGES)) / CHANGES;
      inks.forEach((color, i) => {
        // More colors than kinds of lamps take turns, a new one every other beat.
        if (partying) wanted.copy(party[(i + (party.length > inks.length && !still ? Math.floor(beats / 2) : 0)) % party.length]!);
        else wanted.copy(now[i]!).lerp(next[i]!, change);
        color.lerp(wanted, 1 - Math.exp(-delta * 5));
      });
      const pulse = still ? 0.5 : Math.exp(-(beats % 1) * 2.6);
      power.value = growing;
      MOVERS.forEach(({ to, swing, rate, phase, color }, i) => {
        const turn = beats * rate * Math.PI + phase;
        const x = to[0] + Math.sin(turn) * swing[0];
        const z = to[1] + Math.cos(turn * 2 + phase) * swing[1];
        const strength = (0.75 + 0.45 * pulse) * growing;
        beams[i]!.to.set(x, 0, z);
        // In a single color, wide beams would run together.
        beams[i]!.strength = strength * (0.85 - 0.26 * screen);
        (pools.array[i] as Vector4).set(x, z, 1.75 + 0.5 * cheer.value, strength * (1 + 0.35 * cheer.value));
        (poolColors.array[i] as Color).copy(inks[color]!);
      });
      fan.forEach((ray, i) => {
        const x = ((i + 0.5) / FAN) * 2 - 1;
        const open = 0.75 + 0.35 * Math.sin((beats / 8) * Math.PI);
        const lift = Math.sin((beats / 4) * Math.PI + i * 0.8) * 0.16;
        ray.to.copy(ray.from).add(new Vector3(x * open, 0.62 + lift, 0.55).normalize().multiplyScalar(13));
        // They chase each other outwards, and join in one by one as the lights grow.
        const chase = 0.25 + 0.75 * (still ? 0.5 : Math.max(0, 1 - ((beats * 2 + Math.abs(i - 3.5)) % 4) / 2.4));
        const joined = MathUtils.smoothstep(age, Math.abs(i - 3.5) * 1.8, Math.abs(i - 3.5) * 1.8 + 1.5);
        ray.strength = MathUtils.lerp(chase, (0.75 + 0.35 * pulse) * growing * joined, screen);
        ray.ink = i % 2;
      });
      lasers.forEach((ray, i) => {
        const side = i < LASERS ? -1 : 1;
        const spread = ((i % LASERS) / (LASERS - 1)) * 2 - 1;
        // They cross behind the DJ, never over the cards.
        const sweep = Math.sin((beats / 8) * Math.PI + side) * 0.14;
        const width = 0.2 + 0.12 * Math.sin((beats / 16) * Math.PI);
        ray.to.copy(ray.from).add(new Vector3(-side, -0.12 + spread * width + sweep, 0.015 * spread).normalize().multiplyScalar(26));
      });
      for (const each of drawn) each.update();
    },
  };
}

/** How much of the screen shows the celebration. */
export const onScreen = uniform(0);

/** How much of the light from the stage reaches a point: less further off. */
export const fromStage = (at: Vec3): Float => float(1).div(at.z.add(14).max(0).mul(0.085).add(1)).mul(kick.mul(0.35).add(0.75)).mul(power);

/** The thin smoke between the viewer and something, lit by the stage: mixes it in with distance. */
export function inSmoke(color: Vec3, point: Vec3): Vec3 {
  const far = cameraPosition.sub(point).length();
  const thick = smoothstep(9, 40, far).mul(0.62);
  const curls = noise(point.xy.mul(0.05).add(time.mul(vec2(0.01, 0.004)))).r;
  const glow = mix(ink(2), ink(0), beat.mul(Math.PI / 16).sin().mul(0.5).add(0.5)).mul(0.05).add(vec3(0.006, 0.005, 0.016));
  return mix(color, glow.mul(curls.mul(1.2).add(0.4)), thick);
}
