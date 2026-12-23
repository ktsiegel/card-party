import {
  AdditiveBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { attribute, cameraPosition, exp, float, mix, normalize, positionGeometry, positionWorld, smoothstep, varying, vec2, vec3, vec4 } from 'three/tsl';
import { type Float, noise, UNREFLECTED, type Vec3 } from '../shared';

/** A position, then the seconds until it appears. */
export type From = [x: number, y: number, z: number, birth: number];
/** A velocity, then the seconds it lasts. */
export type Move = [x: number, y: number, z: number, life: number];

/** Particles drawn in one go. Each follows from its age alone, so the GPU works out all the movement. */
export interface Particles<Look extends number[]> {
  mesh: Mesh;
  set(i: number, from: From, move: Move, look: Look): void;
}

const [aFrom, aMove, aLook] = [attribute('aFrom', 'vec4'), attribute('aMove', 'vec4'), attribute('aLook', 'vec4')];

/** Copies of one square, which the material shapes and moves. */
function makeParticles<Look extends number[]>(count: number, material: MeshBasicNodeMaterial): Particles<Look> {
  const square = new PlaneGeometry(2, 2);
  const geometry = new InstancedBufferGeometry();
  geometry.index = square.index;
  geometry.setAttribute('position', square.getAttribute('position'));
  geometry.instanceCount = count;
  const parts = ['aFrom', 'aMove', 'aLook'].map((name) => {
    const part = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    geometry.setAttribute(name, part);
    return part;
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  return {
    mesh,
    set: (i, ...values) =>
      parts.forEach((part, p) => {
        part.set(values[p]!, i * 4);
        part.needsUpdate = true;
      }),
  };
}

/** How old each particle is, in seconds, on a clock that they share. */
const ageOn = (clock: Float): Float => clock.sub(aFrom.w);
/** 1 while a particle lasts, and otherwise 0, which makes it too small to see. */
const isAlive = (age: Float): Float => age.greaterThan(0).and(age.lessThan(aMove.w)).select(float(1), float(0));

/** Glowing streaks that fall in an arc from a point. Look: color and width. */
function makeSparks(count: number, age: Float, origin: Vec3, strength: Float) {
  const [drag, fall] = [1.6, 3];
  const at = (t: Float): Vec3 =>
    origin.add(aFrom.xyz).add(aMove.xyz.mul(strength).mul(exp(t.mul(-drag)).oneMinus().div(drag))).sub(vec3(0, t.mul(t).mul(fall), 0));
  const tail = positionGeometry.x.mul(0.5).add(0.5);
  const here = at(age.sub(tail.mul(0.05)).max(0));
  const toCamera = cameraPosition.sub(here);
  const side = normalize(at(age.add(0.02)).sub(here).cross(toCamera).add(vec3(0.00001, 0, 0)));
  // Never much thinner than a pixel.
  const width = aLook.w.max(toCamera.length().mul(0.0011));
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  material.positionNode = here.add(side.mul(positionGeometry.y).mul(width).mul(isAlive(age)));
  const fade = varying(age.div(aMove.w).clamp(0, 1).oneMinus().sqrt().mul(tail.oneMinus()));
  material.colorNode = varying(aLook.xyz).mul(fade).mul(varying(positionGeometry.y).abs().oneMinus()).mul(2.2);
  return makeParticles<[r: number, g: number, b: number, width: number]>(count, material);
}

/** A fountain that never stops: each spark is born again as soon as a round is over. Its births run from 0 to 1. */
export const makeFountain = (count: number, clock: Float, origin: Vec3, strength: Float) =>
  makeSparks(count, clock.add(aFrom.w).fract().mul(aMove.w), origin, strength);

/**
 * Smoke, lit from the lamp overhead. Look: radius, paleness and seed.
 *
 * Every puff takes its lumps from the same cloud in the air around it, so that they run together
 * into one mass instead of showing as separate balls.
 */
export function makeSmoke(count: number, clock: Float) {
  const age = ageOn(clock).max(0);
  const spent = age.div(aMove.w).clamp(0, 1);
  // Thrown out fast, soon slowed by the air, then rolling up and away on the breeze.
  const here = aFrom.xyz.add(aMove.xyz.mul(exp(age.mul(-4)).oneMinus().div(4))).add(vec3(0.16, 0.32, -0.04).mul(age));
  const radius = aLook.x.mul(exp(age.mul(-7)).mul(0.75).oneMinus().add(spent.mul(0.7))).mul(isAlive(ageOn(clock)));
  const toCamera = normalize(cameraPosition.sub(here));
  const right = normalize(vec3(0, 1, 0).cross(toCamera));
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = here.add(right.mul(positionGeometry.x).add(toCamera.cross(right).mul(positionGeometry.y)).mul(radius));

  const [old, life] = [varying(age), varying(spent)];
  const at = varying(positionGeometry.xy);
  const reach = at.length();
  const p = positionWorld;
  const air = vec2(p.x.sub(p.z.mul(0.3)), p.y.add(p.z.mul(0.5)).sub(old.mul(0.5))).mul(0.1).add(varying(aLook.z).mul(0.05));
  const large = noise(air);
  const small = noise(air.mul(2.9).add(large.gb.mul(0.035)).add(vec2(0, old.mul(-0.03))));
  const lumps = large.r.mul(0.62).add(small.r.mul(0.38)).sub(0.5);
  const body = smoothstep(1, 0.05, reach).add(lumps.mul(2.3)).sub(life.mul(life).mul(0.75));
  const density = smoothstep(0.12, 0.72, body).mul(smoothstep(1, 0.75, reach)).mul(smoothstep(1, 0.4, life));

  const facing = normalize(vec3(at.mul(0.55).sub(large.gb.mul(0.42)).sub(small.gb.mul(0.34)), 0.62));
  const lamp = facing.dot(vec3(-0.29, 0.78, 0.55)).mul(0.5).add(0.5).clamp(0, 1).pow(1.6);
  const soot = mix(vec3(0.012, 0.011, 0.014), vec3(0.2, 0.155, 0.135), lamp).mul(varying(aLook.y).mul(1.5).add(0.75));
  material.colorNode = vec4(soot, density.mul(0.6));
  return makeParticles<[radius: number, paleness: number, seed: number]>(count, material);
}
