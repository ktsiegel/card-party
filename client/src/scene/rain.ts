import { AdditiveBlending, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, MathUtils, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 } from 'three/webgpu';
import { attribute, cameraPosition, float, mix, positionGeometry, smoothstep, uniform, varying, vec3 } from 'three/tsl';
import { makeQuiet } from '../shaders';
import { Clay } from './animals/clay';
import { felt } from './animals/material';
import { MOVES } from './animals/moves';
import type { GameScene } from './scene';
import { TABLE_TOP } from './setting';
import { seededRandom, UNREFLECTED } from './shared';

/** Seconds that it rains: as long as an animal cries. */
export const POURS = MOVES.sob.end;
/** Seconds for the cloud to puff up before the first drop falls, and to shrink away after the last. */
const [COMES, GOES] = [0.35, 0.45];
/** The moment that is shown, standing still, to someone who prefers reduced motion. */
const STILL_AGE = COMES + 1;
/** Drops in the air at once at the highest quality, each with its splash. */
const DROPS = 130;
/** Seconds from one drop to the next in its place, for a splash, and how fast drops fall. */
const [ROUND, SPLASH, SPEED] = [0.72, 0.24, 5.2];
/** How far the cloud's middle is above the table, and how much bigger than its clay it is. */
const [HEIGHT, SIZE] = [1.95, 1.08];
/** How far from its middle drops fall, across and in depth, in its own size. */
const REACH = { x: 0.88, z: 0.42 };
/** So small that none of it shows, but it is still drawn. */
const TINY = 1e-4;
/** Frames without a new shader before this has its own made. More than all that comes before a game waits for. */
const IDLE = 12;

/** Of the same clay as the animals, with a dark belly full of rain. */
function makeCloud(): Mesh {
  const clay = new Clay({ color: '#7f8ea8', roughness: 1, glow: 0.1 }, [
    [[0, 0, 0], [0.6, 0.3, 0.36]],
    [[-0.24, 0.34, 0], [0.33, 0.34, 0.32]],
    [[0.32, 0.25, 0.02], [0.27, 0.27, 0.28]],
    [[-0.72, 0.02, 0.02], [0.27, 0.23, 0.27]],
    [[0.74, -0.01, 0], [0.26, 0.21, 0.26]],
    [[-0.38, -0.02, 0.3], [0.26, 0.23, 0.22]],
    [[0.14, 0, 0.34], [0.27, 0.25, 0.22]],
    [[0.52, -0.04, 0.24], [0.21, 0.19, 0.2]],
  ], [['#3b4660', [0, -0.42, 0], [1.3, 0.42, 0.9]]]);
  const cloud = new Mesh(clay.mesh(72), felt);
  cloud.layers.set(UNREFLECTED);
  return cloud;
}

export interface Rain {
  /** A cloud comes and rains on the middle of the table, or on what is under it once that is `gone`. If it rains already, it goes on for as long again. `long` is for tears that last twice as long. */
  pour(gone: boolean, long?: boolean): void;
  /** Ends it at once, as for a new game. */
  stop(): void;
}

export function makeRain({ effects, setting, onFrame }: Pick<GameScene, 'effects' | 'setting' | 'onFrame'>): Rain {
  const cloud = makeCloud();
  /** Seconds since the cloud came, the same as the picture shows them, and when the last drop falls. */
  const [clock, last] = [uniform(0), uniform(0)];
  const middle = uniform(new Vector3(0, TABLE_TOP + HEIGHT, 0));
  const ground = uniform(TABLE_TOP);

  // Everything follows from the clock, so nothing is stored between frames.
  const drop = attribute('aDrop', 'vec4');
  const turns = clock.div(ROUND).add(drop.z);
  const born = turns.floor().sub(drop.z).mul(ROUND);
  const since = clock.sub(born);
  // Falls somewhere else each time.
  const angle = drop.y.add(turns.floor().mul(2.4));
  const from = middle.add(vec3(angle.cos().mul(drop.x).mul(REACH.x * SIZE), 0, angle.sin().mul(drop.x).mul(REACH.z * SIZE)));
  const falls = middle.y.sub(ground).div(SPEED);
  const splash = since.sub(falls).div(SPLASH);
  const alive = born.greaterThan(COMES).and(born.lessThan(last)).select(float(1), float(0));

  const { x: across, y: along } = positionGeometry;
  const head = middle.y.sub(since.mul(SPEED));
  const height = head.add(along.mul(0.5).add(0.5).mul(0.42)).clamp(ground, middle.y);
  const here = vec3(from.x, height, from.z);
  const toCamera = cameraPosition.sub(here);
  const side = vec3(toCamera.z, 0, toCamera.x.negate()).normalize();
  // Never thinner than about a pixel, or it would flicker.
  const width = toCamera.length().mul(0.0013).max(0.02);
  const streak = here.add(side.mul(across.mul(width).mul(alive)));
  const wide = splash.clamp(0, 1).sqrt().mul(0.13).mul(alive).mul(splash.greaterThan(0).and(splash.lessThan(1)).select(float(1), float(0)));
  const ring = vec3(from.x, ground.add(0.03), from.z).add(vec3(across, 0, along.negate()).mul(wide));

  const splashes = drop.w.greaterThan(0.5);
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
  material.positionNode = splashes.select(ring, streak);
  const at = varying(positionGeometry.xy);
  const out = at.length();
  const line = at.x.abs().oneMinus().mul(smoothstep(1, -0.6, at.y));
  const circle = smoothstep(0.5, 0.8, out).mul(smoothstep(1, 0.85, out)).mul(varying(splash.clamp(0, 1)).oneMinus()).mul(0.4);
  material.colorNode = vec3(0.6, 0.85, 1.25).mul(mix(line, circle, varying(drop.w)));

  const square = new PlaneGeometry(2, 2);
  const geometry = new InstancedBufferGeometry();
  // Endless until set, which WebGPU refuses to draw, and it is drawn before the first rain to make its shaders.
  geometry.instanceCount = 2 * DROPS;
  geometry.index = square.index;
  geometry.setAttribute('position', square.getAttribute('position'));
  const random = seededRandom(12);
  const drops = Array.from({ length: DROPS }, () => [Math.sqrt(random()), random() * 6.28, random()]);
  // Each next to its splash, as lower qualities draw only the first ones.
  geometry.setAttribute('aDrop', new InstancedBufferAttribute(new Float32Array(drops.flatMap((each) => [...each, 0, ...each, 1])), 4));
  // Endless until it is set, which WebGPU refuses to draw: the picture then stays black.
  geometry.instanceCount = 2 * DROPS;
  const water = new Mesh(geometry, material);
  water.frustumCulled = false;
  water.layers.set(UNREFLECTED);
  effects.add(cloud, water);

  /** Seconds since the cloud came, which go on when the clock stands still for reduced motion. Undefined while there is none. */
  let age: number | undefined;
  // Has the shaders made before they are needed, but after everything that the game can't start without.
  let cold: (() => boolean) | undefined = makeQuiet(IDLE);
  let warm: (() => boolean) | undefined;

  onFrame(({ delta, seconds, still, quality }) => {
    if (cold?.()) [cold, warm] = [undefined, makeQuiet(3)];
    else if (warm?.()) warm = undefined;
    if (age !== undefined && (age += delta) > last.value + GOES) age = undefined;
    cloud.visible = water.visible = age !== undefined || !!warm;
    cloud.scale.setScalar(TINY);
    clock.value = 0;
    if (age === undefined) return !!warm;
    geometry.instanceCount = 2 * Math.round(DROPS * quality.particles);
    clock.value = still ? STILL_AGE : age;
    cloud.position.copy(middle.value);
    if (still) {
      cloud.scale.setScalar(SIZE);
      return true;
    }
    // Puffs up a little too far, heaves like someone crying, and shrinks away once it is empty.
    const come = MathUtils.clamp(age / COMES, 0, 1) - 1;
    const go = 1 - MathUtils.smoothstep(age, last.value, last.value + GOES);
    const size = SIZE * Math.max(TINY, (1 + 2.7 * come ** 3 + 1.7 * come ** 2) * go);
    const heave = Math.sin(seconds * 17) * 0.025;
    cloud.scale.set(size * (1 + heave), size * (1 - heave), size * (1 + heave));
    cloud.position.y += Math.sin(seconds * 2.3) * 0.04;
    return true;
  });

  return {
    pour(gone, long) {
      const { deck, water: level } = setting.landing;
      ground.value = !gone ? TABLE_TOP : deck ? 0 : level;
      // A cloud that is about to go stays.
      if (age === undefined) age = last.value = 0;
      age = Math.min(age, last.value);
      last.value = Math.max(last.value, Math.max(age, COMES) + POURS * (long ? 2 : 1));
    },
    stop: () => void (age = undefined),
  };
}
