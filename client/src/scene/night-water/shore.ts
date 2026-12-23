import { BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { attribute, cameraPosition, exp, float, mix, normalize, positionGeometry, positionWorld, smoothstep, vec2, vec3 } from 'three/tsl';
import { flash, noise, seededRandom, time, tint } from '../shared';
import { HAZE, lightInAir, WATER_LEVEL } from './lake';
import { MOON, moonGlow } from './sky';

interface Ridge {
  distance: number;
  height: number;
  seed: number;
  tone: string;
  /** Height of the trees that roughen the skyline. */
  trees: number;
  /** How much its spurs and gullies show. */
  relief: number;
  /** How much snow lies near the top. */
  snow: number;
}

/** One line of hills. Its foot dissolves into the haze, which is what makes it look far away. */
function makeRidge({ distance, height, seed, tone, trees, relief, snow }: Ridge): Mesh {
  const segments = 1200;
  const width = distance * 3.4;
  const geometry = new PlaneGeometry(width, 1, segments, 1);
  const position = geometry.getAttribute('position');
  const crests = new Float32Array(position.count);
  const random = seededRandom(seed);
  const waves = Array.from({ length: 13 }, (_, i) => ({ rate: 1.7 ** i * 1.3, phase: random() * 40, size: 0.62 ** i }));
  // Firs along the crest: spires of all heights, in stands with clearings between.
  const tips = Array.from({ length: segments + 1 }, (_, i) => (i % 2 ? 0.3 + random() ** 1.6 * 0.7 : 0.12 * random()));
  const wood = (i: number): number => tips[i]! * Math.max(0.15, Math.min(1, 0.65 + Math.sin(i * 0.031 + seed) * 0.5 + Math.sin(i * 0.093) * 0.35));
  for (let i = 0; i <= segments; i++) {
    const across = i / segments - 0.5;
    let crest = 0;
    for (const wave of waves) crest += (1 - Math.abs(Math.sin(across * wave.rate * 6 + wave.phase))) * wave.size;
    // Lower in the middle, leaving open sky for the fireworks.
    const valley = 0.42 + 0.58 * Math.min(1, Math.abs(across + 0.03) * 5.5) ** 1.4;
    const top = WATER_LEVEL + crest * 0.42 * height * valley + wood(i) * trees;
    position.setY(i, top);
    position.setY(i + segments + 1, WATER_LEVEL - 16);
    crests[i] = crests[i + segments + 1] = top;
  }
  geometry.setAttribute('aCrest', new BufferAttribute(crests, 1));

  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  const rise = positionWorld.y.sub(WATER_LEVEL).div(height);
  const below = attribute('aCrest', 'float').sub(positionWorld.y).div(height);
  const across = positionWorld.x.div(height);
  const drift = noise(vec2(positionWorld.x.div(distance).mul(0.7).add(time.mul(0.002)), rise.mul(0.35))).r;
  const clear = smoothstep(-0.05, 0.75, rise.add(drift.sub(0.5).mul(0.55)));

  // Spurs and gullies run down from the crest, meandering a little. The side of each that faces
  // the light is paler, which gives the hills their bulk.
  const meander = noise(vec2(across.mul(0.09), below.mul(0.3).add(seed * 0.13))).a.sub(0.5);
  const spurs = noise(vec2(across.mul(0.15).add(meander.mul(0.34)), below.mul(0.27).add(seed * 0.31)));
  const lean = spurs.g.mul(1.5 * relief).clamp(-1, 1);
  const moonward = positionWorld.x.add(MOON.x.div(MOON.z).mul(distance)).div(distance * 0.3).clamp(-1, 1);
  const toMoon = normalize(positionWorld.sub(cameraPosition));
  const glow = moonGlow(toMoon);
  const lit = lean.mul(moonward).mul(0.5).add(0.5).clamp(0, 1).pow(2);
  const upper = smoothstep(0.5, 0, below).mul(clear);
  const edge = exp(below.mul(-70)).mul(lit);
  const snowline = smoothstep(0.1, -0.12, below.add(spurs.r.sub(0.5).mul(0.55))).mul(smoothstep(0.42, 0.75, rise)).mul(snow);

  const toFlash = positionWorld.xy.sub(flash.position.xy).div(distance * 0.32);
  const flashed = float(1).div(toFlash.dot(toFlash).add(1)).mul(lean.mul(toFlash.x.clamp(-1, 1)).mul(0.6).add(0.5).clamp(0, 1));
  material.colorNode = mix(HAZE, tint(tone).mul(lit.mul(1.7).add(0.35)), clear)
    .add(vec3(0.02, 0.05, 0.1).mul(lit.mul(upper)))
    .add(glow.mul(edge.mul(0.5).add(0.16)))
    .add(vec3(0.045, 0.062, 0.09).mul(snowline.mul(lit.add(0.35))))
    .add(flash.color.rgb.mul(flashed.mul(clear).mul(0.035).add(clear.oneMinus().mul(0.016))));
  const ridge = new Mesh(geometry, material);
  ridge.position.z = -distance;
  ridge.frustumCulled = false;
  return ridge;
}

/** Pampas grass on both banks: dark clumps that frame the water and give the eye a middle distance. */
function makeGrass(): Mesh {
  const random = seededRandom(21);
  const place: number[] = [];
  const shape: number[] = [];
  const strand: number[] = [];
  function addBlade(at: readonly number[], form: readonly number[], hair: readonly number[]): void {
    place.push(...at);
    shape.push(...form);
    strand.push(...hair);
  }
  for (let clump = 0; clump < 34; clump++) {
    const side = clump % 5 < 3 ? -1 : 1;
    const spread = random() ** 1.3;
    const [x, z] = [side * (6.9 + spread * 7.2), -7.5 - random() * 2.6 - spread * 1.2];
    const tall = 0.75 + random() * 0.5;
    for (let i = 0; i < 30; i++) {
      // Blades lean out from the middle of their clump.
      const direction = random() * 6.28;
      const out = random() ** 0.7;
      const at = [x + Math.cos(direction) * out * 0.42, WATER_LEVEL - 0.1, z + Math.sin(direction) * out * 0.3, direction];
      const plume = i < 2 && clump % 3 > 0;
      // The last few are short and broad, and hide where the rest meet the water.
      const tuft = i > 23;
      const height = (plume ? 2.7 + random() * 0.7 : tuft ? 0.45 + random() * 0.4 : 1.1 + random() * 1.5) * tall;
      const form = [height, plume ? 0.022 : tuft ? 0.1 : 0.035 + random() * 0.035, (plume ? 0.2 : 0.3) + out * 0.5 + random() * 0.25, plume ? 1 : 0];
      addBlade(at, form, [0, 0, 0, random()]);
      if (!plume) continue;
      // The feathery head: fine strands that leave the stalk in turn and droop with the wind.
      for (let j = 0; j < 22; j++) {
        const along = j / 21;
        addBlade(at, form, [0.74 + along * 0.25, 0.46 - along * 0.2 + random() * 0.1, direction + (random() - 0.5) * 2.4, random()]);
      }
    }
  }

  const blade = new PlaneGeometry(1, 1, 1, 7);
  blade.translate(0, 0.5, 0);
  const geometry = new InstancedBufferGeometry();
  geometry.index = blade.index;
  geometry.setAttribute('position', blade.getAttribute('position'));
  geometry.setAttribute('aPlace', new InstancedBufferAttribute(new Float32Array(place), 4));
  geometry.setAttribute('aShape', new InstancedBufferAttribute(new Float32Array(shape), 4));
  geometry.setAttribute('aStrand', new InstancedBufferAttribute(new Float32Array(strand), 4));
  geometry.instanceCount = place.length / 4;

  const at = attribute('aPlace', 'vec4');
  const form = attribute('aShape', 'vec4');
  const hair = attribute('aStrand', 'vec4');
  const isHair = hair.y.greaterThan(0).select(float(1), float(0));
  const up = positionGeometry.y;
  // A strand starts part of the way up its stalk and moves with it.
  const along = mix(up, hair.x, isHair);
  const gust = time.mul(0.31).add(at.x.mul(0.25)).sin().mul(0.09);
  const breeze = time.mul(0.8).add(at.x.mul(0.9)).add(at.w).sin().mul(0.05).add(gust);
  const bend = form.z.add(breeze).mul(along.pow(2)).mul(form.x).mul(0.55);
  const reach = hair.y.mul(up);
  const sway = time.mul(1.3).add(hair.w.mul(5)).add(at.x).sin().mul(0.05).add(gust);
  const leaf = form.y.mul(up.pow(3).oneMinus()).mul(mix(0.12, 1, smoothstep(0, 0.4, up)));
  const width = mix(leaf, up.oneMinus().mul(0.02).add(0.006), isHair);

  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  material.positionNode = vec3(
    at.x.add(at.w.cos().mul(bend)).add(hair.z.cos().mul(0.55).add(sway).mul(reach)).add(positionGeometry.x.mul(width)),
    at.y.add(along.mul(form.x)).sub(bend.mul(form.z).mul(0.35)).add(reach.mul(up.mul(0.9).oneMinus())),
    at.z.add(at.w.sin().mul(bend)).add(hair.z.sin().mul(0.4).mul(reach)),
  );
  // Dark where the blades crowd together, with a crease down the middle of each leaf.
  const crease = mix(positionGeometry.x.mul(1.6).add(0.85).clamp(0.45, 1.3), 1, isHair);
  const open = along.mul(form.x).mul(0.42).clamp(0, 1).pow(1.4).mul(0.97).add(0.03);
  const straw = mix(mix(vec3(0.01, 0.022, 0.024), vec3(0.03, 0.03, 0.018), hair.w), vec3(0.085, 0.07, 0.055), isHair);
  const fromMoon = vec3(0.32, 0.5, 0.82).mul(positionWorld.x.div(14).add(0.75).clamp(0.4, 1.4));
  material.colorNode = straw.mul(open.mul(crease)).mul(lightInAir(positionWorld).mul(3.4).add(fromMoon));

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** Three lines of hills behind one another, and the grass on the near banks. */
export function makeShore(): Mesh[] {
  return [
    makeRidge({ distance: 210, height: 58, seed: 8, tone: '#142a4e', trees: 0, relief: 1.2, snow: 1 }),
    makeRidge({ distance: 150, height: 32, seed: 12, tone: '#0b1a35', trees: 0.55, relief: 0.5, snow: 0 }),
    makeRidge({ distance: 98, height: 13, seed: 31, tone: '#050d1d', trees: 0.95, relief: 0.08, snow: 0 }),
    makeGrass(),
  ];
}
