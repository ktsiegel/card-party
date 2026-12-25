import {
  CatmullRomCurve3,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { color, cross, mix, modelViewMatrix, normalView, positionGeometry, positionViewDirection, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { type Float, noise, ON_TABLE, UNREFLECTED } from '../shared';
import { makePicture } from '../stack-signs';

/** Up out of the collar, over in an arch, then once round in a loop that faces the camera. */
const fuseCurve = new CatmullRomCurve3([
  ...[[0, 1.05, 0], [0.03, 1.48, 0], [0.27, 1.84, 0.02], [0.66, 1.84, 0.12], [0.95, 1.5, 0.3]].map(([x, y, z]) => new Vector3(x, y, z)),
  ...Array.from({ length: 9 }, (_, i) => {
    const angle = -2.2 + i * 0.77;
    const nearer = i * 0.045;
    return new Vector3(1.42 + Math.cos(angle) * 0.42, 1.42 + Math.sin(angle) * 0.32 + nearer, 0.35 - Math.sin(angle) * 0.28 + nearer);
  }),
  new Vector3(2.1, 1.52, 0.95),
]);
const FUSE_STEPS = 160;
const FUSE_SIDES = 8;

/** What can be painted on the ball: how many lives are left, or that nobody knows. */
const LIVES = '0123?';
/** The pixels of each of them, across and down. */
const CELL = 256;
/** How large they are and how far below the middle, clear of the collar, if the ball's radius is 1. */
const PAINTED = { size: 1.75, y: -0.22 };

/** The lives in cream paint, always upright and turned to the camera. `share` is how much of the ball's surface is paint. */
function makeLives() {
  const { map, context } = makePicture(CELL * LIVES.length, CELL);
  context.font = `900 ${CELL * 0.86}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.fillStyle = '#fff';
  [...LIVES].forEach((each, i) => context.fillText(each, CELL * (i + 0.5), CELL * 0.81));
  const which = uniform(3);
  const scale = uniform(1);
  const toCamera = modelViewMatrix.mul(vec4(0, 0, 0, 1)).xyz.negate().normalize();
  const right = cross(vec3(0, 1, 0), toCamera).normalize();
  const up = cross(toCamera, right);
  const at = vec2(normalView.dot(right), normalView.dot(up).sub(PAINTED.y)).div(scale.mul(PAINTED.size)).add(0.5);
  const inside = at.x.sub(0.5).abs().max(at.y.sub(0.5).abs()).lessThan(0.49);
  const share = texture(map, vec2(at.x.add(which).div(LIVES.length), at.y)).a.mul(inside.select(1, 0));
  return { share, which, scale };
}

/** The bomb with its fuse, standing at the origin. The ball's radius is 1. */
export function makeBody() {
  const heat = uniform(0);
  const iron = new MeshStandardNodeMaterial();
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  // Night sky caught at the edge and one soft window of light, as on polished cast iron.
  const sheen = vec3(0.06, 0.1, 0.17).mul(facing.oneMinus().pow(3));
  const spot = smoothstep(0.9, 1, normalView.dot(vec3(-0.45, 0.58, 0.68))).pow(2).mul(0.3);
  iron.roughnessNode = noise(positionGeometry.xy.mul(0.7)).r.sub(0.5).mul(0.35).add(0.42);
  const lives = makeLives();
  iron.colorNode = mix(color('#0d0f14'), color('#f8eed6'), lives.share);
  // It shines a little by itself, to be read at night.
  const paintGlow = vec3(0.62, 0.52, 0.36).mul(lives.share);
  iron.emissiveNode = sheen.add(paintGlow).add(vec3(1, 0.8, 0.58).mul(spot)).add(vec3(0.95, 0.1, 0.012).mul(heat).mul(facing.pow(2.5)));
  const ball = new Mesh(new SphereGeometry(1, 36, 24), iron);
  ball.userData = { lives: lives.which };

  const brass = new MeshStandardNodeMaterial({ color: '#8a5a22', roughness: 0.45, metalness: 0.35, emissive: '#3a1f08', emissiveIntensity: 0.5 });
  const profile = [[0, 0.9], [0.36, 0.9], [0.4, 0.96], [0.4, 1.02], [0.33, 1.05], [0.3, 1.16], [0.35, 1.2], [0.35, 1.27], [0.3, 1.3], [0.17, 1.3], [0.15, 1.2], [0, 1.2]];
  const collar = new Mesh(new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 28), brass);

  // Cream and red strands plaited round each other, charred just behind the flame.
  const left = uniform(1);
  const cord = new MeshStandardNodeMaterial({ roughness: 0.9 });
  const strand = (turn: number): Float => uv().x.mul(38).add(uv().y.mul(turn)).fract().sub(0.5).abs().mul(2);
  const plait = mix(vec3(0.95, 0.8, 0.55), vec3(0.6, 0.05, 0.02), smoothstep(0.68, 0.76, strand(-2))).mul(smoothstep(0, 0.45, strand(2)).mul(0.65).add(0.35));
  const behind = left.sub(uv().x);
  cord.colorNode = mix(vec3(0.012), plait, smoothstep(0.012, 0.045, behind));
  cord.emissiveNode = plait.mul(0.16).add(vec3(2, 0.45, 0.05).mul(smoothstep(0.014, 0, behind)));
  const fuse = new Mesh(new TubeGeometry(fuseCurve, FUSE_STEPS, 0.115, FUSE_SIDES), cord);

  // Leaning a little to the side the fuse curls, as if it had rolled there.
  const tilted = new Group();
  tilted.position.y = 1;
  tilted.rotation.set(0.24, 0, -0.2);
  tilted.add(ball, collar, fuse);
  for (const mesh of [ball, collar, fuse]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.set(UNREFLECTED);
    mesh.layers.enable(ON_TABLE);
  }

  // Settles it on the wood, where its own shadow is faint.
  const shadeMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  shadeMaterial.colorNode = vec4(vec3(0), smoothstep(1, 0.15, positionGeometry.xz.length()).mul(0.75));
  const shade = new Mesh(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), shadeMaterial);
  shade.position.y = 0.012;
  shade.layers.set(UNREFLECTED);

  const body = new Group();
  body.add(tilted, shade);
  return {
    body,
    collar,
    /** How much it glows from within, from 0 to 1. */
    heat,
    /** Paints how many lives are left on it, or a question mark, at `scale` times the usual size. */
    paint(count: number | undefined, scale: number): void {
      lives.which.value = count ?? LIVES.indexOf('?');
      lives.scale.value = scale;
    },
    /** Cuts the fuse to a share of its length. */
    cut(length: number): void {
      left.value = length;
      fuse.geometry.setDrawRange(0, Math.round(length * FUSE_STEPS) * FUSE_SIDES * 6);
    },
    /** Puts `target` where the fuse ends in the world if a share of it is left. */
    fuseEnd(length: number, target: Vector3): void {
      fuse.updateWorldMatrix(true, false);
      fuse.localToWorld(fuseCurve.getPointAt(length, target));
    },
  };
}
