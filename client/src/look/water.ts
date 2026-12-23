import { Mesh, MeshBasicNodeMaterial, type PerspectiveCamera, PlaneGeometry, Vector3 } from 'three/webgpu';
import { cameraPosition, exp, float, mix, normalize, positionWorld, reflector, screenUV, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { flash, HAZE, lightInAir, noise, time, tint, UNREFLECTED, type Vec2, type Vec3, WATER_LEVEL } from './shared';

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
  const slope = swell.mul(0.2).add(ripples.mul(0.5)).add(chop.mul(0.34)).mul(0.085);
  // Calm patches and ruffled ones, so the reflections break up unevenly.
  const breezeAt = smoothstep(0.38, 0.62, noise(at.mul(0.009).add(drift(0.0022, 0.0015))).a);
  const roughness = mix(0.35, 1, breezeAt);

  // At a shallow angle a wave moves a reflection far up or down but only slightly sideways, which
  // is what draws a lantern out into a long streak.
  let mirrored: Vec3 = vec3(0);
  for (const [spread, weight] of TAPS) {
    const tilt = slope.mul(roughness).add(vec2(spread * 0.0035, spread * 0.026).mul(roughness.mul(0.6).add(0.4)));
    const offset = vec2(tilt.x.mul(facing.add(0.06)).mul(2.4).div(aspect), tilt.y.mul(2)).mul(perRadian);
    const uv = screenUV.add(offset);
    const limited = vec2(uv.x.clamp(0.002, 0.998), uv.y.max(horizon).min(0.998));
    mirrored = mirrored.add(mirror.sample(limited.flipX()).rgb.mul(weight));
  }

  const waveFacing = facing.add(slope.y.mul(1.2)).clamp(0, 1);
  const fresnel = waveFacing.oneMinus().pow(4).mul(0.84).add(0.14);
  const depth = tint('#03101d').add(lightInAir(positionWorld).mul(vec3(0.02, 0.018, 0.016)));
  const sheen = flash.color.rgb.mul(slope.y.mul(9).add(0.5).clamp(0, 1)).mul(0.012);
  const surface = mix(depth.add(sheen), mirrored.mul(1.3), fresnel);
  const far = exp(distance.sub(25).max(0).mul(-0.011)).oneMinus();

  const material = new MeshBasicNodeMaterial();
  material.colorNode = mix(surface, HAZE.add(flash.color.rgb.mul(0.02)), far.mul(float(0.82)));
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
