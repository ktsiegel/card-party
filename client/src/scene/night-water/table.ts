import {
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  Shape,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  exp,
  luminance,
  mix,
  normalize,
  normalWorldGeometry,
  positionWorld,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeMirror } from '../mirror';
import type { Quality } from '../quality';
import { type Arrangement, TABLE_TOP } from '../setting';
import { type Float, noise, normalStood, ON_TABLE, positionStood, seededRandom, UNREFLECTED } from '../shared';
import { type Boards, hewnBeam, sideLight, timber, woodMaterial } from '../wood';

/** The table is built round, at this radius, then stretched into an oval. */
export const RADIUS = 3;
const THICKNESS = 0.26;
/** One stout leg, leaning out a little towards +z, with the pegs that hold the beam running through it. */
function legShape(): BufferGeometry {
  const leg = hewnBeam(new Vector3(0, TABLE_TOP - THICKNESS + 0.02, -0.13), new Vector3(0, -0.05, 0.02), [0.46, 0.42], 0.8, 3);
  const pegs = [-0.09, 0.09].map((x, i) => hewnBeam(new Vector3(x, STRETCHER + 0.03 - i * 0.06, 0), new Vector3(x, STRETCHER + 0.03 - i * 0.06, 0.185), [0.06, 0.06], 0.9, 5 + i));
  return mergeGeometries([leg, ...pegs]);
}

/** How high the beams between the legs run. */
const STRETCHER = 0.27;
/** Where the legs stand, as shares of the table's half width and depth. */
const STANCE = { x: 0.56, z: 0.79 };

/** The beams that tie the legs together: one under the top across each pair, and one along each side. */
function frameShape({ x: halfWidth, z: halfDepth }: Arrangement['table']): BufferGeometry {
  const [x, z] = [halfWidth * STANCE.x, halfDepth * STANCE.z];
  const under = TABLE_TOP - THICKNESS - 0.09;
  return mergeGeometries([
    ...[-1, 1].map((side) => hewnBeam(new Vector3(side * x, under, -z - 0.05), new Vector3(side * x, under, z + 0.05), [0.3, 0.2], 1, 8 + side)),
    ...[-1, 1].map((side) => hewnBeam(new Vector3(-x - 0.48, STRETCHER, side * z), new Vector3(x + 0.48, STRETCHER, side * z), [0.15, 0.2], 1, 11 + side)),
  ]);
}

/** How wide each plank of the top is, back to front, in the round table's units. */
const PLANKS = [0.74, 0.82, 0.68, 0.79, 0.72, 0.83, 0.67, 0.75];

/**
 * The top: thick planks laid side by side and sawn to an oval by hand, so that no two end quite in
 * line. `aPlank` carries each one's middle, its board in the texture
 * plus half its width as a fraction, how far along that board it lies, and its tone.
 */
function topShape(): BufferGeometry {
  const random = seededRandom(14);
  let back = -RADIUS;
  const planks = PLANKS.map((width, i) => {
    const [from, to] = [back + (i ? 0.016 : 0), back + width - (i < PLANKS.length - 1 ? 0.016 : 0)];
    const middle = back + width / 2;
    back += width;
    const reach = (z: number): number => Math.sqrt(Math.max(0, RADIUS ** 2 - z ** 2));
    const outline: Vector2[] = [];
    // Along each end the saw went nearly straight, a little off the oval.
    for (const side of [1, -1]) {
      const off = (random() - 0.5) * 0.05;
      const [first, last] = side > 0 ? [from, to] : [to, from];
      for (let step = 0; step <= 12; step++) {
        const z = first + ((last - first) * step) / 12;
        const chord = reach(first) + ((reach(last) - reach(first)) * step) / 12;
        const outer = i === 0 || i === PLANKS.length - 1;
        const x = outer ? reach(z) : reach(z) * 0.35 + chord * 0.65;
        const waver = Math.sin(z * 19 + side + i) * 0.007 + Math.sin(z * 43 + i * 2) * 0.004;
        outline.push(new Vector2(side * Math.max(0, x + off + waver), z));
      }
    }
    // The first and last planks also have a long curved side, which the steps above are too coarse for.
    if (i === 0 || i === PLANKS.length - 1) {
      const inner = i === 0 ? to : from;
      const sign = i === 0 ? -1 : 1;
      const turn = Math.acos(Math.abs(inner) / RADIUS);
      outline.length = 0;
      for (let step = 0; step <= 56; step++) {
        const angle = turn * (1 - step / 28) * -sign;
        const waver = Math.sin(angle * 21 + i) * 0.008 + Math.sin(angle * 9 + 2) * 0.014 + Math.sin(angle * 47) * 0.004;
        outline.push(new Vector2(Math.sin(angle) * (RADIUS + waver), sign * Math.max(Math.abs(inner), Math.cos(angle) * (RADIUS + waver))));
      }
    }
    const [bevel, lift] = [0.034, -random() * 0.012];
    const plank = new ExtrudeGeometry(new Shape(outline), { depth: THICKNESS - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3 });
    plank.rotateX(Math.PI / 2).translate(0, lift - bevel, 0);
    const smooth = toCreasedNormals(plank, 0.75);
    const look = [middle, i + width / 2, random() * 0.9, random()];
    smooth.setAttribute('aPlank', new Float32BufferAttribute(Array.from({ length: smooth.getAttribute('position').count }, () => look).flat(), 4));
    return smooth;
  });
  return mergeGeometries(planks);
}

export interface Table {
  /** The top, the frame of beams that holds the legs together, and the legs. */
  parts: Mesh[];
  /** Must be in the scene, for the polish to reflect what is on the table. */
  mirror: Object3D;
  /** How much of the lamp's light gets past the table to the dock. */
  shade: Float;
  setQuality(quality: Quality): void;
  arrange(table: Arrangement['table']): void;
}

/** An oval table of thick planks, on four stout legs. */
export function makeTable(boards: Boards, camera: PerspectiveCamera): Table {
  /** Half the table's width and depth. */
  const size = uniform(new Vector2());

  // Each plank is cut from its own board. The grain carries on down the edge.
  const plank = attribute('aPlank', 'vec4');
  const offMiddle = positionStood.z.sub(plank.x.mul(size.y).div(RADIUS));
  const across = offMiddle.add(TABLE_TOP - 0.05).sub(positionStood.y.min(TABLE_TOP - 0.05)).clamp(-0.36, 0.36);
  const alongTop = vec2(positionStood.x.add(plank.z), plank.y.floor().add(0.5).mul(0.75).sub(3).add(across));
  // Rough, dry wood: the lanterns light it without shining in it.
  const { material: tableMaterial, sample: grain } = woodMaterial(boards, alongTop, 0.92);

  // Faded by sun and rain in patches, darker where it has been handled least.
  const faded = smoothstep(0.35, 0.68, noise(positionStood.xz.mul(vec2(0.035, 0.11)).add(plank.w)).r);
  const silver = vec3(1, 0.84, 0.66).mul(luminance(grain.rgb).mul(0.95).add(0.02));
  const planed = mix(grain.rgb.mul(vec3(0.92, 0.95, 1)), silver, faded.mul(0.5).add(0.3)).mul(plank.w.mul(0.62).add(0.7));
  // Edges worn down, with years of dirt in the gaps.
  const toSeam = plank.y.fract().mul(size.y).div(RADIUS).sub(offMiddle.abs());
  const seam = smoothstep(0.012, 0.075, toSeam).mul(0.62).add(0.38);
  // Splits run in from the ends, where the wood dries first.
  const reach = size.x.mul(plank.x.div(RADIUS).pow(2).oneMinus().max(0).sqrt());
  const fromEnd = reach.sub(positionStood.x.abs());
  const leftOrRight = positionStood.x.sign().mul(1.7).add(plank.w.mul(9));
  const wander = noise(vec2(positionStood.x.mul(0.21), plank.w)).r.sub(0.5).mul(0.12);
  const checkAt = (offset: number): Float => offMiddle.add(wander).sub(leftOrRight.add(offset).sin().mul(0.2)).abs();
  const opening = (length: number): Float => fromEnd.div(length).oneMinus().clamp(0, 1).mul(0.013);
  const check = smoothstep(0.006, -0.002, checkAt(0).sub(opening(0.9)).min(checkAt(2.4).sub(opening(0.55)))).mul(smoothstep(0.95, 0.8, fromEnd));
  // Iron nails, two to a plank, hold the top to the beams below. Rust has run into the grain round them.
  const nail = vec2(positionStood.x.abs().sub(size.x.mul(STANCE.x)), offMiddle.abs().sub(0.16));
  const nailHead = smoothstep(0.036, 0.028, nail.length());
  const rust = exp(nail.mul(vec2(5, 22)).length().negate()).mul(0.6);
  const ironed = mix(planed.mul(rust.oneMinus()), vec3(0.022, 0.018, 0.017).add(smoothstep(0.03, 0, nail.add(0.01).length()).mul(0.03)), nailHead);
  // Sawn ends show the tree's rings, and the rubbed corner between is paler.
  const sawn = smoothstep(0.55, 0.85, normalStood.x.abs());
  const rings = vec2(offMiddle.add(plank.w.sub(0.5).mul(0.3)), positionStood.y.sub(TABLE_TOP + 0.25)).length().add(grain.r.mul(0.03)).mul(95).sin().mul(0.24).add(0.8);
  const corner = smoothstep(0.98, 0.8, normalStood.y).mul(smoothstep(0.2, 0.6, normalStood.y));
  const wooden = mix(ironed, vec3(0.2, 0.128, 0.078).mul(rings), sawn).mul(corner.mul(0.4).add(1)).mul(seam).mul(check.mul(0.85).oneMinus());
  tableMaterial.colorNode = wooden;

  // A faint, blurred glow of the cards and fireworks on the wood, broken up by the grain.
  const mirror = makeMirror(camera, TABLE_TOP, 1, true);
  mirror.camera.layers.set(ON_TABLE);
  /** Which mipmap to read. Smaller reflections need a larger one to look as blurred. */
  const blur = uniform(3);
  const wobble = vec2(grain.r.sub(0.12).mul(0.07), grain.a.sub(0.9).mul(0.06));
  const polish = normalize(cameraPosition.sub(positionWorld)).y.oneMinus().pow(3).mul(0.13).add(0.015).mul(grain.a);
  const facingUp = smoothstep(0.9, 0.99, normalWorldGeometry.y);
  const reflected = mirror.image.sample(screenUV.flipX().add(wobble)).level(blur).rgb;
  tableMaterial.emissiveNode = reflected.mul(polish).mul(facingUp).add(sideLight(wooden).mul(facingUp.oneMinus()));

  const top = new Mesh(topShape(), tableMaterial);
  top.position.y = TABLE_TOP;
  const bareWood = timber(boards, 0.9);
  const legs = new InstancedMesh(legShape(), bareWood, 4);
  legs.frustumCulled = false;
  const apron = new Mesh(new BufferGeometry(), bareWood);

  // Little light reaches under it.
  const underTable = smoothstep(0.45, 1.35, positionWorld.xz.div(size).length()).mul(0.88).add(0.12);
  // Darkest close round the feet, so that they stand on the dock.
  const foot = positionWorld.xz.abs().sub(size.mul(vec2(STANCE.x, STANCE.z))).abs().sub(vec2(0.17, 0.15)).max(0).length();
  const contact = smoothstep(-0.05, 0.4, foot).mul(0.85).add(0.15);

  const parts = [top, apron, legs];
  for (const mesh of parts) {
    mesh.receiveShadow = mesh.castShadow = true;
    // Hidden from the lake's low viewpoint, or too dark to matter in it.
    mesh.layers.set(UNREFLECTED);
  }
  return {
    parts,
    mirror: mirror.image.target,
    shade: underTable.mul(contact),
    setQuality(quality) {
      // Cards are sharp but seen here only as a blur, so half the lake's size is plenty.
      mirror.setQuality({ ...quality, reflections: quality.reflections / 2 });
      blur.value = 3 + Math.log2(quality.reflections);
    },
    arrange(table) {
      // The panels may have moved, or the picture's size changed, but not the table.
      if (size.value.x === table.x && size.value.y === table.z) return;
      size.value.set(table.x, table.z);
      top.scale.set(table.x / RADIUS, 1, table.z / RADIUS);
      apron.geometry.dispose();
      apron.geometry = frameShape(table);
      for (let i = 0; i < 4; i++) {
        const [x, z] = [i % 2 ? 1 : -1, i < 2 ? 1 : -1];
        const place = new Matrix4().makeRotationY(z > 0 ? 0 : Math.PI);
        legs.setMatrixAt(i, place.setPosition(x * table.x * STANCE.x, 0, z * table.z * STANCE.z));
      }
      legs.instanceMatrix.needsUpdate = true;
    },
  };
}
