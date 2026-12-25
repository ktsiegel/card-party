import { AdditiveBlending, Color, type Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4 } from 'three/webgpu';
import { attribute, cameraPosition, cross, exp, float, mix, positionGeometry, positionWorld, smoothstep, uniformArray, uv, varying, vec2, vec3 } from 'three/tsl';
import type { Float, Vec2, Vec3 } from '../shared';
import { noise, seededRandom, time, UNREFLECTED } from '../shared';
import { beat, kick } from './beat';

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

const MOVERS: Mover[] = Array.from({ length: 10 }, (_, i) => {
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

/** Each pool of light: its middle on the floor, its radius, and how bright it is. */
const pools = uniformArray(MOVERS.map(() => new Vector4(0, 0, 1, 0)), 'vec4');
const poolColors = uniformArray(MOVERS.map(() => new Color()), 'color');
/** The colors of the moment. */
const inks = [new Color(), new Color(), new Color()];
export const palette = uniformArray(inks, 'color');
export const ink = (i: number): Vec3 => palette.element(i) as unknown as Vec3;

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
    material.colorNode = color.mul(1.6).add(0.25).mul(smoothstep(1, 0.1, out)).mul(strength).mul(down.mul(0.75).oneMinus());
  } else {
    // Brightest along its middle, and weaker as it spreads.
    const body = exp(out.mul(out).mul(-3.4)).sub(0.0334).max(0);
    const smoke = noise(positionWorld.xy.mul(0.045).add(positionWorld.zx.mul(0.03)).add(time.mul(vec2(0.006, -0.011)))).r;
    const fade = down.mul(2.1).add(0.35).reciprocal().mul(smoothstep(1, 0.72, down));
    material.colorNode = color.mul(body).mul(smoothstep(0.2, 0.75, smoke).mul(1.2).add(0.25)).mul(fade).mul(strength);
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
  /** Call every frame with the count of beats. `still` keeps them steady. */
  update(beats: number, still: boolean): void;
}

/** The lamps on the trusses, with their beams, and the lasers over the stage. */
export function makeLights(group: Group): Lights {
  const beams: Ray[] = MOVERS.map(({ from, color }) => ({ from, to: new Vector3(), width: [0.1, 1.25], ink: color, strength: 1 }));
  // Behind the DJ, shining up and out over the crowd.
  const FAN = 8;
  const fan: Ray[] = Array.from({ length: FAN }, (_, i) => {
    const x = ((i + 0.5) / FAN) * 2 - 1;
    return { from: new Vector3(x * 8.5, 2.3, -16.4), to: new Vector3(), width: [0.09, 0.8], ink: 0, strength: 1 };
  });
  const random = seededRandom(8);
  const LASERS = 9;
  const lasers: Ray[] = [-1, 1].flatMap((side) =>
    Array.from({ length: LASERS }, () => ({ from: new Vector3(side * 7.6, 6.9, -13), to: new Vector3(), width: [0.012, 0.035] as [number, number], ink: 2, strength: 0.8 + random() * 0.3 })),
  );
  const drawn = [makeRays([...beams, ...fan], false), makeRays(lasers, true)];
  group.add(...drawn.map(({ mesh }) => mesh));

  return {
    update(beats, still) {
      const at = beats / LASTS;
      const [now, next] = [PALETTES[Math.floor(at) % PALETTES.length]!, PALETTES[(Math.floor(at) + 1) % PALETTES.length]!];
      const change = Math.max(0, (beats % LASTS) - (LASTS - CHANGES)) / CHANGES;
      inks.forEach((color, i) => color.copy(now[i]!).lerp(next[i]!, change));
      const pulse = still ? 0.5 : Math.exp(-(beats % 1) * 2.6);
      MOVERS.forEach(({ to, swing, rate, phase, color }, i) => {
        const turn = beats * rate * Math.PI * 2 * 0.5 + phase;
        const x = to[0] + Math.sin(turn) * swing[0];
        const z = to[1] + Math.cos(turn * 2 + phase) * swing[1];
        const strength = 0.75 + 0.45 * pulse;
        beams[i]!.to.set(x, 0, z);
        beams[i]!.strength = strength;
        (pools.array[i] as Vector4).set(x, z, 1.75, strength);
        (poolColors.array[i] as Color).copy(inks[color]!);
      });
      fan.forEach((ray, i) => {
        const x = ((i + 0.5) / FAN) * 2 - 1;
        const open = 0.75 + 0.35 * Math.sin((beats / 8) * Math.PI);
        const lift = Math.sin((beats / 4) * Math.PI + i * 0.8) * 0.16;
        ray.to.copy(ray.from).add(new Vector3(x * open, 0.62 + lift, 0.55).normalize().multiplyScalar(13));
        // They chase each other outwards.
        ray.strength = 0.25 + 0.75 * (still ? 0.5 : Math.max(0, 1 - ((beats * 2 + Math.abs(i - 3.5)) % 4) / 2.4));
        ray.ink = i % 2;
      });
      lasers.forEach((ray, i) => {
        const side = i < LASERS ? -1 : 1;
        const spread = ((i % LASERS) / (LASERS - 1)) * 2 - 1;
        // They cross over the front of the stage, never over the cards.
        const sweep = Math.sin((beats / 8) * Math.PI + side) * 0.14;
        const width = 0.2 + 0.12 * Math.sin((beats / 16) * Math.PI);
        ray.to.copy(ray.from).add(new Vector3(-side, -0.12 + spread * width + sweep, 0.12 + 0.1 * spread).normalize().multiplyScalar(22));
      });
      for (const each of drawn) each.update();
    },
  };
}

/** How much of the light from the stage reaches a point: less further off. */
export const fromStage = (at: Vec3): Float => float(1).div(at.z.add(14).max(0).mul(0.085).add(1)).mul(kick.mul(0.35).add(0.75));

/** The thin smoke between the viewer and something, lit by the stage: mixes it in with distance. */
export function inSmoke(color: Vec3, point: Vec3): Vec3 {
  const far = cameraPosition.sub(point).length();
  const thick = smoothstep(9, 40, far).mul(0.62);
  const curls = noise(point.xy.mul(0.05).add(time.mul(vec2(0.01, 0.004)))).r;
  const glow = mix(ink(2), ink(0), beat.mul(Math.PI / 16).sin().mul(0.5).add(0.5)).mul(0.1).add(vec3(0.012, 0.01, 0.03));
  return mix(color, glow.mul(curls.mul(1.2).add(0.4)), thick);
}
