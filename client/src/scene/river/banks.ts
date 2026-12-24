import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { attribute, cameraPosition, mix, normalize, positionGeometry, positionWorld, smoothstep, varying, vec2, vec3 } from 'three/tsl';
import { flash, type Float, noise, tint, type Vec3 } from '../shared';
import { curve, haze, RIVER, shore, thickness, travel } from './course';

/** What stands on the banks comes round again after this distance, far out of sight. */
const LOOP = 132;
const NEAREST = 7;

/** The height of the land above the river, by distance from the shore. It goes on under water. */
export const land = (inland: Float): Float => inland.max(0).mul(0.42).add(inland.min(0).mul(0.5)).sub(inland.max(0).pow(2).mul(0.012));

/** Where something on a bank is now, from its side, its distance inland and its place along the river. The last number is its size, 0 as it appears far away. */
export function onBank(side: Float, inland: Float, along: Float): { at: Vec3; grown: Float } {
  const far = along.add(travel).div(LOOP).fract();
  const z = far.mul(LOOP).sub(LOOP - NEAREST);
  const x = curve(z).add(side.mul(shore(side, z.sub(travel)).add(inland)));
  return { at: vec3(x, land(inland.min(14)).add(RIVER), z), grown: far.mul(14).min(1) };
}

/** How something on the land looks from here: its own color in the evening light, with air in between. */
export function inAir(color: Vec3): Vec3 {
  const offset = positionWorld.sub(cameraPosition);
  const toFlash = positionWorld.sub(flash.position);
  const flashed = flash.color.rgb.div(toFlash.dot(toFlash).mul(0.004).add(1));
  return mix(color.add(color.add(0.01).mul(flashed).mul(1.6)), haze(normalize(offset)).mul(0.62), thickness(offset.length()));
}

/** Everything of one kind along the banks. `place` is its side, distance inland, place along the river and size, and `look` up to the kind. */
export function alongBanks(shape: BufferGeometry, places: number[][], looks: number[][]) {
  const geometry = new InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const [name, values] of Object.entries(shape.attributes)) geometry.setAttribute(name, values);
  geometry.setAttribute('aPlace', new InstancedBufferAttribute(new Float32Array(places.flat()), 4));
  geometry.setAttribute('aLook', new InstancedBufferAttribute(new Float32Array(looks.flat()), 4));
  geometry.instanceCount = places.length;
  const place = attribute('aPlace', 'vec4');
  const { at, grown } = onBank(place.x, place.y, place.z);
  const material = new MeshBasicNodeMaterial();
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, material, at, size: place.w.mul(grown), look: attribute('aLook', 'vec4') };
}

/** Turns a point round the vertical. */
export const spun = (point: Vec3, turn: Float): Vec3 =>
  vec3(point.x.mul(turn.cos()).add(point.z.mul(turn.sin())), point.y, point.z.mul(turn.cos()).sub(point.x.mul(turn.sin())));

/** The two banks: wet earth at the water's edge, then grass. Rows of points move with the land until the next takes their place. */
export function makeBanks(): Mesh {
  const out = [-1.6, -0.3, 0.1, 0.5, 1.2, 2.4, 5, 10, 26];
  const [rows, step] = [112, 1.1];
  const [places, index]: [number[], number[]] = [[], []];
  for (const side of [-1, 1]) {
    for (let row = 0; row <= rows; row++) {
      out.forEach((inland, i) => {
        const corner = places.length / 3;
        places.push(side, inland, 5 - row * step);
        if (row === rows || i === out.length - 1) return;
        const [a, b, c, d] = [corner, corner + 1, corner + out.length, corner + out.length + 1];
        index.push(...(side > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
      });
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setIndex(index);

  const [side, inland] = [positionGeometry.x, positionGeometry.y];
  const z = positionGeometry.z.add(travel.div(step).fract().mul(step));
  const along = z.sub(travel);
  const material = new MeshBasicNodeMaterial();
  const lumps = along.mul(0.9).add(inland.mul(1.7)).sin().mul(along.mul(0.37).sub(inland).sin()).mul(inland.max(0).min(2)).mul(0.13);
  material.positionNode = vec3(curve(z).add(side.mul(shore(side, along).add(inland))), land(inland).add(lumps).add(RIVER), z);
  const ground = varying(vec2(along, inland));
  const [large, small] = [noise(ground.mul(vec2(0.035, 0.07))).r, noise(ground.mul(vec2(0.17, 0.28))).a];
  const earth = mix(tint('#0d0a06'), tint('#33240f'), small);
  const grass = mix(tint('#10251a'), tint('#4a5a1e'), large.sub(0.3).mul(2).add(small.sub(0.5)).clamp(0, 1));
  const edge = smoothstep(0.15, 0.75, ground.y.add(small.sub(0.5).mul(0.9)));
  // Wet where the river laps at it.
  const dry = smoothstep(-0.05, 0.4, ground.y).mul(0.65).add(0.35);
  material.colorNode = inAir(mix(earth, grass, edge).mul(dry).mul(0.8));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** A line of wooded hills beyond the river's last bend. */
export function makeHills(): Mesh {
  const segments = 500;
  const geometry = new PlaneGeometry(520, 1, segments, 1);
  const position = geometry.getAttribute('position');
  for (let i = 0; i <= segments; i++) {
    const x = position.getX(i) / 40;
    const crest = 9 + 5 * Math.sin(x * 1.1 + 0.6) + 3 * Math.sin(x * 2.7 + 2) + Math.sin(x * 23) * 0.5 + Math.sin(x * 61) * 0.4;
    position.setY(i, crest);
    position.setY(i + segments + 1, -2);
  }
  const material = new MeshBasicNodeMaterial();
  const direction = normalize(positionWorld.sub(cameraPosition));
  material.colorNode = mix(haze(direction).mul(0.6), tint('#26332e'), smoothstep(-2, 20, positionWorld.y).mul(0.5).add(0.1));
  const hills = new Mesh(geometry, material);
  hills.position.z = -170;
  return hills;
}
