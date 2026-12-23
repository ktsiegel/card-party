import {
  AdditiveBlending,
  BackSide,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  exp,
  float,
  instanceIndex,
  mix,
  normalize,
  positionGeometry,
  positionWorld,
  smoothstep,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { flash, HAZE, lightInAir, noise, seededRandom, time, tint, WATER_LEVEL } from './shared';

function makeSky(): Mesh {
  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const direction = normalize(positionWorld.sub(cameraPosition));
  const height = direction.y.max(0);
  const upper = mix(tint('#10234a'), tint('#030614'), smoothstep(0.06, 0.55, height));
  const night = mix(HAZE, upper, smoothstep(0, 0.17, height));

  // A moon just out of sight behind the ridges, so the horizon isn't evenly lit.
  const moon = normalize(vec3(0.42, 0.05, -1));
  const moonlight = vec3(0.09, 0.16, 0.26).mul(exp(direction.dot(moon).oneMinus().mul(-26)));

  // Thin high cloud, which also catches the fireworks.
  const cloud = noise(vec2(direction.x.div(height.add(0.22)).mul(0.22), height.mul(1.5)).add(vec2(time.mul(0.0012), 0))).a;
  const wisps = smoothstep(0.42, 0.75, cloud).mul(smoothstep(0.02, 0.2, height));

  const toFlash = normalize(flash.position.sub(cameraPosition));
  const glow = exp(direction.dot(toFlash).oneMinus().mul(-24)).mul(0.055);
  material.colorNode = night
    .add(moonlight)
    .add(vec3(0.012, 0.022, 0.045).mul(wisps))
    .add(flash.color.rgb.mul(glow).mul(wisps.mul(1.6).add(0.55)));

  const sky = new Mesh(new SphereGeometry(300, 48, 32), material);
  sky.renderOrder = -10;
  return sky;
}

function makeStars(): InstancedMesh {
  const random = seededRandom(7);
  const count = 520;
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const spark = uv().sub(0.5).length().mul(2).oneMinus().max(0).pow(2);
  const seed = float(instanceIndex).mul(1.618).fract();
  const twinkle = time.mul(seed.mul(1.7).add(0.5)).add(seed.mul(40)).sin().mul(0.25).add(0.75);
  material.colorNode = mix(vec3(0.6, 0.76, 1), vec3(1, 0.86, 0.7), seed).mul(spark.mul(twinkle).mul(seed.pow(5).mul(2.2).add(0.35)));

  const stars = new InstancedMesh(new PlaneGeometry(1, 1), material, count);
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const forward = new Vector3(0, 0, 1);
  for (let i = 0; i < count; i++) {
    const position = new Vector3((random() - 0.5) * 3, 0.12 + random() ** 1.3 * 1.1, -1).normalize();
    quaternion.setFromUnitVectors(forward, position.clone().negate());
    const size = 0.75 + random() ** 4 * 0.8;
    stars.setMatrixAt(i, matrix.compose(position.multiplyScalar(280), quaternion, new Vector3(size, size, size)));
  }
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  return stars;
}

/** One line of hills. Its foot dissolves into the haze, which is what makes it look far away. */
function makeRidge(distance: number, height: number, seed: number, tone: string): Mesh {
  const segments = 360;
  const width = distance * 3.4;
  const geometry = new PlaneGeometry(width, 1, segments, 1);
  const position = geometry.getAttribute('position');
  const random = seededRandom(seed);
  const waves = Array.from({ length: 9 }, (_, i) => ({ rate: 1.7 ** i * 1.3, phase: random() * 40, size: 0.62 ** i }));
  for (let i = 0; i <= segments; i++) {
    const across = i / segments - 0.5;
    let crest = 0;
    for (const wave of waves) crest += (1 - Math.abs(Math.sin(across * wave.rate * 6 + wave.phase))) * wave.size;
    // Lower in the middle, leaving open sky for the fireworks.
    const valley = 0.42 + 0.58 * Math.min(1, Math.abs(across + 0.03) * 5.5) ** 1.4;
    position.setY(i, WATER_LEVEL + crest * 0.42 * height * valley);
    position.setY(i + segments + 1, WATER_LEVEL - 1);
  }
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  const rise = positionWorld.y.sub(WATER_LEVEL).div(height);
  const drift = noise(vec2(positionWorld.x.div(distance).mul(0.7).add(time.mul(0.002)), rise.mul(0.35))).r;
  const clear = smoothstep(-0.05, 0.75, rise.add(drift.sub(0.5).mul(0.55)));
  material.colorNode = mix(HAZE, tint(tone), clear).add(flash.color.rgb.mul(clear.oneMinus().mul(0.016).add(0.003)));
  const ridge = new Mesh(geometry, material);
  ridge.position.z = -distance;
  ridge.frustumCulled = false;
  return ridge;
}

/** Pampas grass on both banks: dark shapes that frame the water and give the eye a middle distance. */
function makeGrass(): Mesh {
  const random = seededRandom(21);
  const count = 420;
  const blade = new PlaneGeometry(1, 1, 1, 9);
  blade.translate(0, 0.5, 0);
  const place = new Float32Array(count * 4);
  const shape = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const side = i % 5 < 3 ? -1 : 1;
    const spread = random() ** 1.5;
    const plume = random() < 0.2 ? 1 : 0;
    place.set([side * (6.3 + spread * 7), WATER_LEVEL - 0.1, -3.6 - random() * 4.5 - spread * 2, random() * 6.28], i * 4);
    shape.set([(1.5 + random() * 1.6) * (plume ? 1.25 : 1), 0.025 + random() * 0.03, 0.25 + random() * 0.8, plume], i * 4);
  }
  blade.setAttribute('aPlace', new InstancedBufferAttribute(place, 4));
  blade.setAttribute('aShape', new InstancedBufferAttribute(shape, 4));

  const at = attribute('aPlace', 'vec4');
  const form = attribute('aShape', 'vec4');
  const up = positionGeometry.y;
  const breeze = time.mul(0.8).add(at.x.mul(0.9)).add(at.w).sin().mul(0.05).add(time.mul(0.31).add(at.x.mul(0.25)).sin().mul(0.09));
  const bend = form.z.add(breeze).mul(up.pow(2)).mul(form.x).mul(0.55);
  const plumeWidth = smoothstep(0.62, 0.78, up).mul(smoothstep(1, 0.86, up)).mul(form.w).mul(0.045);
  const width = form.y.mul(up.pow(3).oneMinus()).mul(mix(1, 0.4, form.w)).add(plumeWidth);

  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  material.positionNode = vec3(
    at.x.add(at.w.cos().mul(bend)).add(positionGeometry.x.mul(width)),
    at.y.add(up.mul(form.x)).sub(bend.mul(form.z).mul(0.35)),
    at.z.add(at.w.sin().mul(bend)),
  );
  const straw = mix(vec3(0.012, 0.03, 0.036), vec3(0.1, 0.075, 0.05), form.w.mul(smoothstep(0.6, 0.75, up)));
  material.colorNode = straw.mul(up.mul(0.8).add(0.2)).mul(lightInAir(positionWorld).mul(2.4).add(vec3(0.3, 0.45, 0.75)));

  const mesh = new InstancedMesh(blade, material, count);
  // The shader places each blade, so the per-instance matrices stay as they are.
  const identity = new Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
  mesh.frustumCulled = false;
  return mesh;
}

export function makeSurroundings(): Group {
  const group = new Group();
  group.add(
    makeSky(),
    makeStars(),
    makeRidge(210, 58, 8, '#142a4e'),
    makeRidge(150, 32, 12, '#0b1a35'),
    makeRidge(98, 13, 31, '#050d1d'),
    makeGrass(),
  );
  return group;
}
