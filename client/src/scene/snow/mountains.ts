import {
  AdditiveBlending, BackSide, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry, Vector3,
} from 'three/webgpu';
import { exp, float, instanceIndex, mix, normalize, normalLocal, positionLocal, smoothstep, uv, varying, vec2, vec3 } from 'three/tsl';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { flash, type Float, noise, seededRandom, time, tint, type Vec3 } from '../shared';

/** The last sun, from low behind us, which only the peaks still see. */
const SUN = new Vector3(-0.72, 0.2, 0.62).normalize();

/** The air near the horizon, opposite the sunset. */
const air = (direction: Vec3): Vec3 => {
  const height = direction.y;
  const shadow = tint('#33477f', 0.9);
  const belt = tint('#c97f9c', 0.72);
  return mix(shadow, belt, smoothstep(-0.02, 0.1, height));
};

/** Everything here is measured from the viewer's eye. */
function makeSky(): Mesh {
  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
  const direction = normalize(positionLocal);
  const height = direction.y;
  const upper = mix(tint('#5663ab', 0.62), tint('#0e1a44'), smoothstep(0.12, 0.42, height));
  const evening = mix(air(direction), upper, smoothstep(0.06, 0.17, height));
  const sheet = vec2(direction.x.div(height.max(0).add(0.25)).mul(0.17).add(time.mul(0.0008)), height.mul(1.9));
  const cloud = noise(sheet).a.mul(0.6).add(noise(sheet.mul(vec2(2.3, 3.4))).r.mul(0.4));
  const wisps = smoothstep(0.47, 0.7, cloud).mul(smoothstep(0.03, 0.12, height));
  const flashed = exp(direction.dot(normalize(flash.position)).oneMinus().mul(-14)).mul(0.05);
  material.colorNode = mix(evening, vec3(0.75, 0.36, 0.42), wisps.mul(0.4)).add(flash.color.rgb.mul(flashed));
  const sky = new Mesh(new SphereGeometry(420, 48, 32), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

/** [across in radians, how far off, how high above our eyes, how steep, and which way its ridges run] */
const PEAKS: readonly [number, number, number, number, number][] = [
  [0.2, 250, 34, 0.85, 0.4],
  [-0.12, 285, 25, 0.62, 1.3],
  [-0.42, 240, 30, 0.7, 2.2],
  [0.55, 270, 30, 0.68, 0.9],
  [-0.78, 250, 33, 0.7, 0],
  [0.92, 240, 28, 0.66, 1.9],
  [0.03, 215, 9, 0.5, 2.6],
  [-0.27, 205, 12, 0.55, 0.2],
  [0.38, 200, 11, 0.52, 1.1],
];
const FLOOR = -46;
/** The village at the bottom of the valley. */
const VILLAGE = { x: -14, z: -112 };

const simplex = new SimplexNoise({ random: seededRandom(5) });
/** Sharp crests with smooth gullies between them. */
function ridged(x: number, z: number, rounds: number): number {
  let [sum, size, rate, weight] = [0, 0.5, 1, 1];
  for (let i = 0; i < rounds; i++) {
    const crest = (1 - Math.abs(simplex.noise(x * rate + i * 7.1, z * rate - i * 3.7))) ** 2 * weight;
    sum += crest * size;
    weight = MathUtils.clamp(crest * 1.6, 0, 1);
    size *= 0.5;
    rate *= 2.07;
  }
  return sum;
}

export function landAt(x: number, z: number): number {
  const [wx, wz] = [x + simplex.noise(x * 0.012, z * 0.012) * 16, z + simplex.noise(x * 0.012 + 9, z * 0.012) * 16];
  let high = FLOOR;
  for (const [across, far, top, steep, turn] of PEAKS) {
    const [dx, dz] = [wx - Math.sin(across) * far, wz + Math.cos(across) * far];
    const angle = Math.atan2(dz, dx) + turn;
    const out = Math.hypot(dx, dz) * (1 + 0.24 * Math.cos(angle * 3) + 0.1 * Math.cos(angle * 7 + turn));
    high = Math.max(high, top - out * steep + out * out * 0.0016);
  }
  const rise = MathUtils.smoothstep(high, FLOOR, -5);
  const level = Math.exp(-(((x - VILLAGE.x) / 34) ** 2) - ((z - VILLAGE.z) / 24) ** 2);
  return MathUtils.lerp(high + (ridged(x * 0.011, z * 0.011, 6) - 0.45) * (7 + 22 * rise), FLOOR + 4, level);
}

function makeLand(): Mesh {
  const [columns, rows] = [430, 150];
  const [places, index]: [number[], number[]] = [[], []];
  for (let row = 0; row <= rows; row++) {
    const far = 55 * (330 / 55) ** (row / rows);
    for (let column = 0; column <= columns; column++) {
      const across = (column / columns - 0.5) * 2.5;
      const [x, z] = [Math.sin(across) * far, -Math.cos(across) * far];
      places.push(x, landAt(x, z), z);
      if (row === rows || column === columns) continue;
      const a = row * (columns + 1) + column;
      const c = a + columns + 1;
      index.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  const material = new MeshBasicNodeMaterial();
  const at = positionLocal;
  const direction = normalize(at);
  const facing = varying(normalLocal);
  const flat = smoothstep(0.45, 0.85, facing.y);
  // Steep faces are drawn from the side, or everything on them would be stretched.
  const side = vec2(at.x.add(at.z.mul(0.7)), at.y);
  const large = noise(at.xz.mul(0.011));
  const small = mix(noise(side.mul(0.03)), noise(at.xz.mul(0.04)), flat);
  const fine = mix(noise(side.mul(0.11)), noise(at.xz.mul(0.13)), flat);
  // Snow slides down the faces in flutes.
  const flutes = noise(vec2(side.x.mul(0.055).add(small.r.mul(0.12)), at.y.mul(0.008)));
  const normal = normalize(facing.add(vec3(small.g.mul(0.22).add(flutes.g.mul(flat.oneMinus()).mul(0.3)), fine.b.mul(-0.16).add(small.b.mul(-0.16)), fine.g.mul(0.16))));
  const sunlit = smoothstep(0.04, 0.62, normal.dot(vec3(SUN)));
  // The mountains' own shadow climbs up to the peaks as the sun goes down.
  const above = smoothstep(-9, 9, at.y.add(large.r.sub(0.5).mul(16)));
  const glow = sunlit.mul(above);
  const bare = small.r.sub(0.5).mul(0.9).add(fine.r.sub(0.5).mul(0.8)).add(flutes.r.sub(0.5).mul(0.7));
  const steep = smoothstep(0.6, 0.5, facing.y.add(bare.mul(0.6)));
  const snow = mix(vec3(0.085, 0.125, 0.31).mul(normal.y.mul(0.6).add(0.55)), vec3(1.12, 0.47, 0.36), glow);
  const rock = mix(vec3(0.026, 0.032, 0.085), vec3(0.36, 0.125, 0.105), glow).mul(fine.a.mul(0.5).add(0.75));
  const firs = smoothstep(0.42, 0.52, large.a.add(fine.a.sub(0.5).mul(0.6))).mul(smoothstep(-13, -22, at.y.add(small.r.sub(0.5).mul(8))));
  const land = mix(mix(snow, rock, steep.mul(0.9)), vec3(0.014, 0.028, 0.065).mul(fine.r.add(0.5)), firs.mul(0.9));
  const thickness = exp(at.length().sub(60).max(0).mul(-0.0034)).oneMinus();
  const toFlash = normal.dot(normalize(flash.position)).negate().mul(0.5).add(0.5);
  material.colorNode = mix(land.add(vec3(0.3, 0.13, 0.045).mul(exp(at.xz.sub(vec2(VILLAGE.x, VILLAGE.z)).div(vec2(17, 13)).length().pow(2).negate())).mul(0.55)).add(flash.color.rgb.mul(toFlash).mul(0.02)), air(direction), thickness.mul(0.62).mul(glow.mul(0.6).oneMinus()));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** A village down in the valley, and the lamps along a run. */
function makeLights(): InstancedMesh {
  const random = seededRandom(23);
  const places: Vector3[] = [];
  while (places.length < 110) {
    // Along a few streets, closer together in the middle.
    const [out, street] = [(random() + random() + random() - 1.5) * 34, (Math.floor(random() * 5) - 2) * 6.5];
    const [x, z] = places.length % 3 ? [VILLAGE.x + out, VILLAGE.z + street + out * 0.25] : [VILLAGE.x + street * 0.8 + random() * 2, VILLAGE.z + out * 0.5];
    places.push(new Vector3(x, landAt(x, z) + 0.45, z));
  }
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const spark: Float = uv().sub(0.5).length().mul(2).oneMinus().max(0);
  const seed = float(instanceIndex).mul(0.618).fract();
  material.colorNode = mix(vec3(1, 0.5, 0.18), vec3(1, 0.75, 0.45), seed).mul(spark.pow(3).mul(2.6).add(spark.mul(0.12))).mul(seed.mul(0.8).add(0.5));
  const lights = new InstancedMesh(new PlaneGeometry(1, 1), material, places.length);
  places.forEach((place, i) => {
    const size = 0.55 + random() ** 3 * 0.9;
    lights.setMatrixAt(i, new Matrix4().makeScale(size, size, size).setPosition(place));
  });
  lights.frustumCulled = false;
  return lights;
}

/** The mountains across the valley, as seen from the group's own origin. */
export function makeMountains(): Group {
  return new Group().add(makeSky(), makeLand(), makeLights());
}
