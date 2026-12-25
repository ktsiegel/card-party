import { BoxGeometry, type BufferGeometry, CylinderGeometry, Float32BufferAttribute, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, Quaternion, SphereGeometry, Vector3 } from 'three/webgpu';
import { atan, attribute, cameraPosition, float, luminance, normalLocal, normalWorld, mix, positionLocal, positionWorld, reflect, smoothstep, step, varying, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atFeet } from '../animal-light';
import { noise, UNREFLECTED, type Vec3 } from '../shared';
import { beat, kick, power } from './beat';
import { size } from './table';
import { fromStage, ink, inSmoke, LASER, MOVERS, onScreen, wash } from './lights';

/** The hall's walls and its roof. */
export const HALL = { side: 17, back: -22, front: 14, height: 11.5 };

/** The mirror ball over the dance floor, and how many tiles it has round its middle. */
const BALL = { at: new Vector3(0, 9.1, -5.5), radius: 0.62, tiles: 28 };
/** Its angle. A whole number of turns fits into the lights' round of 64 beats. */
const spin = beat.mul(Math.PI / 32);

/** The spots of light that the mirror ball throws on the walls and the roof. */
function spots(at: Vec3): Vec3 {
  const way = at.sub(vec3(BALL.at)).normalize();
  const row = way.y.asin().mul(9 / Math.PI * 2);
  // Fewer in the rows near the poles, and always whole ones.
  const count = row.floor().add(0.5).mul(Math.PI / 18).cos().mul(26).ceil();
  const column = atan(way.z, way.x).add(spin).div(Math.PI * 2).mul(count);
  const cell = vec2(column.fract().sub(0.5).mul(1.1), row.fract().sub(0.5));
  const own = noise(vec2(column.floor().mod(count).mul(0.173), row.floor().mul(0.291))).r;
  const color = mix(ink(1), ink(2), smoothstep(0.4, 0.6, own)).mul(0.7).add(0.3);
  // More of them on the walls, but fainter.
  const roof = step(HALL.height - 0.1, at.y);
  // Far from the ball they would grow into big smudges.
  const small = float(8).div(at.sub(vec3(BALL.at)).length()).clamp(0.35, 1);
  return color.mul(smoothstep(small.mul(0.24), small.mul(0.1), cell.length())).mul(smoothstep(roof.mul(0.18).add(0.12), roof.mul(0.2).add(0.4), own)).mul(roof.mul(0.6).add(0.4)).mul(power.min(1.4)).mul(smoothstep(7, 14, cameraPosition.sub(at).length()));
}

/** Bare metal or brick in the dark, with whatever colored light gets there. */
export function lit(color: Vec3): Vec3 {
  const toStage = vec3(0, 5, -13).sub(positionWorld).normalize();
  const stage = normalWorld.dot(toStage).mul(0.6).add(0.4).clamp(0, 1).mul(fromStage(positionWorld));
  const above = normalWorld.y.mul(0.5).add(0.5);
  const night = vec3(0.018, 0.014, 0.04).add(ink(0).mul(stage).mul(0.32)).add(wash(positionWorld.xz).mul(0.7).mul(above.mul(0.8).add(0.2)));
  // When every lamp has one color, what they don't reach is blue and dark.
  const light = mix(night, vec3(luminance(night)).mul(vec3(0.28, 0.34, 0.66)), onScreen.mul(0.36));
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
  // The lamp over the table hardly reaches it, and what does is as cold as the rest.
  material.colorNode = concrete.mul(atFeet(at)).mul(vec3(0.2, 0.17, 0.28)).mul(smoothstep(size.y.add(0.6), size.y.sub(0.8), at.y).mul(0.94).add(0.06));
  // In front of the table, dim patches of light drift by.
  const drift = noise(at.mul(0.05).add(vec2(beat.div(64), 0))).r;
  const patches = mix(ink(2), ink(1), smoothstep(-5, 5, at.x)).mul(smoothstep(0.42, 0.72, drift)).mul(smoothstep(1, 4, at.y)).mul(0.3);
  // The strip round the table shines on it.
  const away = at.abs().sub(size.mul(0.93)).max(0).length();
  const under = ink(0).mul(away.mul(-1.1).exp()).mul(kick.mul(0.3).add(0.7));
  material.emissiveNode = inSmoke(lit(concrete.mul(onScreen.mul(-0.3).add(1.2))).add(concrete.mul(under.mul(0.55).add(patches))).mul(atFeet(at)), positionWorld);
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
  const brick = mix(vec3(0.46, 0.42, 0.42), vec3(0.42, 0.19, 0.14).mul(tone.mul(1.5).add(0.3)), mortar);
  const steel = vec3(0.2, 0.22, 0.25).mul(across.mul(9).sin().mul(0.35).add(0.65)).mul(noise(vec2(across.mul(0.03), positionWorld.y.mul(0.01))).r.add(0.5));
  const surface = mix(brick, steel, smoothstep(4.98, 5.02, positionWorld.y));
  // The lamps on the stage that shine up reach the roof, in patches.
  const aloft = smoothstep(7, 11.5, positionWorld.y).mul(positionWorld.z.add(14).max(0).mul(-0.07).exp()).mul(noise(positionWorld.xz.mul(0.035).add(vec2(beat.div(32), 0))).r.mul(1.6).sub(0.3).max(0));
  // Darker towards the roof.
  material.colorNode = lit(surface).mul(smoothstep(11, 1, positionWorld.y).mul(0.6).add(0.4)).add(inSmoke(surface.mul(mix(ink(1), ink(0), smoothstep(-6, 6, positionWorld.x))).mul(aloft).mul(power.min(1.2)).mul(0.8), positionWorld)).add(inSmoke(surface.mul(0.6).add(0.1).mul(spots(positionWorld)).mul(1.5), positionWorld));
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
  // The housings of the lamps, each turned to where it shines, and the boxes of the lasers.
  for (const { from, to } of MOVERS) {
    const way = new Vector3(to[0], 0, to[1]).sub(from).normalize();
    parts.push(new CylinderGeometry(0.17, 0.25, 0.62, 12).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, -1, 0), way)).translate(...from.clone().addScaledVector(way, -0.3).toArray()));
    parts.push(bar(from.clone().addScaledVector(way, -0.3), from.clone().setY(height - 0.6), 0.04));
  }
  for (const x of [-LASER.x, LASER.x]) {
    box([0.5, 0.34, 0.6], [x + Math.sign(x) * 0.2, LASER.y, LASER.z]);
    parts.push(bar(new Vector3(x, LASER.y, LASER.z), new Vector3(x, height, LASER.z), 0.04));
  }
  const material = new MeshBasicNodeMaterial();
  material.colorNode = lit(vec3(0.32, 0.33, 0.37));
  const steel = new Mesh(mergeGeometries(parts.map((part) => part.toNonIndexed())), material);
  steel.layers.set(UNREFLECTED);
  return steel;
}

/** What shines out of the lamps on the trusses. */
function makeLenses(): Mesh {
  const lenses = MOVERS.map(({ from, color }) => {
    const lens = new SphereGeometry(0.2, 10, 8).translate(from.x, from.y, from.z);
    return lens.setAttribute('aInk', new Float32BufferAttribute(new Array(lens.getAttribute('position').count).fill(color), 1));
  });
  const material = new MeshBasicNodeMaterial();
  const color = varying(ink(attribute('aInk', 'float').toInt()));
  material.colorNode = color.mul(0.9).add(0.35).mul(kick.mul(0.3).add(0.8));
  const mesh = new Mesh(mergeGeometries(lenses), material);
  mesh.layers.set(UNREFLECTED);
  return mesh;
}

/** Tubes of light under the roof's trusses. A glow runs over them from the stage to the back of the hall. */
function makeTubes(): Mesh {
  const tubes: BufferGeometry[] = [];
  for (let z = HALL.back + 9; z < 3; z += 6) for (const x of [-12.4, -7.4, -2.4, 2.4, 7.4, 12.4]) tubes.push(bar(new Vector3(x - 2, HALL.height - 1.15, z), new Vector3(x + 2, HALL.height - 1.15, z), 0.035));
  const material = new MeshBasicNodeMaterial();
  // Two bars from one glow to the next, as slow as breathing.
  const glow = beat.sub(positionWorld.z.add(13).div(6)).sub(positionWorld.x.abs().mul(0.05)).div(8).mul(Math.PI * 2).cos().mul(0.5).add(0.5).pow(3).max(onScreen.mul(0.7));
  const color = mix(ink(0), ink(1), smoothstep(-0.2, 0.2, positionWorld.x.abs().sub(5)));
  material.colorNode = inSmoke(color.mul(glow.mul(1.7).add(0.22)).mul(power.min(2.2).mul(0.5).add(0.5)), positionWorld);
  const mesh = new Mesh(mergeGeometries(tubes), material);
  mesh.layers.set(UNREFLECTED);
  return mesh;
}

/** The mirror ball. Every tile is flat, and flares up when it throws a lamp's light at us. */
function makeBall(): Mesh {
  const { at, radius, tiles } = BALL;
  const material = new MeshBasicNodeMaterial();
  const row = normalLocal.y.asin().div(Math.PI).mul(tiles / 2).toVar();
  const middle = row.floor().add(0.5).div(tiles / 2).mul(Math.PI);
  const count = middle.cos().mul(tiles).ceil();
  const column = atan(normalLocal.z, normalLocal.x).add(spin).div(Math.PI * 2).mul(count).toVar();
  const angle = column.floor().add(0.5).div(count).mul(Math.PI * 2).sub(spin);
  const facet = vec3(angle.cos().mul(middle.cos()), middle.sin(), angle.sin().mul(middle.cos()));
  const thrown = reflect(positionWorld.sub(cameraPosition).normalize(), facet);
  const own = noise(vec2(column.floor().mod(count).mul(0.371), row.floor().mul(0.213))).r;
  const lamps = [vec3(-0.6, 0.25, -0.75), vec3(0.55, 0.5, -0.65), vec3(0.2, 0.1, 0.95), vec3(-0.75, -0.3, 0.55)].map((way, i) =>
    ink(i % 3).mul(thrown.dot(way.normalize()).clamp(0, 1).pow(14)));
  const seam = smoothstep(0.03, 0.12, row.fract().min(row.fract().oneMinus())).mul(smoothstep(0.03, 0.12, column.fract().min(column.fract().oneMinus())));
  const dim = mix(ink(0), ink(1), thrown.x.mul(0.5).add(0.5)).mul(own.mul(0.3).add(0.05)).add(0.03);
  const flare = lamps.reduce((sum, each) => sum.add(each)).mul(own.mul(2).add(0.8)).mul(kick.mul(0.4).add(1));
  // What is above the ball is its rod.
  material.colorNode = mix(vec3(0.02), dim.add(flare).mul(seam.mul(0.85).add(0.15)), smoothstep(radius * 1.02, radius, float(positionLocal.length())));
  const mesh = new Mesh(mergeGeometries([new SphereGeometry(radius, 36, 24), new CylinderGeometry(0.02, 0.02, 2, 5).translate(0, radius + 1, 0)]), material);
  mesh.position.copy(at);
  mesh.layers.set(UNREFLECTED);
  return mesh;
}

export const makeHall = (): Mesh[] => [makeFloor(), makeWalls(), makeSteel(), makeLenses(), makeTubes(), makeBall()];
