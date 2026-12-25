import {
  AdditiveBlending, BackSide, BufferGeometry, Float32BufferAttribute, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry, Vector3,
} from 'three/webgpu';
import { attribute, exp, float, instanceIndex, mix, normalize, normalLocal, positionLocal, smoothstep, uv, varying, vec2, vec3 } from 'three/tsl';
import { landAt, offLift, offRuns, RUNS, VILLAGE, widthAt } from './land';
import { type Resort, makeResort } from './resort';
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

function makeLand(): Mesh {
  const [columns, rows] = [430, 150];
  const [places, index, groomed]: [number[], number[], number[]] = [[], [], []];
  for (let row = 0; row <= rows; row++) {
    const far = 55 * (330 / 55) ** (row / rows);
    for (let column = 0; column <= columns; column++) {
      const across = (column / columns - 0.5) * 2.5;
      const [x, z] = [Math.sin(across) * far, -Math.cos(across) * far];
      places.push(x, landAt(x, z), z);
      // The cut below the lift is only half as smooth as a run.
      groomed.push(Math.max(MathUtils.smoothstep(-offRuns(x, z), -1.2, 0.6), MathUtils.smoothstep(3.4 - offLift(x, z), 0, 1.4) * 0.5));
      if (row === rows || column === columns) continue;
      const a = row * (columns + 1) + column;
      const c = a + columns + 1;
      index.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setAttribute('aGroomed', new Float32BufferAttribute(groomed, 1));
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
  const rolled = varying(attribute<'float'>('aGroomed', 'float'));
  // A machine has rolled the runs flat.
  const rough = rolled.clamp(0, 1).mul(0.7).oneMinus();
  const normal = normalize(facing.add(vec3(small.g.mul(0.22).add(flutes.g.mul(flat.oneMinus()).mul(0.3)), fine.b.mul(-0.16).add(small.b.mul(-0.16)), fine.g.mul(0.16)).mul(rough)));
  const sunlit = smoothstep(0.04, 0.62, normal.dot(vec3(SUN)));
  // The mountains' own shadow climbs up to the peaks as the sun goes down.
  const above = smoothstep(-9, 9, at.y.add(large.r.sub(0.5).mul(16)));
  const glow = sunlit.mul(above);
  const bare = small.r.sub(0.5).mul(0.35).add(fine.r.sub(0.5).mul(0.35)).add(flutes.r.sub(0.5).mul(0.6));
  // Only the steepest faces are bare, and even there snow lies on the ledges.
  const steep = smoothstep(0.41, 0.3, facing.y.add(bare.mul(0.5))).mul(smoothstep(0.3, 0.5, fine.a.add(small.g.sub(0.5))).mul(0.6).add(0.4));
  const run = smoothstep(0.25, 0.7, rolled.add(fine.r.sub(0.5).mul(0.25)));
  // Groomed in fine lines, and carved by skis.
  const carved = noise(vec2(at.x.mul(0.35).add(small.r.mul(0.5)), at.y.mul(0.09))).r.sub(0.5).mul(0.16);
  // It is darker under the trees.
  const shade = smoothstep(17, 9, at.y).mul(0.27).oneMinus();
  const snow = mix(mix(vec3(0.125, 0.17, 0.375).mul(shade), vec3(0.29, 0.33, 0.56).mul(carved.add(1)), run).mul(normal.y.mul(0.6).add(0.55)), mix(vec3(1.12, 0.5, 0.4).mul(shade), vec3(1.25, 0.7, 0.6), run), glow);
  const rock = mix(vec3(0.026, 0.032, 0.085), vec3(0.42, 0.17, 0.2), glow).mul(fine.a.mul(0.5).add(0.75));
  const land = mix(snow, rock, steep.mul(0.85).mul(run.oneMinus()));
  const thickness = exp(at.length().sub(60).max(0).mul(-0.0034)).oneMinus();
  const toFlash = normal.dot(normalize(flash.position)).negate().mul(0.5).add(0.5);
  material.colorNode = mix(land.add(vec3(0.3, 0.13, 0.045).mul(exp(at.xz.sub(vec2(VILLAGE.x, VILLAGE.z)).div(vec2(17, 13)).length().pow(2).negate())).mul(0.55)).add(flash.color.rgb.mul(toFlash).mul(0.02)), air(direction), thickness.mul(0.62).mul(glow.mul(0.6).oneMinus()));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** A village down in the valley, and the lamps along two of the runs, which stay open after dark. */
function makeLights(): InstancedMesh {
  const random = seededRandom(23);
  const places: Vector3[] = [];
  while (places.length < 110) {
    // Along a few streets, closer together in the middle.
    const [out, street] = [(random() + random() + random() - 1.5) * 34, (Math.floor(random() * 5) - 2) * 6.5];
    const [x, z] = places.length % 3 ? [VILLAGE.x + out, VILLAGE.z + street + out * 0.25] : [VILLAGE.x + street * 0.8 + random() * 2, VILLAGE.z + out * 0.5];
    places.push(new Vector3(x, landAt(x, z) + 0.45, z));
  }
  const village = places.length;
  for (const run of [RUNS[0]!, RUNS[3]!]) {
    const { points } = run;
    points.forEach(({ x, z }, i) => {
      if (i % 4 !== 1 || !points[i + 1]) return;
      const way = points[i + 1]!.clone().sub(points[i]!).setY(0).normalize();
      const wide = widthAt(run, i);
      const [lampX, lampZ] = [x - way.z * wide, z + way.x * wide];
      places.push(new Vector3(lampX, landAt(lampX, lampZ) + 2.4, lampZ));
    });
  }
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const spark: Float = uv().sub(0.5).length().mul(2).oneMinus().max(0);
  const seed = float(instanceIndex).mul(0.618).fract();
  material.colorNode = mix(vec3(1, 0.5, 0.18), vec3(1, 0.75, 0.45), seed).mul(spark.pow(3).mul(2.6).add(spark.mul(0.12))).mul(seed.mul(0.8).add(0.5));
  const lights = new InstancedMesh(new PlaneGeometry(1, 1), material, places.length);
  places.forEach((place, i) => {
    const size = i < village ? 0.55 + random() ** 3 * 0.9 : 1.9;
    lights.setMatrixAt(i, new Matrix4().makeScale(size, size, size).setPosition(place));
  });
  lights.frustumCulled = false;
  return lights;
}

/** The mountains across the valley, as seen from the group's own origin. */
export function makeMountains(): Resort {
  const resort = makeResort();
  resort.group.add(makeSky(), makeLand(), makeLights());
  return resort;
}
