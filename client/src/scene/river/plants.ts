import { DoubleSide, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { attribute, mix, normalize, positionGeometry, positionWorld, smoothstep, uv, varying, vec3 } from 'three/tsl';
import { noise, seededRandom, time, tint, UNREFLECTED } from '../shared';
import { alongBanks, inAir, spun } from './banks';
import { curve, RIVER, SHALLOWS, SUN, travel } from './course';

/** Reeds with brown heads and tufts of grass at the water's edge, in uneven clumps. */
export function makeReeds(): Mesh {
  const random = seededRandom(31);
  const [places, looks]: [number[][], number[][]] = [[], []];
  for (let clump = 0; clump < 120; clump++) {
    const side = clump % 2 ? 1 : -1;
    const along = (clump + random()) * 1.1;
    const tall = clump % 3 ? 0.6 + random() * 0.4 : 1.1 + random() * 0.7;
    for (let i = 0; i < 13; i++) {
      const head = clump % 3 === 0 && i < 3;
      places.push([side, (random() - 0.42) * 0.9, along + (random() - 0.5) * 1.3, tall * (head ? 1.25 : 0.55 + random() * 0.6)]);
      looks.push([random() * 6.28, head ? 0.06 : 0.25 + random() * 0.4, head ? 1 : 0, random()]);
    }
  }
  // Tufts all over the grass behind them.
  for (let tuft = 0; tuft < 260; tuft++) {
    const [inland, along] = [0.7 + random() ** 1.6 * 6, random() * 132];
    for (let i = 0; i < 6; i++) {
      places.push([tuft % 2 ? 1 : -1, inland + (random() - 0.5) * 0.4, along + (random() - 0.5) * 0.5, 0.28 + random() * 0.34]);
      looks.push([random() * 6.28, 0.5 + random() * 0.5, 0, random() * 0.6]);
    }
  }
  const blade = new PlaneGeometry(1, 1, 1, 5).translate(0, 0.5, 0);
  const { mesh, material, at, size, look } = alongBanks(blade, places, looks);
  material.side = DoubleSide;
  const [turn, lean, head, seed] = [look.x, look.y, look.z, look.w];
  const up = positionGeometry.y;
  const breeze = time.mul(1.1).add(at.x).add(turn).sin().mul(0.05);
  const bend = lean.add(breeze).mul(up.pow(2)).mul(size);
  // A cattail is a thin stalk with a thick brown head near its tip.
  const cattail = mix(0.018, 0.085, smoothstep(0.7, 0.73, up).mul(smoothstep(0.96, 0.93, up)));
  const width = mix(up.pow(2.5).oneMinus().mul(0.055), cattail, head);
  material.positionNode = vec3(at.x.add(turn.cos().mul(bend)).add(positionGeometry.x.mul(width)), at.y.sub(0.12).add(up.mul(size)).sub(bend.mul(lean).mul(0.4)), at.z.add(turn.sin().mul(bend)));
  const high = varying(up);
  const leaf = mix(tint('#101c08'), mix(tint('#5d6a1c'), tint('#9a7a24'), varying(seed)), high.max(0).pow(1.3));
  const brown = smoothstep(0.71, 0.73, high).mul(smoothstep(0.95, 0.94, high)).mul(varying(head));
  material.colorNode = inAir(mix(leaf, tint('#3a1c0a'), brown));
  return mesh;
}

/** Smooth, wet stones along the shore. */
export function makeRocks(): Mesh {
  const random = seededRandom(44);
  const [places, looks]: [number[][], number[][]] = [[], []];
  for (let i = 0; i < 54; i++) {
    const along = Math.floor(i / 3) * 7.3 + random() * 2.4;
    const [inland, size] = [(random() - 0.62) * 1.5, 0.22 + random() ** 2 * 0.75];
    const look = [random() * 6.28, 0.5 + random() * 0.35, 0.75 + random() * 0.5, random()];
    places.push([i % 6 < 3 ? -1 : 1, Math.max(inland, size * Math.max(1, look[2]!) - SHALLOWS), along, size]);
    looks.push(look);
  }
  const { mesh, material, at, size, look } = alongBanks(new IcosahedronGeometry(1, 2), places, looks);
  const dents = positionGeometry.mul(2.3).add(look.w.mul(40)).sin();
  const lumpy = positionGeometry.mul(dents.x.mul(dents.y).add(dents.z.mul(dents.x)).mul(0.08).add(1));
  material.positionNode = at.add(spun(lumpy.mul(vec3(look.z, look.y, 1)), look.x).mul(size));
  const facing = varying(normalize(spun(positionGeometry, look.x)));
  const wet = smoothstep(0.02, 0.2, positionWorld.y.sub(RIVER)).mul(0.6).add(0.4);
  const speckle = noise(varying(positionGeometry.xy.add(positionGeometry.z)).mul(0.4)).r;
  const lit = facing.dot(vec3(SUN)).mul(0.5).add(0.5).pow(2).mul(0.8);
  const stone = mix(tint('#17191a'), tint('#5c5a52'), facing.y.mul(0.5).add(0.5).mul(speckle.add(0.4))).add(vec3(0.34, 0.17, 0.05).mul(lit));
  material.colorNode = inAir(stone.mul(wet));
  return mesh;
}

/** Fallen willow leaves, which the current carries past us. */
export function makeLeaves(): Mesh {
  const random = seededRandom(52);
  const leaves = Array.from({ length: 44 }, () => [(random() - 0.5) * 19, random(), 0.8 + random() * 0.5, random() * 6.28]);
  const geometry = new InstancedBufferGeometry();
  const leaf = new PlaneGeometry(0.34, 0.13, 2, 2);
  geometry.index = leaf.index;
  geometry.setAttribute('position', leaf.getAttribute('position'));
  geometry.setAttribute('uv', leaf.getAttribute('uv'));
  geometry.setAttribute('aPlace', new InstancedBufferAttribute(new Float32Array(leaves.flat()), 4));
  geometry.instanceCount = leaves.length;
  const place = attribute('aPlace', 'vec4');
  const far = place.y.add(travel.mul(place.z).mul(0.0085)).fract();
  const z = far.mul(66).sub(58);
  const turn = place.w.add(time.mul(place.z.sub(1.05)).mul(0.3));
  const size = place.z.mul(far.mul(8).min(1)).mul(z.mul(-0.02).add(1));
  const flat = vec3(positionGeometry.x, positionGeometry.x.mul(positionGeometry.x).mul(0.5), positionGeometry.y);
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  material.positionNode = spun(flat, turn).mul(size).add(vec3(place.x.add(curve(z)).add(time.mul(0.2).add(place.w).sin().mul(0.25)), RIVER + 0.014, z));
  const at = uv().sub(0.5).mul(2);
  material.maskNode = at.y.abs().lessThan(at.x.mul(at.x).oneMinus());
  const vein = smoothstep(0, 0.16, at.y.abs()).mul(0.35).add(0.65);
  material.colorNode = inAir(mix(tint('#8f8a2a'), tint('#c4782a'), varying(place.w.mul(3).fract())).mul(vein).mul(0.7));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  return mesh;
}
