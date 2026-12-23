import { Mesh, MeshBasicNodeMaterial, type PerspectiveCamera, PlaneGeometry, Vector3, Vector4 } from 'three/webgpu';
import { cameraPosition, exp, float, mix, normalize, positionWorld, reflector, screenUV, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { flash, type Float, noise, tint, UNREFLECTED, type Vec2, type Vec3 } from '../shared';
import { clock, curve, haze, RIVER, shore, SUN, thickness, travel } from './course';
import { fromLogs, fromRaft, whole } from './raft';

/** How far apart the reflection samples are spread, in wave slopes, and how much each one counts. */
const TAPS = [
  [-1.6, 0.12],
  [-0.8, 0.2],
  [-0.2, 0.24],
  [0.4, 0.2],
  [1.1, 0.15],
  [2, 0.09],
] as const;

export interface Water {
  mesh: Mesh;
  /** What floats in it: x, z and radius, or 0 for none. */
  floats: { value: Vector4 }[];
  /** Call before rendering, after the camera moves. */
  follow(camera: PerspectiveCamera): void;
}

/** The river, which mirrors the sky, the banks and all that floats on it. */
export function makeWater(camera: PerspectiveCamera, most: number): Water {
  const mirror = reflector({ resolutionScale: 0.5, bounces: false });
  mirror.target.rotation.x = -Math.PI / 2;
  mirror.target.position.y = RIVER;
  // The animals and cards are left out: the raft and the tubes hide what the river would show of them.
  mirror.reflector.getVirtualCamera(camera).layers.disable(UNREFLECTED);

  /** Where the horizon falls on screen, from 0 at the top. Nothing is mirrored above it. */
  const horizon = uniform(0.4);
  /** Screen heights per radian. */
  const perRadian = uniform(1);
  const aspect = uniform(1);
  const floats = Array.from({ length: most }, () => uniform(new Vector4()));

  const at = positionWorld.xz;
  const toCamera = cameraPosition.sub(positionWorld);
  const distance = toCamera.length();
  const facing = normalize(toCamera).y;

  // The current carries the ripples along, a little faster than us, in strands drawn out down the river.
  const stream = vec2(at.x.sub(curve(at.y)), at.y.sub(travel.mul(0.4)));
  const drift = (x: number, y: number): Vec2 => vec2(x, y).mul(clock);
  const swell = noise(stream.mul(vec2(0.034, 0.021)).add(drift(0.003, 0.004))).gb;
  const ripples = noise(stream.mul(vec2(0.11, 0.075)).add(swell.mul(0.05)).add(drift(-0.006, 0.009))).gb;
  const chop = noise(stream.mul(vec2(0.31, 0.29)).add(drift(0.013, 0.011))).gb;
  const fine = noise(stream.mul(vec2(0.83, 0.71)).add(drift(-0.02, 0.016))).gb;
  const strands = noise(vec2(stream.x.mul(0.085), stream.y.mul(0.017)).add(swell.mul(0.08))).a;
  const lively = smoothstep(0.34, 0.64, strands).mul(0.75).add(0.35);

  // Rings spread from the raft and the tubes, which rock on the water.
  const ringsOf = (away: Float, strength: number): Float => away.mul(8.5).sub(clock.mul(2.6)).sin().mul(exp(away.mul(-1.9))).mul(smoothstep(0, 0.12, away)).mul(strength);
  const raftAway = fromRaft(at).add(ripples.x.add(swell.y.mul(2)).mul(0.2));
  let rings = ringsOf(fromLogs(at).add(ripples.x.add(swell.y).mul(0.1)).max(0), 1).mul(whole);
  let contact = mix(1, smoothstep(-0.6, 1.3, raftAway).mul(0.45).add(0.55), whole);
  let lap = smoothstep(0.09, 0.01, fromLogs(at).add(chop.x.mul(0.04))).mul(whole);
  for (const each of floats) {
    const away = at.sub(each.xy).length().sub(each.z);
    const there = each.z.greaterThan(0).select(float(1), float(0));
    rings = rings.add(ringsOf(away.max(0), 1.1).mul(there));
    contact = contact.mul(mix(1, smoothstep(-0.05, 0.5, away).mul(0.5).add(0.5), there));
    lap = lap.max(smoothstep(0.12, 0, away.abs().add(ripples.x.mul(0.05))).mul(there));
  }

  const slope = swell.mul(0.26).add(ripples.mul(0.55)).add(chop.mul(0.3)).mul(0.08).mul(lively).add(vec2(rings.mul(0.015), rings.mul(0.05)));
  // At a shallow angle a wave moves a reflection far up or down but only slightly sideways.
  let mirrored: Vec3 = vec3(0);
  for (const [spread, weight] of TAPS) {
    const tilt = slope.add(vec2(spread * 0.003, spread * 0.02).mul(lively));
    const nearer = tilt.y.min(tilt.y.mul(0.3));
    const offset = vec2(tilt.x.mul(facing.add(0.06)).mul(2.4).div(aspect), nearer.mul(2.6)).mul(perRadian);
    const uv = screenUV.add(offset);
    const limited = vec2(uv.x.clamp(0.002, 0.998), uv.y.max(horizon).min(0.998));
    mirrored = mirrored.add(mirror.sample(limited.flipX()).rgb.mul(weight));
  }

  const waveFacing = facing.add(slope.y.mul(1.4)).clamp(0, 1);
  const fresnel = waveFacing.oneMinus().pow(3).mul(0.8).add(0.16);
  // Green and brown where it is shallow, near the banks.
  const side = at.x.sub(curve(at.y));
  const fromShore = shore(side.sign(), at.y.sub(travel)).sub(side.abs());
  const shallow = exp(fromShore.max(0).mul(-1.1));
  const depth = mix(tint('#0a3339'), tint('#2b2a12'), shallow).mul(1.05);
  const flashed = flash.color.rgb.mul(slope.y.mul(9).add(0.5).clamp(0, 1)).mul(0.012);

  // The sun's path: warm glints where the ripples lean the right way.
  const beside = toCamera.x.div(toCamera.z.max(0.1)).sub(SUN.x / SUN.z);
  const path = exp(beside.div(mix(0.2, 0.09, smoothstep(12, 60, distance))).pow(2).negate());
  const spark = smoothstep(0.2, 0.85, chop.y.add(ripples.y.mul(0.7)));
  const glints = vec3(1, 0.56, 0.2).mul(path.mul(spark.mul(0.75).add(0.06)).mul(lively).mul(smoothstep(11, 34, distance)));

  // Seen from above, wavelets show by the low sky that their far sides catch, and by the dark on their near sides.
  const direction = normalize(toCamera.negate());
  const wavelet = chop.y.mul(0.5).add(ripples.y.mul(0.65)).add(fine.y.mul(0.35)).mul(lively).add(rings);
  const crest = haze(direction).mul(smoothstep(0, 0.9, wavelet).mul(0.32).add(smoothstep(0.4, 1.1, wavelet).mul(0.4)));
  // Looking down at it, there is a slow net of fine lines instead, where two swells cross, in the blue from overhead.
  const net = stream.mul(vec2(0.16, 0.075)).add(ripples.mul(0.03));
  const crossing = noise(net.add(drift(0.004, 0.003))).r.sub(noise(net.mul(1.17).add(drift(-0.005, 0.002)).add(0.37)).a).abs();
  const lines = smoothstep(0.09, 0, crossing).mul(lively).mul(0.3).add(smoothstep(0.24, 0, crossing).mul(0.4)).add(rings.max(0).mul(0.9));
  const steep = smoothstep(0.34, 0.6, facing);
  const lit = mix(crest, vec3(0.04, 0.115, 0.13).mul(lines).add(vec3(0.075, 0.05, 0.06).mul(smoothstep(-0.2, 0.7, swell.y.add(ripples.y.mul(0.5))))), steep);
  const trough = smoothstep(0, -0.9, wavelet).mul(0.35).oneMinus();

  const river = mix(depth.add(flashed), mirrored, fresnel).mul(mix(trough, 1, steep)).add(lit).add(glints).mul(contact);
  const foam = lap.mul(smoothstep(-0.9, 0.6, ripples.x.add(ripples.y))).max(smoothstep(0.2, 0, fromShore.abs().add(chop.x.mul(0.12))).mul(smoothstep(0.45, 0.6, strands.add(ripples.x.mul(0.2)))).mul(0.4));
  const lapped = river.add(vec3(0.38, 0.38, 0.33).mul(foam).mul(0.42));
  const material = new MeshBasicNodeMaterial();
  material.colorNode = mix(lapped, haze(direction).mul(0.62), thickness(distance).mul(0.7));
  const mesh = new Mesh(new PlaneGeometry(420, 260), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, RIVER, -110);
  mesh.layers.set(UNREFLECTED);

  const point = new Vector3();
  return {
    mesh,
    floats,
    follow(current) {
      current.getWorldDirection(point).setY(0).normalize().multiplyScalar(5000).add(current.position);
      horizon.value = (1 - point.project(current).y) / 2 + 0.002;
      perRadian.value = 1 / ((current.fov * Math.PI) / 180);
      aspect.value = current.aspect;
      mirror.target.updateMatrixWorld();
    },
  };
}
