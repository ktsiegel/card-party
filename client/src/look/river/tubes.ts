import { Euler, type Group, Mesh, MeshStandardNodeMaterial, type SkinnedMesh, TorusGeometry, Vector3 } from 'three/webgpu';
import { mix, normalWorld, positionViewDirection, normalView, positionWorld, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import { type Float, noise, tint, type Vec3 } from '../shared';
import type { Sit } from '../players';
import { clock, RIVER } from './course';
import { roomAt } from './raft';

/** Half a tube's height, in the size of its animal, and how much higher it is at the belly than outside. */
const [THICK, RISE] = [0.25, 0.09];
/** Half its width, at the most. Broad, to show on both sides of the cards. */
const WIDEST = 0.46;
/** How thin a tail may squeeze it. */
const THINNEST = 0.3;
const [AROUND, SIDES] = [72, 18];

/** Where on the tube: `around` from 0 to 1, and `over` from 0 on the outside, up over the top at 0.25, to 0.5 on the inside. */
type Pattern = (around: Float, over: Float) => Vec3;

const stripe = (at: Float, share: number, soft = 0.03): Float => smoothstep(share + soft, share - soft, at.fract().sub(0.5).abs().mul(2));

const PATTERNS: Pattern[] = [
  // A swirl of teal and cream.
  (around, over) => mix(tint('#fff0cf'), tint('#12908c'), stripe(around.mul(8).add(over.mul(1.5)), 0.52, 0.05)),
  // Slices of orange, with pale pith between them and a bright rind outside.
  (around, over) => {
    const slice = around.mul(12).fract().sub(0.5).abs().mul(2);
    const flesh = mix(tint('#ffe6b0'), tint('#ff9a1f'), smoothstep(0.93, 0.83, slice).mul(smoothstep(0.09, 0.13, over)).mul(smoothstep(0.47, 0.42, over)));
    return mix(tint('#f47a10'), flesh, smoothstep(0.05, 0.06, over).mul(smoothstep(0.53, 0.52, over)));
  },
  // A chocolate doughnut with sprinkles.
  (around, over) => {
    const drips = around.mul(6.283 * 9).sin().mul(0.018).add(around.mul(6.283 * 5).sin().mul(0.014));
    const iced = smoothstep(0.045, 0.06, over.add(drips)).mul(smoothstep(0.53, 0.51, over));
    const cell = vec2(around.mul(44), over.mul(12).add(around.mul(44).floor().mul(0.37)));
    const which = cell.floor().dot(vec2(12.99, 78.23)).sin().mul(43758.5).fract();
    const at = cell.fract().sub(0.5);
    const turn = which.mul(6.28);
    const lying = vec2(at.x.mul(turn.cos()).add(at.y.mul(turn.sin())), at.y.mul(turn.cos()).sub(at.x.mul(turn.sin())));
    const sprinkle = smoothstep(0.13, 0.08, vec2(lying.x.abs().sub(0.2).max(0), lying.y).length());
    const color = mix(mix(tint('#ffd23e'), tint('#4fc3f0'), smoothstep(0.32, 0.34, which)), mix(tint('#fff6e2'), tint('#7ed957'), smoothstep(0.82, 0.84, which)), smoothstep(0.62, 0.64, which));
    return mix(tint('#d99a4e'), mix(tint('#4a2410'), color, sprinkle), iced);
  },
  // Sunny yellow with white daisies.
  (around, over) => {
    const cell = vec2(around.mul(18), over.mul(5).add(around.mul(18).floor().mod(2).mul(0.5)));
    const at = cell.fract().sub(0.5).mul(vec2(1.15, 1));
    const petals = at.y.atan(at.x).mul(6).cos().mul(0.07).add(0.3);
    const flower = smoothstep(0.02, -0.02, at.length().sub(petals));
    return mix(mix(tint('#ffc21f'), tint('#fffaf0'), flower), tint('#f08a12'), smoothstep(0.13, 0.1, at.length()));
  },
  // A lifebuoy, red and white.
  (around) => mix(tint('#fff4e4'), tint('#d8291c'), stripe(around.mul(4), 0.5, 0.012)),
];

function makeMaterial(pattern: Pattern): MeshStandardNodeMaterial {
  const [around, over] = [uv().x, uv().y];
  // Welded along the outside and the inside, where the plastic puckers.
  const weld = over.fract().sub(0.5).abs().sub(0.5).abs().min(over.sub(0.5).abs());
  const seam = smoothstep(0.012, 0.004, weld);
  const pucker = around.mul(6.283 * 40).sin().mul(smoothstep(0.09, 0, weld)).mul(0.07);
  const color = pattern(around, over).mul(pucker.add(1)).mul(seam.mul(0.25).oneMinus());
  const wet = smoothstep(0.12, 0.02, positionWorld.y.sub(RIVER)).mul(0.4).oneMinus();
  const material = new MeshStandardNodeMaterial({ roughness: 0.42 });
  material.colorNode = color.mul(wet).mul(0.85);
  // Thin plastic lets some light through, and catches the bright sky at its edge.
  const edge = normalView.dot(positionViewDirection).clamp(0, 1).oneMinus().pow(3);
  const gleam = smoothstep(0.93, 1, normalView.dot(vec3(-0.35, 0.8, 0.48))).mul(noise(vec2(around.mul(3), over)).r.add(0.3)).mul(0.3);
  material.emissiveNode = color.mul(wet).mul(0.16).add(vec3(1, 0.7, 0.4).mul(edge.mul(0.1).add(gleam)));
  material.receivedShadowPositionNode = positionWorld.add(normalWorld.mul(0.04));
  return material;
}

/** How an animal fits a tube, in its own size: how wide the hole is, and how high the tube may be all the way round. */
interface Fit {
  hole: number;
  /** How low its hands hang. */
  hands: number;
  /** How far its tail reaches at the height of the tube, and the tail's least height there, all the way round from +x by way of +z. */
  tail: number[];
  under: number[];
}

/** Bones of the trunk and legs come first, then arms, a golf club and tears, and then the tail and ears. */
const [TRUNK, CLUB, TAILS] = [6, 14, 22];

const fits = new WeakMap<Group, Fit>();
function fitTo(avatar: Group): Fit {
  const known = fits.get(avatar);
  if (known) return known;
  const body = avatar.children[0] as SkinnedMesh;
  const [bones, weights] = [body.geometry.getAttribute('skinIndex'), body.geometry.getAttribute('skinWeight')];
  const point = new Vector3();
  let [hole, hands] = [0, 0.8];
  const lowest = Array<number>(AROUND).fill(0.9);
  const reach = Array<number>(AROUND).fill(0);
  avatar.updateMatrixWorld(true);
  for (let i = 0; i < bones.count; i++) {
    const [bone] = [0, 1, 2, 3].map((j) => [bones.getComponent(i, j), weights.getComponent(i, j)] as const).sort((a, b) => b[1] - a[1])[0]!;
    if (bone >= CLUB && bone < TAILS) continue;
    body.getVertexPosition(i, point);
    if (bone >= TRUNK && bone < CLUB) {
      hands = Math.min(hands, point.y);
      continue;
    }
    const out = Math.hypot(point.x, point.z);
    const behind = point.z < -0.25 && out > 0.4;
    if (bone < TRUNK && !behind && point.y > 0.16 && point.y < 0.45) hole = Math.max(hole, out);
    if (behind && point.y < 0.55 && out < hole + 0.7) {
      const at = Math.round((Math.atan2(point.z, point.x) / (Math.PI * 2)) * AROUND + AROUND) % AROUND;
      lowest[at] = Math.min(lowest[at]!, point.y);
      reach[at] = Math.max(reach[at]!, out);
    }
  }
  // Clear on both sides of the tail too, as it wags, and with no sharp bends.
  const around = (values: number[], at: number): number => values[(at + AROUND) % AROUND]!;
  const near = (values: number[], pick: (...near: number[]) => number): number[] => values.map((_, at) => pick(...Array.from({ length: 13 }, (_, j) => around(values, at + j - 6))));
  const smooth = (values: number[]): number[] => values.map((_, at) => Array.from({ length: 9 }, (_, j) => around(values, at + j - 4)).reduce((sum, value) => sum + value) / 9);
  const fit = { hole: hole - 0.02, hands, tail: smooth(near(reach, Math.max)), under: smooth(near(lowest, Math.min)) };
  fits.set(avatar, fit);
  return fit;
}

/** Bends a ring to fit round the hips. It is squeezed thinner by a tail, and pressed down by one too long for that. */
function shape(tube: Mesh, { hole, tail, under }: Fit, middle: number, wide: number): void {
  const position = tube.geometry.getAttribute('position');
  const normal = tube.geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    const around = i % (AROUND + 1);
    // The other way round than its texture, or it would be inside out.
    const angle = (-around / AROUND) * Math.PI * 2;
    const over = (Math.floor(i / (AROUND + 1)) / SIDES) * Math.PI * 2;
    const at = (AROUND - around) % AROUND;
    const outside = hole + wide * 2;
    const room = tail[at]! && tail[at]! + 0.08;
    const inside = Math.max(hole, Math.min(room, outside - THINNEST));
    const long = Math.min(1, Math.max(0, (room - inside) / 0.12));
    const height = middle - long * Math.max(0, middle - (under[at]! - THICK - 0.03));
    const half = (outside - inside) / 2;
    const out = inside + half + Math.cos(over) * half;
    position.setXYZ(i, Math.cos(angle) * out, height + Math.sin(over) * THICK - Math.cos(over) * RISE, Math.sin(angle) * out);
    const [flat, steep] = [Math.cos(over) / half, Math.sin(over) / THICK];
    const size = Math.hypot(flat, steep);
    normal.setXYZ(i, (Math.cos(angle) * flat) / size, steep / size, (Math.sin(angle) * flat) / size);
  }
  position.needsUpdate = normal.needsUpdate = true;
  tube.geometry.computeBoundingSphere();
}

interface Seated {
  body: Group;
  avatar: SkinnedMesh;
  tube: Mesh;
  radius: number;
}

export interface Tubes {
  sit: Sit;
  /** Rocks the animals on the water, and turns each tube with the hips in it. Says where each one is, and how big. */
  update(show: (player: number, x: number, z: number, radius: number) => void): void;
}

export function makeTubes(): Tubes {
  const seated: Seated[] = [];
  const [root, hips, turn] = [new Vector3(), new Vector3(), new Euler()];
  return {
    sit(player, body, avatar) {
      let tube = seated[player]?.tube;
      if (!tube) {
        tube = new Mesh(new TorusGeometry(1, THICK, SIDES, AROUND), makeMaterial(PATTERNS[player % PATTERNS.length]!));
        tube.castShadow = tube.receiveShadow = true;
        body.add(tube);
      }
      const fit = fitTo(avatar);
      const size = body.scale.y;
      // As deep in the water whatever the size of the animal, but never up in the way of its arms.
      // Hands may rest on it, but not in it.
      const height = Math.min(0.34, fit.hands - THICK + 0.02, Math.max(0.27, (RIVER + 0.09) / size));
      // Never touching the raft, however near the seat is.
      const { x, z } = body.parent!.position;
      const wide = Math.min(WIDEST, ((roomAt(x, z) - 0.08) / size - fit.hole) / 2);
      shape(tube, fit, height, wide);
      const radius = fit.hole + wide * 2;
      seated[player] = { body, avatar: avatar.children[0] as SkinnedMesh, tube, radius };
      // Room for wreckage to float past.
      return radius * 1.06;
    },
    update(show) {
      seated.forEach(({ body, avatar, tube, radius }, i) => {
        const t = clock.value + i * 2.3;
        body.position.y = Math.sin(t * 1.15) * 0.035 + Math.sin(t * 0.71) * 0.02;
        body.rotation.x = Math.sin(t * 0.83) * 0.018;
        body.rotation.z = Math.sin(t * 0.97 + 1) * 0.02;
        // It goes where the hips go, and hops along with them, though not as high.
        const [trunk, middle] = avatar.skeleton.bones as [typeof avatar.skeleton.bones[0], typeof avatar.skeleton.bones[0]];
        root.copy(trunk.position);
        hips.copy(middle.position).setY(0).applyEuler(turn.copy(trunk.rotation));
        // Soft enough to give when the animal squats, or leans over it to swing a club.
        const golf = Math.min(1, Math.max(0, trunk.rotation.y / 1.5));
        const squat = trunk.scale.y - 1;
        tube.position.set(hips.x * 0.9, root.y * 0.5 + squat * 0.5 - golf * 0.08, hips.z * 0.9);
        tube.rotation.set(golf * 0.08, trunk.rotation.y, trunk.rotation.z * 0.25 + middle.rotation.z * 0.1, 'YXZ');
        const { x, z } = body.parent!.position;
        show(i, x, z, (radius - 0.03) * body.scale.y);
      });
    },
  };
}
