import { Mesh, MeshBasicNodeMaterial, type PerspectiveCamera, PlaneGeometry, Vector3 } from 'three/webgpu';
import { cameraPosition, exp, float, max, mix, normalize, positionWorld, reflector, screenUV, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { flash, HAZE, lightInAir, nightLift, noise, time, tint, UNREFLECTED, type Vec2, type Vec3, WATER_LEVEL } from './shared';
import { MOON } from './surroundings';

/** Half the dock's width, and where it ends. */
const DOCK = { x: float(8.5), z: float(-6.4) };

/** How far apart the reflection samples are spread, in wave slopes, and how much each one counts. */
const TAPS = [
  [-1.75, 0.09],
  [-1, 0.16],
  [-0.4, 0.22],
  [0.1, 0.2],
  [0.65, 0.16],
  [1.3, 0.11],
  [2.1, 0.06],
] as const;

export interface Water {
  mesh: Mesh;
  /** Call before rendering, after the camera moves. */
  follow(camera: PerspectiveCamera): void;
}

export function makeWater(camera: PerspectiveCamera): Water {
  const mirror = reflector({ resolutionScale: 0.5, bounces: false });
  mirror.target.rotation.x = -Math.PI / 2;
  mirror.reflector.getVirtualCamera(camera).layers.disable(UNREFLECTED);

  /** Where the horizon falls on screen, from 0 at the top. Nothing is mirrored above it. */
  const horizon = uniform(0.4);
  /** Screen heights per radian. */
  const perRadian = uniform(1);
  const aspect = uniform(1);

  const at = positionWorld.xz;
  const toCamera = cameraPosition.sub(positionWorld);
  const distance = toCamera.length();
  const facing = normalize(toCamera).y;

  const drift = (x: number, y: number): Vec2 => vec2(x, y).mul(time);
  const swell = noise(at.mul(0.021).add(drift(0.004, 0.007))).gb;
  const ripples = noise(at.mul(vec2(0.075, 0.12)).add(drift(-0.011, 0.012))).gb;
  const chop = noise(at.mul(vec2(0.25, 0.36)).add(drift(0.023, -0.017))).gb;
  const fine = noise(at.mul(vec2(0.61, 0.83)).add(drift(-0.031, 0.04))).gb;
  const slope = swell.mul(0.2).add(ripples.mul(0.5)).add(chop.mul(0.34)).mul(0.085);
  // Calm patches and ruffled ones, so the reflections break up unevenly.
  const breezeAt = smoothstep(0.38, 0.62, noise(at.mul(0.009).add(drift(0.0022, 0.0015))).a);
  // Seen from this low, gusts far out show as long streaks across the lake.
  const gust = smoothstep(0.4, 0.62, noise(at.mul(vec2(0.0045, 0.019)).add(drift(0.0016, 0.0011))).a);
  const roughness = mix(0.35, 1, breezeAt.mul(0.6).add(gust.mul(0.4)));

  // At a shallow angle a wave moves a reflection far up or down but only slightly sideways, which
  // is what draws a lantern out into a long streak.
  let mirrored: Vec3 = vec3(0);
  for (const [spread, weight] of TAPS) {
    const tilt = slope.mul(roughness).add(vec2(spread * 0.0035, spread * 0.026).mul(roughness.mul(0.6).add(0.4)));
    // Steep little faces turned away from us are hidden, so light streams towards us, not beyond its source.
    const nearer = tilt.y.min(tilt.y.mul(0.22));
    const offset = vec2(tilt.x.mul(facing.add(0.06)).mul(2.4).div(aspect), nearer.mul(2.8)).mul(perRadian);
    const uv = screenUV.add(offset);
    const limited = vec2(uv.x.clamp(0.002, 0.998), uv.y.max(horizon).min(0.998));
    mirrored = mirrored.add(mirror.sample(limited.flipX()).rgb.mul(weight));
  }

  const waveFacing = facing.add(slope.y.mul(1.2)).clamp(0, 1);
  const fresnel = waveFacing.oneMinus().pow(4).mul(0.84).add(0.14);
  // Under the dock's edge the lake is in shadow; past it, ripples catch the hanging lanterns.
  const fromDock = max(at.x.abs().sub(DOCK.x), DOCK.z.sub(at.y));
  const open = smoothstep(-0.1, 1.7, fromDock).mul(0.85).add(0.15);
  const glint = smoothstep(-0.2, 1, chop.y.mul(0.5).add(ripples.y.mul(0.8))).mul(0.07).add(0.012);
  const depth = tint('#03101d').add(lightInAir(positionWorld).mul(vec3(1, 0.9, 0.8)).mul(glint));
  const sheen = flash.color.rgb.mul(slope.y.mul(9).add(0.5).clamp(0, 1)).mul(0.012);
  const surface = mix(depth.add(sheen), mirrored.mul(1.3).mul(gust.mul(0.35).add(0.82)), fresnel).mul(open);
  // The moon's path: sparks where ripples lean the right way, spreading as it nears us.
  const beside = toCamera.x.div(toCamera.z.max(0.1)).sub(MOON.x / MOON.z);
  const path = exp(beside.div(mix(0.075, 0.03, smoothstep(12, 90, distance))).pow(2).negate());
  const spark = smoothstep(0.25, 0.8, chop.y.add(ripples.y.mul(0.5)).add(fine.x.mul(0.7)));
  const moonlit = vec3(0.5, 0.72, 1).mul(path.mul(spark.mul(0.42).add(0.03)).mul(gust.mul(0.6).add(0.4)).mul(smoothstep(12, 45, distance).mul(0.85).add(0.08)));
  const far = exp(distance.sub(25).max(0).mul(-0.011)).oneMinus();

  const material = new MeshBasicNodeMaterial();
  const lake = mix(surface, HAZE.add(flash.color.rgb.mul(0.02)), far.mul(float(0.82)));
  material.colorNode = lake.add(nightLift(lake).mul(0.7)).add(moonlit.mul(open));
  const mesh = new Mesh(new PlaneGeometry(900, 460), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, WATER_LEVEL, -200);
  mesh.layers.set(UNREFLECTED);
  mirror.target.position.set(0, WATER_LEVEL, 0);

  const point = new Vector3();
  return {
    mesh,
    follow(current) {
      current.getWorldDirection(point).setY(0).normalize().multiplyScalar(5000).add(current.position);
      horizon.value = (1 - point.project(current).y) / 2 + 0.002;
      perRadian.value = 1 / ((current.fov * Math.PI) / 180);
      aspect.value = current.aspect;
      mirror.target.updateMatrixWorld();
    },
  };
}
