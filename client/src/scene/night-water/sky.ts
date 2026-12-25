import {
  AdditiveBlending,
  BackSide,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  type PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import { cameraPosition, cameraViewMatrix, exp, float, instanceIndex, mix, normalize, positionWorld, smoothstep, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { Viewport } from '../../viewport';
import type { Panel } from '../setting';
import { flash, noise, seededRandom, time, tint, UNREFLECTED, type Vec2, type Vec3 } from '../shared';
import { HAZE, nightLift, WATER_LEVEL } from './lake';

/** The way to the moon, rising over the dip in the far ridge. */
export const MOON = uniform(new Vector3(0.27, 0.093, -1).normalize());
/** Places for it, as slopes to the right and up. */
const MOON_PLACES = [0.27, 0.32, 0.22, 0.37, 0.17, 0.42, -0.3, -0.25].flatMap((x) => [0.093, 0.108, 0.08].map((y) => [x, y] as const));

/** How much clear picture it needs on every side, in pixels. */
const MOON_ROOM = 22;

/** Puts the moon where no panel covers it. If there is no such place, it stands just above the picture. */
export function placeMoon(camera: PerspectiveCamera, { width, height }: Viewport, panels: readonly Panel[]): void {
  const seen = new Vector3();
  /** Moves the moon, and finds it in the picture. */
  const tryAt = (x: number, y: number): { left: number; top: number } => {
    MOON.value.set(x, y, -1).normalize();
    seen.copy(MOON.value).multiplyScalar(250).add(camera.position).project(camera);
    return { left: ((seen.x + 1) / 2) * width, top: ((1 - seen.y) / 2) * height };
  };
  for (const [x, y] of MOON_PLACES) {
    const { left, top } = tryAt(x, y);
    const inside = left > MOON_ROOM && left < width - MOON_ROOM && top > MOON_ROOM;
    const covered = panels.some(
      (panel) =>
        left > panel.left - MOON_ROOM && left < panel.right + MOON_ROOM && top > panel.top - MOON_ROOM && top < panel.bottom + MOON_ROOM,
    );
    if (inside && !covered) return;
  }
  for (let y = 0.1; y < 1 && tryAt(0.27, y).top > -MOON_ROOM; ) y += 0.02;
}

const MOON_COLOR = vec3(0.33, 0.62, 1);

/** The light of the moon caught in the air, brightest around it. */
export function moonGlow(direction: Vec3): Vec3 {
  const away = direction.dot(MOON).oneMinus();
  return MOON_COLOR.mul(exp(away.mul(-22)).mul(0.1).add(exp(away.mul(-300)).mul(0.13)));
}

/** Half the moon's width, as a slope. */
const MOON_SIZE = 0.0125;

export function makeSky(): Mesh {
  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const direction = normalize(positionWorld.sub(cameraPosition));
  const height = direction.y.max(0);
  const upper = mix(tint('#10234a'), tint('#040818'), smoothstep(0.06, 0.5, height));
  const night = mix(HAZE, upper, smoothstep(0, 0.17, height));

  // Thin high cloud, flattened towards the horizon. It catches the moon and the fireworks.
  const sheet = vec2(direction.x.div(height.add(0.22)).mul(0.2), height.mul(1.5));
  const drift = vec2(time.mul(0.0012), 0);
  const cloud = noise(sheet.mul(vec2(1, 1.6)).add(drift)).a.mul(0.65).add(noise(sheet.mul(vec2(2.3, 5)).add(drift.mul(1.6))).r.mul(0.35));
  const wisps = smoothstep(0.42, 0.68, cloud).mul(smoothstep(0.02, 0.2, height));

  // The disc: a soft edge, faint grey seas, and cloud drawn across its lower half.
  // Measured on the picture plane, as a wide view would stretch it into an egg.
  const onPlane = (toward: Vec3): Vec2 => {
    const seen = cameraViewMatrix.mul(vec4(toward, 0)).xyz;
    return seen.xy.div(seen.z.min(-0.01));
  };
  const onDisc = onPlane(direction).sub(onPlane(MOON)).div(MOON_SIZE);
  const disc = smoothstep(1.05, 0.93, onDisc.length()).mul(direction.z.lessThan(0).select(float(1), float(0)));
  const seas = smoothstep(0.4, 0.6, noise(onDisc.mul(0.17).add(vec2(0.12, 0.37))).r).mul(0.45).oneMinus();
  const veil = smoothstep(0.36, 0.66, cloud).mul(0.55).oneMinus();
  // The lake's view, from below, sees a low moon brighter, as ripples show only slivers of it. A high one
  // would make a white patch, and the path of light in water.ts stands for it.
  const strength = cameraPosition.y.lessThan(WATER_LEVEL).select(mix(7, 0.45, smoothstep(0.1, 0.14, MOON.y)), float(0.8));
  const moon = vec3(1, 0.93, 0.8).mul(disc.mul(seas).mul(veil).mul(strength));

  const toFlash = normalize(flash.position.sub(cameraPosition));
  const glow = exp(direction.dot(toFlash).oneMinus().mul(-24)).mul(0.055);
  const scattered = moonGlow(direction);
  const air = night
    .add(scattered.mul(wisps.mul(0.9).add(0.7)))
    .add(vec3(0.012, 0.022, 0.045).mul(wisps))
    .add(flash.color.rgb.mul(glow).mul(wisps.mul(1.6).add(0.55)));
  material.colorNode = air.add(nightLift(air)).add(moon);

  const sky = new Mesh(new SphereGeometry(300, 48, 32), material);
  // Last of all that isn't transparent, so that no work goes into sky that is hidden.
  sky.renderOrder = 10;
  return sky;
}

export function makeStars(): InstancedMesh {
  const random = seededRandom(7);
  const count = 900;
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const spark = uv().sub(0.5).length().mul(2).oneMinus().max(0).pow(2);
  const seed = float(instanceIndex).mul(1.618).fract();
  // None may shine through the moon.
  const besideMoon = smoothstep(0.0002, 0.0004, normalize(positionWorld.sub(cameraPosition)).dot(MOON).oneMinus());
  const twinkle = time.mul(seed.mul(1.7).add(0.5)).add(seed.mul(40)).sin().mul(0.25).add(0.75);
  material.colorNode = mix(vec3(0.6, 0.76, 1), vec3(1, 0.86, 0.7), seed).mul(besideMoon).mul(spark.mul(twinkle).mul(seed.pow(6).mul(2.4).add(0.3)));

  const stars = new InstancedMesh(new PlaneGeometry(1, 1), material, count);
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const forward = new Vector3(0, 0, 1);
  for (let i = 0; i < count; i++) {
    const position = new Vector3((random() - 0.5) * 3, 0.1 + random() ** 1.3 * 1.1, -1).normalize();
    quaternion.setFromUnitVectors(forward, position.clone().negate());
    const size = 0.6 + random() ** 5 * 0.9;
    stars.setMatrixAt(i, matrix.compose(position.multiplyScalar(280), quaternion, new Vector3(size, size, size)));
  }
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  // Mirrored in ripples, they would only be stray specks.
  stars.layers.set(UNREFLECTED);
  return stars;
}
