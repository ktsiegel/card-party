import { BoxGeometry, type BufferGeometry, CylinderGeometry, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three/webgpu';
import { normalWorld, mix, positionWorld, smoothstep, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atFeet } from '../animal-light';
import { noise, UNREFLECTED, type Vec3 } from '../shared';
import { fromStage, ink, inSmoke, wash } from './lights';

/** The hall's walls and its roof. */
export const HALL = { side: 17, back: -22, front: 14, height: 11.5 };

/** Bare metal or brick in the dark, with whatever colored light gets there. */
export function lit(color: Vec3): Vec3 {
  const toStage = vec3(0, 5, -13).sub(positionWorld).normalize();
  const stage = normalWorld.dot(toStage).mul(0.6).add(0.4).clamp(0, 1).mul(fromStage(positionWorld));
  const above = normalWorld.y.mul(0.5).add(0.5);
  const light = vec3(0.018, 0.014, 0.04).add(ink(0).mul(stage).mul(0.32)).add(wash(positionWorld.xz).mul(0.7).mul(above.mul(0.8).add(0.2)));
  return inSmoke(color.mul(light), positionWorld);
}

/** A round bar between two points. */
export function bar(from: Vector3, to: Vector3, radius: number, sides = 6): BufferGeometry {
  const line = to.clone().sub(from);
  const geometry = new CylinderGeometry(radius, radius, line.length(), sides, 1);
  const place = new Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), line.normalize()), new Vector3(1, 1, 1));
  return geometry.applyMatrix4(place);
}

/** A truss: four long bars, with a zigzag along each side. */
export function truss(from: Vector3, to: Vector3, size = 0.42, bay = 0.6): BufferGeometry[] {
  const along = to.clone().sub(from);
  const length = along.length();
  along.normalize();
  const right = new Vector3(0, 0, 1);
  if (Math.abs(along.dot(right)) > 0.9) right.set(1, 0, 0);
  const up = new Vector3().crossVectors(along, right).normalize();
  const corner = (i: number, at: number): Vector3 =>
    from.clone().addScaledVector(along, at).addScaledVector(right, (i === 0 || i === 3 ? -0.5 : 0.5) * size).addScaledVector(up, (i < 2 ? -0.5 : 0.5) * size);
  const bays = Math.max(1, Math.round(length / bay));
  return [0, 1, 2, 3].flatMap((i) => [
    bar(corner(i, 0), corner(i, length), 0.032),
    ...Array.from({ length: bays }, (_, j) => bar(corner(j % 2 ? i : (i + 1) % 4, (j / bays) * length), corner(j % 2 ? (i + 1) % 4 : i, ((j + 1) / bays) * length), 0.016, 4)),
  ]);
}

function makeFloor(): Mesh {
  const material = new MeshStandardNodeMaterial({ roughness: 0.75 });
  const at = positionWorld.xz;
  const stains = noise(at.mul(0.035)).r;
  const grit = noise(at.mul(0.31)).a;
  const joint = smoothstep(0.012, 0.03, at.div(4).add(0.5).fract().sub(0.5).abs().mul(4).x.min(at.div(4).add(0.5).fract().sub(0.5).abs().mul(4).y));
  const concrete = vec3(0.2, 0.19, 0.2).mul(stains.mul(0.9).add(0.45)).mul(grit.mul(0.4).add(0.8)).mul(joint.mul(0.5).add(0.5));
  material.colorNode = concrete.mul(atFeet(at));
  material.emissiveNode = inSmoke(lit(concrete.mul(1.2)).mul(atFeet(at)), positionWorld);
  const floor = new Mesh(new PlaneGeometry(HALL.side * 2, HALL.front - HALL.back).rotateX(-Math.PI / 2).translate(0, 0, (HALL.front + HALL.back) / 2), material);
  floor.receiveShadow = true;
  floor.layers.set(UNREFLECTED);
  return floor;
}

function makeWalls(): Mesh {
  const { side, back, front, height } = HALL;
  const depth = front - back;
  const material = new MeshBasicNodeMaterial();
  // Bricks up to a height, and ribbed steel above.
  const across = positionWorld.x.add(positionWorld.z);
  const row = positionWorld.y.div(0.28);
  const brickAt = vec2(across.div(0.75).add(row.floor().mod(2).mul(0.5)), row);
  const cell = brickAt.fract();
  const mortar = smoothstep(0.02, 0.05, cell.x.min(cell.x.oneMinus())).mul(smoothstep(0.06, 0.12, cell.y.min(cell.y.oneMinus())));
  const tone = noise(brickAt.floor().mul(vec2(0.137, 0.291))).r;
  const brick = mix(vec3(0.16, 0.15, 0.15), vec3(0.42, 0.17, 0.12).mul(tone.mul(1.2).add(0.4)), mortar);
  const steel = vec3(0.2, 0.22, 0.25).mul(across.mul(9).sin().mul(0.35).add(0.65)).mul(noise(vec2(across.mul(0.03), positionWorld.y.mul(0.01))).r.add(0.5));
  material.colorNode = lit(mix(brick, steel, smoothstep(4.98, 5.02, positionWorld.y)));
  const walls = new Mesh(
    mergeGeometries([
      new PlaneGeometry(side * 2, height).translate(0, height / 2, back),
      new PlaneGeometry(depth, height).rotateY(Math.PI / 2).translate(-side, height / 2, (front + back) / 2),
      new PlaneGeometry(depth, height).rotateY(-Math.PI / 2).translate(side, height / 2, (front + back) / 2),
      new PlaneGeometry(side * 2, depth).rotateX(Math.PI / 2).translate(0, height, (front + back) / 2),
    ]),
    material,
  );
  walls.layers.set(UNREFLECTED);
  return walls;
}

/** Steel columns along the walls, the roof's beams and the trusses that carry the lamps. */
function makeSteel(): Mesh {
  const { side, back, height } = HALL;
  const parts: BufferGeometry[] = [];
  const box = (size: [number, number, number], at: [number, number, number]) => parts.push(new BoxGeometry(...size).translate(...at));
  for (let z = back + 3; z < 8; z += 6) {
    for (const x of [-side + 0.3, side - 0.3]) {
      box([0.5, height, 0.12], [x, height / 2, z - 0.2]);
      box([0.5, height, 0.12], [x, height / 2, z + 0.2]);
      box([0.1, height, 0.4], [x, height / 2, z]);
    }
    parts.push(...truss(new Vector3(-side, height - 0.6, z), new Vector3(side, height - 0.6, z), 0.9, 1.3));
  }
  parts.push(...truss(new Vector3(-11, 9.1, -12.4), new Vector3(11, 9.1, -12.4)));
  for (const x of [-11, 11]) parts.push(...truss(new Vector3(x, 0, -12.4), new Vector3(x, 9.3, -12.4)));
  for (const x of [-10.5, 10.5]) parts.push(...truss(new Vector3(x, 9.8, -11), new Vector3(x, 9.8, 4)));
  const material = new MeshBasicNodeMaterial();
  material.colorNode = lit(vec3(0.32, 0.33, 0.37));
  const steel = new Mesh(mergeGeometries(parts.map((part) => part.toNonIndexed())), material);
  steel.layers.set(UNREFLECTED);
  return steel;
}

export const makeHall = (): Mesh[] => [makeFloor(), makeWalls(), makeSteel()];
