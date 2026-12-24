import {
  AdditiveBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { attribute, cameraPosition, exp, float, mix, normalize, positionGeometry, positionWorld, smoothstep, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Landing } from '../setting';
import { type Float, noise, UNREFLECTED, type Vec3 } from '../shared';

/** A position, then the seconds until it appears. */
export type From = [x: number, y: number, z: number, birth: number];
/** A velocity, then the seconds it lasts. */
export type Move = [x: number, y: number, z: number, life: number];

/** Particles drawn in one go. Each follows from its age alone, so the GPU works out all the movement. */
export interface Particles<Look extends number[]> {
  mesh: Mesh;
  set(i: number, from: From, move: Move, look: Look): void;
  /** Puts out all, and from now on draws only the first few. */
  reset(count: number): void;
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
    reset(drawn) {
      geometry.instanceCount = drawn;
      for (const part of parts) {
        part.set(new Float32Array(count * 4));
        part.needsUpdate = true;
      }
    },
  };
}

/** How old each particle is, in seconds, on a clock that they share. */
const ageOn = (clock: Float): Float => clock.sub(aFrom.w);
/** 1 while a particle lasts, and otherwise 0, which makes it too small to see. */
const isAlive = (age: Float): Float => age.greaterThan(0).and(age.lessThan(aMove.w)).select(float(1), float(0));

/** Glowing streaks that fall in an arc from a point. Look: color and width. Over a deck, they skip on it once and go out there. */
function makeStreaks(count: number, age: Float, origin: Vec3, strength: Float, deck?: Landing['deck']) {
  const [drag, fall] = [1.6, 3];
  const at = (t: Float): Vec3 => {
    const free = origin.add(aFrom.xyz).add(aMove.xyz.mul(strength).mul(exp(t.mul(-drag)).oneMinus().div(drag))).sub(vec3(0, t.mul(t).mul(fall), 0));
    if (!deck) return free;
    // Close enough to when it meets the deck, taking the way down as a plain fall.
    const rise = aMove.y.mul(0.62);
    const down = rise.add(rise.mul(rise).add(aFrom.y.mul(fall * 4)).sqrt()).div(fall * 2);
    const since = t.sub(down);
    const hop = since.mul(down.mul(fall * 2).sub(rise).mul(0.36)).sub(since.mul(since).mul(fall)).max(0).add(0.03);
    const flying = aFrom.y.add(rise.mul(t)).sub(t.mul(t).mul(fall)).max(0.03);
    const over = free.x.greaterThan(deck.left).and(free.x.lessThan(deck.right)).and(free.z.greaterThan(deck.back));
    return vec3(free.x, since.lessThan(0).select(flying, over.select(hop, since.mul(-4))), free.z);
  };
  const tail = positionGeometry.x.mul(0.5).add(0.5);
  const here = at(age.sub(tail.mul(0.05)).max(0));
  const toCamera = cameraPosition.sub(here);
  const side = normalize(at(age.add(0.02)).sub(here).cross(toCamera).add(vec3(0.00001, 0, 0)));
  // Never much thinner than a pixel, and a dot when it lies still.
  const width = aLook.w.max(toCamera.length().mul(0.0011));
  const dot = vec3(0, deck ? positionGeometry.x : 0, 0);
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  material.positionNode = here.add(side.mul(positionGeometry.y).add(dot).mul(width).mul(isAlive(age)));
  const spent = age.div(aMove.w).clamp(0, 1);
  const cooling = deck ? mix(vec3(1), vec3(1, 0.42, 0.16), varying(spent)) : vec3(1);
  const fade = varying(spent.oneMinus().sqrt().mul(tail.oneMinus()));
  material.colorNode = varying(aLook.xyz).mul(cooling).mul(fade).mul(varying(positionGeometry.y).abs().oneMinus()).mul(2.2);
  return makeParticles<[r: number, g: number, b: number, width: number]>(count, material);
}

/** Sparks or drops thrown out once, from where each is born. */
export const makeSpray = (count: number, clock: Float, deck?: Landing['deck']) => makeStreaks(count, ageOn(clock), vec3(0), float(1), deck);

/** A fountain that never stops: each spark is born again as soon as a round is over. Its births run from 0 to 1. */
export const makeFountain = (count: number, clock: Float, origin: Vec3, strength: Float) =>
  makeStreaks(count, clock.add(aFrom.w).fract().mul(aMove.w), origin, strength);

/** Rings that spread over the water where something fell in. From: position and birth. Move: size, strength and life. */
export function makeRipples(count: number, clock: Float) {
  const spent = ageOn(clock).div(aMove.w).clamp(0, 1);
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const size = aMove.x.mul(spent.sqrt().mul(0.9).add(0.1)).mul(isAlive(ageOn(clock)));
  material.positionNode = aFrom.xyz.add(vec3(positionGeometry.x, 0, positionGeometry.y.negate()).mul(size));
  const reach = varying(positionGeometry.xy).length();
  const old = varying(spent);
  const waves = reach.mul(17).sub(old.mul(6)).sin().mul(0.5).add(0.5).pow(4).mul(smoothstep(1, 0.7, reach)).mul(smoothstep(0.05, 0.3, reach));
  material.colorNode = vec3(0.22, 0.3, 0.4).mul(waves).mul(old.oneMinus().pow(1.5)).mul(varying(aMove.y));
  return makeParticles<[]>(count, material);
}

export interface Blaze {
  /** The middle of the fire, and how brightly it lights the smoke from within. */
  core: Vec3;
  glow: Float;
  /** How clear the air is at a point, from 0 to 1. Smoke thins out where it meets something, which would cut it off sharply. */
  clear: Float;
}

/**
 * Smoke, lit from the lamp overhead, and fire. Look: radius, heat (1 starts as a fireball), paleness and seed.
 *
 * Every puff takes its lumps from the same cloud in the air around it, so that they run together
 * into one mass instead of showing as separate balls.
 */
export function makePuffs(count: number, clock: Float, blaze?: Blaze) {
  const age = ageOn(clock).max(0);
  const spent = age.div(aMove.w).clamp(0, 1);
  // Thrown out fast, soon slowed by the air, then rolling up and away on the breeze. Hot ones climb faster.
  const climb = aLook.y.mul(0.55).add(0.32);
  const here = aFrom.xyz.add(aMove.xyz.mul(exp(age.mul(-4)).oneMinus().div(4))).add(vec3(0.16, climb, -0.04).mul(age));
  const radius = aLook.x.mul(exp(age.mul(-7)).mul(0.75).oneMinus().add(spent.mul(0.7))).mul(isAlive(ageOn(clock)));
  const toCamera = normalize(cameraPosition.sub(here));
  const right = normalize(vec3(0, 1, 0).cross(toCamera));
  const up = toCamera.cross(right);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = here.add(right.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(radius));

  const [old, life] = [varying(age), varying(spent)];
  const at = varying(positionGeometry.xy);
  const reach = at.length();
  const p = positionWorld;
  const air = vec2(p.x.sub(p.z.mul(0.3)), p.y.add(p.z.mul(0.5)).sub(old.mul(0.5))).mul(0.1).add(varying(aLook.w).mul(0.05));
  const large = noise(air);
  const small = noise(air.mul(2.9).add(large.gb.mul(0.035)).add(vec2(0, old.mul(-0.03))));
  const lumps = large.r.mul(0.62).add(small.r.mul(0.38)).sub(0.5);
  const body = smoothstep(1, 0.05, reach).add(lumps.mul(2.3)).sub(life.mul(life).mul(0.75));
  const density = smoothstep(0.12, 0.72, body).mul(smoothstep(1, 0.75, reach)).mul(smoothstep(1, 0.4, life));

  const facing = normalize(vec3(at.mul(0.55).sub(large.gb.mul(0.42)).sub(small.gb.mul(0.34)), 0.62));
  const lamp = facing.dot(vec3(-0.29, 0.78, 0.55)).mul(0.5).add(0.5).clamp(0, 1).pow(1.6);
  const soot = mix(vec3(0.012, 0.011, 0.014), vec3(0.2, 0.155, 0.135), lamp).mul(varying(aLook.z).mul(1.5).add(0.75));
  if (blaze) {
    const heat = varying(aLook.y);
    const toCore = varying(vec2(blaze.core.sub(here).dot(right), blaze.core.sub(here).dot(up)));
    const inside = facing.xy.dot(toCore.div(toCore.length().add(0.4))).mul(0.6).add(0.5).clamp(0, 1).mul(exp(toCore.length().mul(-0.42))).mul(blaze.glow);
    // Hottest at its core, breaking up into dark soot from the outside.
    const warmth = heat.mul(exp(old.mul(-1.9)).mul(1.5)).add(lumps.mul(1.5)).sub(reach.mul(0.42)).mul(smoothstep(0, 0.22, heat.mul(exp(old.mul(-1.6)))));
    const flame = mix(mix(vec3(0.34, 0.022, 0.004), vec3(1.25, 0.27, 0.025), smoothstep(0.1, 0.42, warmth)), vec3(1.6, 1.02, 0.42), smoothstep(0.45, 0.95, warmth));
    const thick = mix(0.6, 0.95, smoothstep(0, 0.3, heat));
    material.colorNode = vec4(mix(soot.add(vec3(1.5, 0.42, 0.08).mul(inside)), flame, smoothstep(0.03, 0.3, warmth)), density.mul(thick).mul(blaze.clear));
  } else material.colorNode = vec4(soot, density.mul(0.6));
  return makeParticles<[radius: number, heat: number, paleness: number, seed: number]>(count, material);
}
