import {
  BufferGeometry, Color, DataTexture, DataUtils, Float32BufferAttribute, HalfFloatType, InstancedBufferGeometry, InstancedInterleavedBuffer, InstancedMesh, InterleavedBuffer, InterleavedBufferAttribute, LinearFilter, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, RGBAFormat, Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, float, Fn, If, luminance, mix, normalGeometry, positionGeometry, positionWorld, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Avatar } from '../../messages';
import { BODIES, ONLOOKERS } from '../animal-light';
import { ANIMALS } from '../animals/animals';
import { coarsely, EXPRESSIONS } from '../animals/clay';
import { LEGS, makeRig, PROPS as RIG_PROPS } from '../animals/rig';
import type { Arrangement } from '../setting';
import { type Float, seededRandom, UNREFLECTED, type Vec3 } from '../shared';
import { beat, cheer } from './beat';
import { type Dance, DANCES, mixing, SET, type Step, strike } from './dances';
import { type Gear, GEAR, type On, STICK, stickOf } from './gear';
import { fromStage, ink, inSmoke, onScreen, washOn } from './lights';
import { BOOTH, STAGE } from './stage';
import { type Dancing, layersOf, type Look as Shape, makeSticks } from './sticks';

/** Moments kept of each beat. In between, the graphics card blends two of them. */
const MOMENTS = 8;
/** What is kept of a dance: its rows in the record, one for each moment and one more, the same as the first, to blend to. */
interface Kept {
  dance: (t: number) => Step;
  beats: number;
  /** Where it starts, from the first row of whoever dances it. */
  row: number;
}
/** The rows of some dances, one after the other. */
function lay(dances: [name: string, dance: Kept['dance'], beats: number][]): { kept: Record<string, Kept>; rows: number } {
  const kept: Record<string, Kept> = {};
  let rows = 0;
  for (const [name, dance, beats] of dances) {
    kept[name] = { dance, beats, row: rows };
    rows += beats * MOMENTS + 1;
  }
  return { kept, rows };
}
/** Everyone on the floor knows all the dances. */
const FLOOR = lay(Object.entries(DANCES).map(([name, dance]) => [name, dance, 4]));
/** The DJ has a set of their own, and jumps with the others. */
const DECKS = lay([['set', mixing, SET], ['jump', DANCES.jump, 4]]);
const ANY = Object.keys(DANCES) as Dance[];
/** Those that keep the hands clear of a hat's brim. */
const LOW: Dance[] = ['shuffle', 'circles', 'pump'];
/** Those with both feet on the floor, for a belly that reaches down to them. */
const PLANTED: Dance[] = ['circles', 'pump'];
/** The bones that move, by their places in the rig: without the golf club, the tears and whatever else only some actions need. */
const [FIRST_PROP, PROPS] = [RIG_PROPS.first, RIG_PROPS.count];
const BONES = FIRST_PROP + RIG_PROPS.loose;
const ON: Record<Exclude<On, 'trunk' | 'legs'>, number> = { hips: 1, chest: 2, head: 3, foot: 4, otherFoot: 5, hand: 9, otherHand: 13 };

/** A dancer: an animal in an outfit. Everyone who looks the same is drawn at once. */
interface Look {
  avatar: Avatar;
  gear: Gear[];
  joy: 'joy' | 'laugh' | 'plain';
}
const LOOKS: Look[] = [
  { avatar: 'bunny', gear: ['visor', 'necklace', 'sticks'], joy: 'laugh' },
  { avatar: 'fox', gear: ['shades', 'vest', 'bracelets'], joy: 'plain' },
  { avatar: 'bear', gear: ['headphones', 'sticks'], joy: 'laugh' },
  { avatar: 'cow', gear: ['shades', 'tutu', 'bracelets'], joy: 'laugh' },
  { avatar: 'penguin', gear: ['visor', 'necklace', 'wings'], joy: 'plain' },
  { avatar: 'dog', gear: ['visor', 'vest', 'sticks'], joy: 'laugh' },
  { avatar: 'reindeer', gear: ['shades', 'bracelets', 'boots'], joy: 'joy' },
  { avatar: 'tRex', gear: ['shades', 'bracelets', 'tutu'], joy: 'laugh' },
  { avatar: 'hippo', gear: ['shades', 'tutu', 'wings', 'bracelets'], joy: 'joy' },
  { avatar: 'sheep', gear: ['bucket', 'shades', 'necklace'], joy: 'plain' },
  { avatar: 'bunny', gear: ['bracelets', 'wings', 'tutu'], joy: 'joy' },
  { avatar: 'fox', gear: ['visor', 'necklace', 'sticks'], joy: 'laugh' },
  { avatar: 'cow', gear: ['bucket', 'vest', 'sticks'], joy: 'joy' },
  { avatar: 'dog', gear: ['shades', 'bracelets', 'tutu'], joy: 'laugh' },
  { avatar: 'penguin', gear: ['bucket', 'shades', 'bracelets'], joy: 'laugh' },
  { avatar: 'reindeer', gear: ['visor', 'vest', 'sticks'], joy: 'plain' },
];
const DJ: Look = { avatar: 'sheep', gear: ['headphones', 'shades', 'necklace', 'bracelets'], joy: 'laugh' };

const NEONS = ['#ff2ea6', '#22e6ff', '#b6ff1f', '#ff8a1c', '#a04bff', '#ffe62b', '#2bff9a'].map((color) => new Color(color));

/** The dances of all looks, one row for each moment and three pixels for each bone. */
function makeRecord(rows: number) {
  const width = BONES * 3;
  const data = new Uint16Array(width * rows * 4);
  const map = new DataTexture(data, width, rows, RGBAFormat, HalfFloatType);
  map.minFilter = map.magFilter = LinearFilter;
  return { map, data, width, rows };
}

/** Leaves out the triangles that belong to props, and renumbers the bones behind those. */
function withoutProps(geometry: BufferGeometry): BufferGeometry {
  const flat = geometry.getIndex()!.array;
  const bones = geometry.getAttribute('skinIndex');
  const kept: number[] = [];
  const isProp = (i: number): boolean => bones.getX(i) >= FIRST_PROP && bones.getX(i) < FIRST_PROP + PROPS;
  const places = new Map<number, number>();
  const index: number[] = [];
  for (const i of flat) {
    if (isProp(i)) continue;
    if (!places.has(i)) {
      places.set(i, kept.length);
      kept.push(i);
    }
    index.push(places.get(i)!);
  }
  const next = new BufferGeometry();
  for (const name of ['position', 'normal', 'color', 'second', 'finish', 'skinIndex', 'skinWeight']) {
    const { array, itemSize } = geometry.getAttribute(name);
    const values = kept.flatMap((i) => [...array.slice(i * itemSize, (i + 1) * itemSize)]);
    next.setAttribute(name, new Float32BufferAttribute(name === 'skinIndex' ? values.map((bone) => (bone >= FIRST_PROP ? bone - PROPS : bone)) : values, itemSize));
  }
  return next.setIndex(index);
}

/** Ties all of a part to one bone. */
function tieTo(part: BufferGeometry, bone: number): BufferGeometry {
  const { count } = part.getAttribute('position');
  const fill = (values: number[]) => new Float32BufferAttribute(Array.from({ length: count }, () => values).flat(), 4);
  part.setAttribute('skinIndex', fill([bone, 0, 0, 0]));
  part.setAttribute('skinWeight', fill([1, 0, 0, 0]));
  return part;
}

/** Ties a part to the same bones as the trunk of an animal (see rig.ts), or as its legs, so that no fur comes through. */
function tieAlong(part: BufferGeometry, legs: boolean): BufferGeometry {
  const at = part.getAttribute('position');
  const { smoothstep: ease } = MathUtils;
  const [bones, weights]: [number[], number[]] = [[], []];
  for (let i = 0; i < at.count; i++) {
    const [low, top] = [1 - ease(at.getY(i), 0.05 - LEGS, 0.05), ease(at.getY(i), 0.2, 0.7)];
    bones.push(legs ? (at.getX(i) > 0 ? ON.foot : ON.otherFoot) : 0, ON.hips, ON.chest, 0);
    weights.push(low, 1 - low - top, top, 0);
  }
  part.setAttribute('skinIndex', new Float32BufferAttribute(bones, 4));
  return part.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
}

/** One dancer's shape, with its face fixed in an expression. Its `dances` are written to the record from `start` on. */
function makeLook({ avatar, gear, joy }: Look, record: ReturnType<typeof makeRecord>, dances: Kept[], start: number, detail: number): { shape: BufferGeometry; look: Shape } {
  return coarsely(detail, () => {
    const parts = ANIMALS[avatar]();
    const rig = makeRig(parts);
    const { body, face } = rig;
    const { bones, boneInverses } = body.skeleton;
    const matrix = new Matrix4();
    for (const { dance, beats, row } of dances) {
      for (let moment = 0; moment <= beats * MOMENTS; moment++) {
        strike(rig, dance, (moment / MOMENTS) % beats);
        body.updateMatrixWorld(true);
        let bone = 0;
        bones.forEach((each, j) => {
          if (j >= FIRST_PROP && j < FIRST_PROP + PROPS) return;
          const { elements } = matrix.multiplyMatrices(each.matrixWorld, boneInverses[j]!);
          for (let k = 0; k < 3; k++) {
            const at = ((start + row + moment) * record.width + bone * 3 + k) * 4;
            for (let l = 0; l < 4; l++) record.data[at + l] = DataUtils.toHalfFloat(elements[l * 4 + k]!);
          }
          bone++;
        });
      }
    }
    const shown = joy === 'plain' ? [] : joy === 'laugh' ? ['laugh'] : ['joy'];
    const features = face.geometry;
    for (const name of ['position', 'normal'] as const) {
      const values = features.getAttribute(name);
      for (const each of shown) {
        const other = features.morphAttributes[name]![EXPRESSIONS.indexOf(each as 'joy')]!;
        for (let i = 0; i < values.count; i++) for (let j = 0; j < 3; j++) {
          // Each part of a face changes for its own expressions only.
          values.setComponent(i, j, other.getComponent(i, j));
        }
      }
    }
    features.morphAttributes = {};
    const wear = (each: Gear): BufferGeometry[] => GEAR[each](parts).map(({ part, on }) => {
      part.deleteAttribute('uv');
      return on === 'trunk' || on === 'legs' ? tieAlong(part, on === 'legs') : tieTo(part, ON[on]);
    });
    const skin = withoutProps(body.geometry);
    const clothed = mergeGeometries([skin, tieTo(features, ON.head), ...gear.filter((each) => each !== 'sticks').flatMap(wear)])!;
    const look: Shape = { parts: layersOf(clothed), sticks: [] };
    if (!gear.includes('sticks')) return { shape: clothed, look };
    const { middle, way } = stickOf(parts);
    const points = [-0.5, -0.17, 0.17, 0.5].map((share) => middle.clone().addScaledVector(way, share * (STICK + 0.07)));
    look.sticks = [{ bone: ON.hand, points }, { bone: ON.otherHand, points: points.map(({ x, y, z }) => new Vector3(-x, y, z)) }];
    return { shape: mergeGeometries([clothed, ...wear('sticks')])!, look };
  });
}

/** Lit by the stage behind, the lamps overhead and what glows around them. Everything is worked out here, without the scene's lights. */
function makeFur(record: ReturnType<typeof makeRecord>): MeshBasicNodeMaterial {
  const place = attribute('aPlace', 'vec4');
  const dance = attribute('aDance', 'vec4');
  const [bones, weights] = [attribute('skinIndex', 'vec4'), attribute('skinWeight', 'vec4')];
  const bend = (from: Float, beats: Float) => {
    const row = from.add(beat.add(dance.z).div(beats).fract().mul(beats).mul(MOMENTS)).add(0.5).div(record.rows);
    const rowOf = (bone: Float, k: number) => texture(record.map, vec2(bone.mul(3).add(k + 0.5).div(record.width), row), 0);
    return [0, 1, 2].map((k) => {
      let sum = rowOf(bones.x, k).mul(weights.x);
      for (const each of ['y', 'z', 'w'] as const) sum = sum.add(rowOf(bones[each], k).mul(weights[each])) as typeof sum;
      return sum;
    });
  };
  const across = bend(dance.x, attribute('aBeats', 'float')).map((row) => row.toVar());
  const [cos, sin] = [place.z.cos(), place.z.sin()];
  const turned = (at: Vec3): Vec3 => vec3(at.x.mul(cos).add(at.z.mul(sin)), at.y, at.z.mul(cos).sub(at.x.mul(sin)));
  const at = Fn(() => {
    // For a completed stack, everyone jumps with both hands in the air.
    If(cheer.greaterThan(0), () => bend(dance.y, float(4)).forEach((row, i) => across[i]!.assign(mix(across[i]!, row, cheer))));
    const point = vec4(positionGeometry, 1);
    const moved = vec3(point.dot(across[0]!), point.dot(across[1]!), point.dot(across[2]!));
    return turned(moved).mul(place.w).add(vec3(place.x, dance.w, place.y));
  })();
  const facing = Fn(() => {
    const way = normalGeometry;
    return turned(vec3(way.dot(across[0]!.xyz), way.dot(across[1]!.xyz), way.dot(across[2]!.xyz)));
  })();

  const material = new MeshBasicNodeMaterial();
  material.positionNode = at;
  const normal = varying(facing).normalize();
  const finish = attribute('finish', 'vec2');
  const second = attribute('second', 'vec4');
  const own = mix(attribute('color', 'vec3'), second.rgb, smoothstep(0, 1, second.a));
  // Colors that stand for the wearer's own: see `FIRST` in gear.ts.
  const code = attribute('aNeon', 'float');
  const neon = mix(varying(attribute('aFirst', 'vec3')), varying(attribute('aSecond', 'vec3')), smoothstep(1.4, 1.6, code));
  // Lifted a little, or the darkest coats would have no shape in here.
  const color = mix(own.mul(0.95).add(vec3(0.03, 0.026, 0.034)), neon, smoothstep(0.4, 0.6, code)).toVar();

  const toStage = vec3(0, 5.5, -13).sub(positionWorld).normalize();
  const toViewer = cameraPosition.sub(positionWorld).normalize();
  const edge = smoothstep(0.5, 0.95, normal.dot(toViewer).clamp(0, 1).oneMinus());
  const above = normal.y.mul(0.5).add(0.5);
  const stage = fromStage(positionWorld);
  const behind = normal.dot(toStage);
  // Darker further down, between all the others.
  const deep = smoothstep(-0.2, 2.2, positionWorld.y.sub(dance.w)).mul(0.75).add(0.25).mul(smoothstep(-1.5, 2.5, positionWorld.z).mul(-0.4).add(1));
  const pools = varying(washOn(at, facing.normalize()));
  // It swells on the kick. Behind the head of whoever faces us it only shows at the edges.
  const back = mix(ink(0), ink(1), smoothstep(-4, 4, positionWorld.x.add(beat.mul(Math.PI / 8).sin().mul(5))));
  const night = mix(vec3(0.018, 0.014, 0.038), vec3(0.055, 0.044, 0.1), above)
    .add(back.mul(behind.mul(0.75).add(0.25).clamp(0, 1).pow(1.4)).mul(stage).mul(0.62))
    .add(pools.mul(0.72))
    // From the front, so that faces show.
    .add(vec3(0.115, 0.1, 0.12).add(back.mul(0.1)).mul(normal.dot(vec3(0.35, 0.45, 0.82)).mul(0.7).add(0.3).clamp(0, 1)))
    // The DJ has lamps of their own at the decks.
    .add(ink(1).mul(0.35).add(vec3(0.42, 0.36, 0.4)).mul(smoothstep(STAGE.height - 0.1, STAGE.height, dance.w)).mul(normal.dot(vec3(0.2, 0.25, 0.94)).mul(0.65).add(0.35).clamp(0, 1)).mul(1.5))
    // The lamp over the table.
    .add(vec3(1, 0.86, 0.7).mul(smoothstep(8.5, 4.5, positionWorld.xz.length()).mul(0.3)).mul(normal.dot(vec3(0, 3.4, 0).sub(positionWorld).normalize()).mul(0.75).add(0.25).clamp(0, 1)));
  // When all lamps have the color of a completed stack, everyone still keeps some of their own.
  const light = mix(night, vec3(luminance(night)).mul(vec3(0.85, 0.85, 1.15)), onScreen.mul(0.5));
  const rim = mix(back, vec3(0.8), onScreen.mul(0.3)).add(0.08).mul(edge.mul(smoothstep(-0.3, 0.4, behind)).mul(stage).mul(1.7));
  // Whoever is further off is darker and paler, so that the rows stand apart and the players stand out.
  const near = smoothstep(14, 5, positionWorld.xz.length());
  const plain = mix(vec3(luminance(color)), color, near.mul(0.25).add(0.88));
  const seen = plain.mul(light.mul(deep)).mul(near.mul(0.25).add(0.66)).add(rim.mul(color.mul(0.85).add(0.1)).mul(deep));
  // The middle of a tube of light is nearly white.
  const tube = smoothstep(1, 1.2, finish.y);
  const hot = normal.dot(toViewer).clamp(0, 1).pow(2.5).mul(tube).mul(0.6);
  material.colorNode = inSmoke(seen.mul(tube.oneMinus()), positionWorld).add(mix(color, vec3(1), hot).mul(finish.y).mul(near.mul(0.3).add(0.7)));
  return material;
}

/** Darkness on the floor under every dancer. */
function makeShade(most: number): InstancedMesh {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, color: '#000000' });
  material.opacityNode = smoothstep(1, 0.15, uv().sub(0.5).length().mul(2)).mul(0.8);
  const shade = new InstancedMesh(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material, most);
  shade.layers.set(UNREFLECTED);
  shade.frustumCulled = false;
  return shade;
}

/** Someone on the dance floor. */
interface Guest extends Dancing {
  /** Their place in `LOOKS`. */
  which: number;
  step: Dance;
  facing: number;
  liking: number;
  colors: [Color, Color];
}

export interface Crowd {
  meshes: Mesh[];
  /** Fills the floor round the table. Whoever plays must have a place already. */
  arrange(table: Arrangement['table']): void;
}

/** Puts attributes side by side in one buffer, as WebGPU draws nothing from more than 8. */
function share(geometry: BufferGeometry, sizes: Record<string, number>, make: (stride: number) => InterleavedBuffer): void {
  const buffer = make(Object.values(sizes).reduce((sum, size) => sum + size, 0));
  let offset = 0;
  for (const [name, size] of Object.entries(sizes)) {
    geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
    offset += size;
  }
}

/** How far the crowd keeps from a player, middle to middle. It leaves clear floor behind each, even where a tail or an arm swings. */
const PERSONAL = 3.6;
/** How many ways to face someone tries, to keep their sticks of light out of the others. */
const OTHERWISE = 6;
/** How far the crowd's middle is from the viewer. */
const VIEW = 17;

export function makeCrowd(): Crowd {
  const looks = [DJ, ...LOOKS];
  const knows = (i: number) => (i ? FLOOR : DECKS);
  /** The first row of each look, the DJ's before all others. */
  const startOf = (i: number): number => (i ? DECKS.rows + (i - 1) * FLOOR.rows : 0);
  const record = makeRecord(startOf(looks.length));
  const fur = makeFur(record);
  const MOST = 11;
  const dancers = looks.map((look, i) => {
    const { shape, look: body } = makeLook(look, record, Object.values(knows(i).kept), startOf(i), !i ? 0.8 : look.avatar === 'penguin' ? 0.9 : 0.55);
    const geometry = new InstancedBufferGeometry();
    geometry.index = shape.index;
    const color = shape.getAttribute('color');
    const codes = Array.from({ length: color.count }, (_, j) => (color.getY(j) === 0 && color.getZ(j) === 0 && color.getX(j) > 0 ? (color.getX(j) < 0.0005 ? 1 : 2) : 0));
    shape.setAttribute('aNeon', new Float32BufferAttribute(codes, 1));
    const own = Object.entries(shape.attributes);
    share(geometry, Object.fromEntries(own.map(([name, { itemSize }]) => [name, itemSize])), (stride) => new InterleavedBuffer(new Float32Array(color.count * stride), stride));
    for (const [name, values] of own) {
      const shared = geometry.getAttribute(name);
      for (let j = 0; j < color.count; j++) for (let k = 0; k < values.itemSize; k++) shared.setComponent(j, k, values.getComponent(j, k));
    }
    share(geometry, { aPlace: 4, aDance: 4, aBeats: 1, aFirst: 3, aSecond: 3 }, (stride) => new InstancedInterleavedBuffer(new Float32Array(MOST * stride), stride));
    geometry.instanceCount = 0;
    const mesh = new Mesh(geometry, fur);
    mesh.frustumCulled = false;
    mesh.layers.set(UNREFLECTED);
    return { mesh, geometry, row: startOf(i), kept: knows(i).kept, body };
  });
  record.map.needsUpdate = true;
  const meet = makeSticks(record, 4 * MOMENTS);
  const shade = makeShade(MOST * LOOKS.length);

  const add = (which: number, x: number, z: number, turn: number, size: number, dance: Dance | 'set', late: number, height: number, colors: [Color, Color]): void => {
    const { geometry, row, kept } = dancers[which]!;
    const i = geometry.instanceCount;
    if (i >= MOST) return;
    geometry.instanceCount = i + 1;
    const set = (name: string, values: number[]) => {
      const attribute = geometry.getAttribute(name) as InterleavedBufferAttribute;
      values.forEach((value, k) => attribute.setComponent(i, k, value));
      attribute.data.needsUpdate = true;
    };
    set('aPlace', [x, z, turn, size]);
    set('aDance', [row + kept[dance]!.row, row + kept.jump!.row, late, height]);
    set('aBeats', [kept[dance]!.beats]);
    set('aFirst', colors[0].toArray());
    set('aSecond', colors[1].toArray());
  };

  /** Who dances at a place, and how: `facing` and `liking`, from 0 to 1, choose the way they look and one of their dances. */
  function plan(at: Pick<Guest, 'x' | 'z' | 'size' | 'late' | 'colors'>, which: number, facing: number, liking: number): Guest {
    const { avatar, gear } = LOOKS[which]!;
    const { row, kept, body } = dancers[1 + which]!;
    const dances = avatar === 'penguin' ? PLANTED : gear.includes('bucket') ? LOW : ANY;
    const step = dances[Math.floor(liking * dances.length)]!;
    // Some of them face the DJ, and the others each other, or us. Nearby, nobody turns their back.
    const turn = at.z > -7 ? -Math.sign(at.x) * (0.2 + facing) : facing < 0.26 ? Math.PI + (facing - 0.13) * 5 : (facing - 0.63) * 3.6;
    return { ...at, which, facing, liking, step, turn, look: body, dance: row + kept[step]!.row, jump: row + kept.jump!.row };
  }

  /** Whoever would put a stick of light through someone dances or turns another way. If nothing helps, someone without sticks takes the place. */
  function partSticks(guests: Guest[]): Guest[] {
    const holds = ({ which }: Guest): boolean => LOOKS[which]!.gear.includes('sticks');
    // Until it is settled who holds sticks, others are in those places. So everyone keeps clear of them too, and they can always stay.
    const settled = [...guests];
    const asked = guests.flatMap((guest, i) => (holds(guest) ? [i] : []));
    for (const i of asked) {
      const { x, z, which } = guests[i]!;
      const beside = (look: number): number => settled.filter((other, j) => j !== i && LOOKS[other.which]!.avatar === LOOKS[look]!.avatar && Math.hypot(other.x - x, other.z - z) < 4.4).length;
      const others = LOOKS.map((_, j) => (which + j) % LOOKS.length).filter((j) => !LOOKS[j]!.gear.includes('sticks') && settled.filter((other) => other.which === j).length < MOST);
      settled[i] = plan(guests[i]!, others.reduce((best, j) => (beside(j) < beside(best) ? j : best)), guests[i]!.facing, guests[i]!.liking);
    }
    for (const i of asked) {
      const guest = guests[i]!;
      const near = settled.filter((other, j) => j !== i && Math.hypot(other.x - guest.x, other.z - guest.z) < 5);
      for (let j = 0; j < OTHERWISE * ANY.length; j++) {
        const other = plan(guest, guest.which, (guest.facing + Math.floor(j / ANY.length) / OTHERWISE) % 1, (guest.liking + j / ANY.length) % 1);
        if (near.some((each) => meet(other, each))) continue;
        settled[i] = other;
        break;
      }
    }
    return settled;
  }

  return {
    meshes: [shade, ...dancers.map(({ mesh }) => mesh)],
    arrange(table) {
      for (const { geometry } of dancers) geometry.instanceCount = 0;
      add(0, 0, BOOTH.z - 0.95, 0, 1.27, 'set', 0, STAGE.height, [NEONS[1]!, NEONS[0]!]);
      const random = seededRandom(21);
      // In the lobby the players stand further back, as pictures over the scene.
      const behind = table.z + (BODIES.some(({ y }) => y < 50) ? 3.7 : 6);
      let which = 0;
      const guests: Guest[] = [];
      const join = (x: number, z: number, size: number): void => {
        // Nobody dances beside someone of their own kind.
        let look = which++ % LOOKS.length;
        for (let j = 0; j < LOOKS.length && guests.some((other) => LOOKS[other.which]!.avatar === LOOKS[look]!.avatar && Math.hypot(other.x - x, other.z - z) < 4.4); j++) look = which++ % LOOKS.length;
        const [facing, late] = [random(), Math.floor(random() * 3) - 1];
        const first = Math.floor(random() * NEONS.length);
        const second = (first + 1 + Math.floor(random() * (NEONS.length - 1))) % NEONS.length;
        guests.push(plan({ x, z, size, late, colors: [NEONS[first]!, NEONS[second]!] }, look, facing, random()));
      };
      const seenAt = (x: number, z: number): number => (x * VIEW) / (10 - z);
      // The first row stands along the whole stage, but lower where the DJ is.
      for (let x = -9.4; x < 9.5; x += 1.7) join(x + (random() - 0.5) * 0.4, -11 + random() * 0.5, Math.abs(x) < 2.6 ? 0.93 : 1.04 + random() * 0.14);
      // Tries one place after another, and keeps those with room round them. Later tries fill what is left.
      for (let i = 0; i < 4000; i++) {
        const [x, z] = [(random() - 0.5) * 29, -9.6 + random() * 11.2];
        if (z < -8 && Math.abs(x) > 10) continue;
        // Room for the table, for whoever plays and for the cards in the picture.
        const beside = Math.abs(x) - table.x;
        if (beside < 2.4 + Math.max(0, z + 1.5) * 0.35 && z > -behind) continue;
        // More of it behind them than beside them, as that is where they are seen against the crowd.
        if ([...BODIES, ...ONLOOKERS].some((body) => Math.hypot(body.x - x, (body.y - z) * (z < body.y ? 0.86 : 1)) < PERSONAL)) continue;
        // Nor does anyone look over their shoulder.
        if ([...BODIES, ...ONLOOKERS].some((body) => z < body.y && z > body.y - 4.8 && Math.abs(seenAt(x, z) - seenAt(body.x, body.y)) < 1.95)) continue;
        // Everyone can see the DJ.
        if (z < -6 && Math.abs(x) < 1.1) continue;
        // Seen from the table, nobody hides who is just behind them.
        const crowded = guests.some((other) => Math.hypot(other.x - x, other.z - z) < 1.5 || (Math.abs(seenAt(other.x, other.z) - seenAt(x, z)) < 0.5 && Math.abs(other.z - z) < 2));
        if (crowded) continue;
        join(x, z, 1.2 + random() * 0.22);
      }
      shade.count = 0;
      for (const { which, x, z, turn, size, step, late, colors } of partSticks(guests)) {
        shade.setMatrixAt(shade.count++, new Matrix4().makeScale(size * 0.72, 1, size * 0.72).setPosition(x, 0.012, z));
        add(1 + which, x, z, turn, size, step, late / MOMENTS, 0, colors);
      }
      shade.instanceMatrix.needsUpdate = true;
    },
  };
}
