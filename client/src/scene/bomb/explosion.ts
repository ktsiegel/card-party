import {
  Bone,
  Box3,
  BoxGeometry,
  type BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three/webgpu';
import { uniform } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Quality } from '../quality';
import { type Setting, TABLE_TOP, type Wreck } from '../setting';
import { seededRandom, type Solid, UNREFLECTED } from '../shared';
import { breakBase, breakTop, brokenWood, openWood } from './break';
import { makeFire } from './fire';
import { Block, type BlockOptions, Debris, fitShape, GRAVITY, type Shape, STEP } from './debris';

/** What the blast throws about, besides the table. */
export interface Around {
  /**
   * Whatever lies on the table, and where it lies when the last wrong card is played. Each solid mesh in it flies
   * off by itself; labels and flat marks disappear. Its size and order decide how the whole wreck lies, so they
   * must not depend on what only some players may know.
   */
  loose: Object3D[];
  /** The animals round the table, which the pieces bounce off. */
  animals(): Solid[];
}

export interface Explosion {
  group: Group;
  /** Breaks the table up where it stands, and works out how each piece will fly from the bomb. Nothing shows yet. */
  prepare(bomb: Mesh, at: Vector3, quality: Quality): void;
  /** How every piece will come to rest is worked out. */
  readonly ready: boolean;
  /** Works ahead for some milliseconds, so that there is less to do while the pieces fly. */
  workAhead(budget: number): void;
  /** Takes away the table and what was on it, for when the wreck isn't ready yet. */
  vanish(): void;
  /** Has the pieces drawn once they are prepared, too small to see and with the table still there, so that the shaders get ready. */
  warmUp(): void;
  /** Call it in every frame after `warmUp`. Each adds one thing to draw, as all at once would hold up the picture. False when there are no more. */
  warmNext(): boolean;
  /** Shows the wreck at an age in seconds. */
  show(age: number): void;
  /** Puts everything back as it was. */
  clear(): void;
}

/** Something that flies. */
interface Piece {
  object: Object3D;
  block: Block;
  scale: Vector3;
  /** The copies that it is one of. `object` then only holds its place. */
  copies?: InstancedMesh;
  copy?: number;
}

const CHIPS = 34;
/** The most loose things that fly, as each costs time. The rest, at the bottom of the draw pile, just disappear. */
const MOST_LOOSE = 60;
const chip = new BoxGeometry(1, 0.12, 0.2);
const chipWood = new MeshStandardNodeMaterial({ color: '#8a5426', roughness: 0.9, emissive: '#8a5426', emissiveIntensity: 0.05 });

function setUp<Kind extends Mesh>(mesh: Kind): Kind {
  mesh.castShadow = mesh.receiveShadow = true;
  // It is all over the place, so there is no point in looking whether it is in view.
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  return mesh;
}

/** Makes a flat piece thinner, and its sides slant, so that it can't stand on them. */
function sharpen([bottom, top]: Shape): Shape {
  const middle = [...bottom, ...top].reduce((sum, corner) => sum.add(corner), new Vector3()).divideScalar(bottom.length * 2);
  const [low, high] = [bottom, top].map((side, i) => side.map((corner) => {
    const share = i ? 0.8 : 1;
    return new Vector3(MathUtils.lerp(middle.x, corner.x, share), MathUtils.lerp(middle.y, corner.y, 0.4), MathUtils.lerp(middle.z, corner.z, share));
  }));
  return [low!, high!];
}

/** Draws many shapes in one go, each moved by a bone of its own. */
function rig(shapes: BufferGeometry[], material: Material): SkinnedMesh {
  shapes.forEach((shape, i) => {
    const corners = [...Array(shape.getAttribute('position').count).keys()];
    shape.setAttribute('skinIndex', new Uint16BufferAttribute(corners.flatMap(() => [i, 0, 0, 0]), 4));
    shape.setAttribute('skinWeight', new Float32BufferAttribute(corners.flatMap(() => [1, 0, 0, 0]), 4));
  });
  const mesh = new SkinnedMesh(mergeGeometries(shapes), material);
  const bones = shapes.map(() => new Bone());
  mesh.add(...bones);
  mesh.bind(new Skeleton(bones));
  return setUp(mesh);
}

/** The meshes in an object. What hangs on one stays behind. */
function meshesIn(object: Object3D): Mesh[] {
  if (!object.visible) return [];
  return object instanceof Mesh ? [object] : object.children.flatMap(meshesIn);
}

/** Sends a block off: heavy ones low and near, light ones high and far, and some into the water behind. */
function launch({ p, v, w, half, mass, flutter }: Block, lift: number, swims: boolean, blast: Vector3, animals: Solid[], landed: Vector3[], widest: number, back: number, random: () => number): void {
  const away = Math.atan2(p.z - blast.z, p.x - blast.x);
  const heft = Math.min(1, mass / 0.35);
  v.y = (3.6 + random() * 3.6 + 2.2 / (1 + Math.hypot(p.x - blast.x, p.z - blast.z))) * lift * (1.1 - 0.2 * heft);
  const flight = (v.y + Math.sqrt(v.y ** 2 + 2 * GRAVITY * Math.max(0.1, p.y))) / GRAVITY;
  // Of a few likely spots, the one with the most room, and no animal on the way.
  let to = new Vector3();
  let most = -Infinity;
  for (let i = 0; i < 10; i++) {
    const angle = away + (random() - 0.5) * 2;
    const reach = (0.6 + random() * 2.6) * (1.25 - 0.5 * heft);
    const spot = swims
      ? new Vector3(MathUtils.clamp(p.x * 0.8 + (random() - 0.5) * 6, -5.5, 5.5), 0, back - 1.6 - random() * 4)
      : new Vector3(MathUtils.clamp(p.x * 0.85 + Math.cos(angle) * reach, -widest, widest), 0, MathUtils.clamp(p.z * 0.7 - 0.4 + Math.sin(angle) * reach, back + 0.9, 2.4));
    let room = Math.min(3, ...landed.map((other) => other.distanceTo(spot)));
    const [dx, dz] = [spot.x - p.x, spot.z - p.z];
    for (const { x, z, radius } of animals) {
      const along = MathUtils.clamp(((x - p.x) * dx + (z - p.z) * dz) / Math.max(0.01, dx ** 2 + dz ** 2), 0, 1);
      const miss = Math.hypot(p.x + dx * along - x, p.z + dz * along - z) - radius - Math.max(half.x, half.y, half.z) * 0.7;
      room += Math.min(0, miss) * 2;
    }
    if (room > most) [most, to] = [room, spot];
  }
  landed.push(to);
  v.x = (to.x - p.x) / flight;
  v.z = (to.z - p.z) / flight;
  // The air holds cards back.
  if (flutter) v.multiplyScalar(1.45);
  w.set(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5).normalize().multiplyScalar((2 + random() * 5) * (1.2 - 0.5 * heft));
}

export function makeExplosion({ table, landing, wreck }: Pick<Setting, 'table' | 'landing' | 'wreck'>, { loose, animals }: Around): Explosion {
  const top = table[0]!;
  const blast = uniform(new Vector3());
  const age = uniform(0);
  const broken: ReturnType<Wreck> = wreck?.(blast, age) ?? {
    chip: { geometry: chip, material: chipWood },
    parts: table.map((part) =>
      part === top
        ? { material: brokenWood(top, blast, age), slab: true, pieces: () => breakTop(top, seededRandom(11)) }
        : { material: openWood(part), slab: false, pieces: () => breakBase(part) }),
  };
  const chips = new InstancedMesh(broken.chip.geometry, broken.chip.material, CHIPS);
  /** Copies of the loose things. */
  const strewn = new Group();
  const fire = makeFire(landing);
  const group = new Group().add(chips, strewn, fire.group);
  group.visible = false;
  setUp(chips);

  let wood: { mesh: SkinnedMesh; shapes: Shape[] }[] = [];
  let brokenAs = '';
  /** Frees what the graphics keep for something that was drawn. Three.js would keep it for as long as its material. */
  const free = (object: Object3D): void => object.traverse((each) => {
    if (each instanceof InstancedMesh) each.dispose(); // Its places too.
    else each.dispatchEvent({ type: 'dispose' } as never);
  });
  /** Breaks the table where it stands, again only if its shape has changed. */
  function breakTable(at: Vector3): void {
    const now = [...at, ...table.map(({ geometry }) => geometry.uuid), ...top.matrixWorld.elements].join();
    if (now === brokenAs) return;
    brokenAs = now;
    for (const { mesh } of wood) {
      mesh.removeFromParent();
      free(mesh);
      mesh.geometry.dispose();
      mesh.skeleton.dispose();
    }
    wood = broken.parts.map(({ material, slab, thin, pieces }) => {
      const shapes = pieces(at);
      return { mesh: rig(shapes, material), shapes: shapes.map((piece) => (thin ? sharpen : (shape: Shape) => shape)(fitShape(piece, new Vector3(1, 1, 1), slab))) };
    });
    group.add(...wood.map(({ mesh }) => mesh));
  }

  let pieces: Piece[] = [];
  let debris: Debris | undefined;
  /** Every piece lies where it ends up. */
  let settled = false;
  /** What the pieces take the place of, and what of it is hidden while they do. */
  let hidden: Object3D[] = [];
  /** What `warmNext` has yet to add. */
  let unseen: Object3D[] = [];
  const whole = [...table, ...loose];
  return {
    group,
    prepare(collar, at, { particles }) {
      this.clear();
      blast.value.copy(at);
      const random = seededRandom(29);
      const standing = animals();
      const landed: Vector3[] = [];
      for (const object of [...whole, collar]) object.updateWorldMatrix(true, true);
      const { max } = new Box3().setFromObject(top);

      const fly = (piece: Omit<Piece, 'block'>, lift: number, options: BlockOptions): void => {
        const block = new Block(options);
        block.delay = Math.hypot(block.p.x - at.x, block.p.z - at.z) * 0.025;
        const swims = block.p.z < 0.6 && pieces.length % 4 === 1;
        launch(block, lift, swims, at, standing, landed, max.x * 1.03, landing.deck?.back ?? -6.3, random);
        pieces.push({ ...piece, block });
      };
      breakTable(at);
      wood.forEach(({ mesh, shapes }, part) =>
        shapes.forEach((shape, i) => fly({ object: mesh.skeleton.bones[i]!, scale: new Vector3(1, 1, 1) }, part ? 0.85 : 1.3, { shape, density: 1, friction: 0.65 })));

      let most = Infinity;
      /** Something with a place in the world, which its shape is not in yet. */
      const flyFrom = (matrix: Matrix4, geometry: BufferGeometry, object: Object3D, copies?: InstancedMesh, copy?: number): void => {
        const [position, turn, scale] = [new Vector3(), new Quaternion(), new Vector3()];
        matrix.decompose(position, turn, scale);
        const shape = fitShape(geometry, scale, false);
        const { x, y, z } = new Box3().setFromPoints(shape.flat()).getSize(new Vector3());
        // Three.js gives something shrunk to nothing a scale of 1.
        const thinnest = matrix.determinant() ? Math.min(x, y, z) : 0;
        if (!(thinnest > 0.001 && Number.isFinite(x + y + z)) || pieces.length === most) {
          object.visible = false;
          copies?.setMatrixAt(copy!, new Matrix4().makeScale(0, 0, 0));
          return;
        }
        const [lift, options] =
          copies === chips ? [1, { density: 8, friction: 0.5 }] : thinnest < 0.05 ? [1, { density: 3, flutter: 1.6 }] : [0.85, { density: 1, friction: 0.5 }];
        fly({ object, scale, copies, copy }, lift, { shape, position, turn, ...options });
      };
      // Splinters of all sizes.
      for (let i = 0; i < CHIPS; i++) {
        const [angle, out] = [random() * 6.28, 0.3 + random() * 2.2];
        const place = new Vector3(at.x + Math.cos(angle) * out * 1.3, at.y - 0.1, at.z + Math.sin(angle) * out * 0.7);
        const turn = new Quaternion().setFromAxisAngle(Object3D.DEFAULT_UP, random() * 6.28);
        const size = new Vector3(0.16 + random() ** 2 * 0.42, 0.4 + random() * 0.25, 0.25 + random() * 0.25);
        flyFrom(new Matrix4().compose(place, turn, size), broken.chip.geometry, new Object3D(), chips, i);
      }
      most = pieces.length + MOST_LOOSE;
      // Things that are there once come first, such as cards in hand, and then many alike, such as the draw pile.
      const things = [collar, ...loose.flatMap(meshesIn)].sort((a, b) => Number(a instanceof InstancedMesh) - Number(b instanceof InstancedMesh));
      for (const source of things) {
        // Copies fly, so that the things themselves stay as they are. A clue's marks on a card (pointer.ts) don't fly.
        const stand = source.clone(false);
        strewn.add(stand);
        if (!(stand instanceof InstancedMesh)) flyFrom(source.matrixWorld, source.geometry, stand);
        else {
          // Each has its own place in the world from now on.
          stand.position.set(0, 0, 0);
          stand.quaternion.identity();
          stand.scale.set(1, 1, 1);
          stand.frustumCulled = false;
          for (let i = stand.count - 1; i >= 0; i--) {
            const matrix = new Matrix4();
            stand.getMatrixAt(i, matrix);
            flyFrom(matrix.premultiply(source.matrixWorld), source.geometry, new Object3D(), stand, i);
          }
        }
      }
      fire.start(at, { x: max.x, z: max.z }, standing, particles);
      debris = new Debris(pieces.map(({ block }) => block), landing, standing);
    },
    get ready() {
      return !!debris?.done;
    },
    workAhead(budget) {
      const start = performance.now();
      while (debris && !debris.done && performance.now() - start < budget) debris.step();
    },
    vanish() {
      hidden.push(...whole.filter(({ visible }) => visible));
      for (const object of hidden) object.visible = false;
    },
    warmUp() {
      this.show(-1);
      for (const object of hidden) object.visible = true;
      hidden = [];
      group.scale.setScalar(1e-4);
      group.position.y = TABLE_TOP - 0.05;
      group.traverseVisible((object) => void (object instanceof Mesh && unseen.push(object)));
      for (const object of unseen) object.visible = false;
    },
    warmNext() {
      const next = unseen.shift();
      if (next) next.visible = true;
      return !!next;
    },
    show(seconds) {
      group.scale.setScalar(1);
      group.position.y = 0;
      age.value = seconds;
      while (!debris!.done && debris!.steps * STEP < seconds) debris!.step();
      fire.show(seconds, debris!.thuds, debris!.splashes);
      if (settled) return;
      settled = debris!.steps * STEP < seconds;
      this.vanish();
      group.visible = true;
      const place = new Vector3();
      pieces.forEach(({ object, block, scale, copies, copy = 0 }, i) => {
        debris!.pose(i, seconds, place, object.quaternion);
        object.position.copy(block.middle).applyQuaternion(object.quaternion).negate().add(place);
        object.scale.copy(scale);
        if (!copies) return;
        object.updateMatrix();
        copies.setMatrixAt(copy, object.matrix);
        copies.instanceMatrix.needsUpdate = true;
      });
    },
    clear() {
      for (const object of [...hidden, ...unseen]) object.visible = true;
      hidden = [];
      unseen = [];
      group.visible = false;
      free(strewn);
      strewn.clear();
      pieces = [];
      debris = undefined;
      settled = false;
    },
  };
}
