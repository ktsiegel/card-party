import {
  AdditiveBlending,
  CylinderGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PointLight,
  Quaternion,
  Sprite,
  SpriteNodeMaterial,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { exp, float, mix, normalView, positionGeometry, positionViewDirection, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import { type Lantern, LANTERNS, noise, seededRandom, time, UNREFLECTED, WATER_LEVEL } from './shared';

/** Tall enough to read as a paper lantern: a barrel shape with fine bamboo ribs. */
const HEIGHT = 2.35;
const RIBS = 15;

function paperMaterial(brightness: number): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  const up = positionGeometry.y.div(HEIGHT).add(0.5);
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  // The candle hangs low in the middle, so paper seen face-on near it is the brightest.
  const candle = exp(up.sub(0.42).pow(2).mul(-9)).mul(facing.pow(1.5).mul(0.85).add(0.15));
  const rib = up.mul(RIBS).fract().sub(0.5).abs().mul(2);
  const bamboo = smoothstep(0.78, 0.98, rib);
  const fibre = noise(vec2(uv().x.mul(3), up.mul(1.6))).r.sub(0.5);
  const flicker = time.mul(2.3).sin().mul(time.mul(3.7).sin()).mul(0.035).add(1);
  const paper = mix(vec3(0.62, 0.085, 0.012), vec3(1, 0.55, 0.19), candle);
  material.colorNode = paper
    .mul(candle.mul(3.1).add(0.34))
    .mul(fibre.mul(0.5).add(1))
    .mul(bamboo.mul(0.42).oneMinus())
    .mul(flicker.mul(brightness));
  return material;
}

/** The soft glow of light caught in the damp air round a lantern. */
function makeHalo(size: number, strength: number): Sprite {
  const material = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, depthTest: false });
  const reach = uv().sub(0.5).length().mul(2);
  const wisps = noise(uv().mul(0.22).add(vec2(time.mul(0.006), time.mul(-0.004)))).r.add(0.5);
  const fall = exp(reach.mul(-4.2)).sub(Math.exp(-4.2)).max(0);
  material.colorNode = vec3(1, 0.47, 0.17).mul(fall.mul(wisps).mul(strength));
  const halo = new Sprite(material);
  halo.scale.setScalar(size);
  halo.layers.set(UNREFLECTED);
  return halo;
}

function makeHangingLantern({ radius, brightness }: Lantern, wood: MeshStandardNodeMaterial): Group {
  const profile = Array.from({ length: RIBS * 6 + 1 }, (_, i) => {
    const up = i / (RIBS * 6);
    const barrel = 1 - Math.abs(up * 2 - 1) ** 2.6 * 0.4;
    const pleat = Math.abs(((up * RIBS) % 1) - 0.5) * 2;
    return new Vector2(barrel - pleat ** 3 * 0.028, (up - 0.5) * HEIGHT);
  });
  const paper = new Mesh(new LatheGeometry(profile, 72), paperMaterial(brightness));
  const lantern = new Group();
  lantern.add(paper);
  for (const end of [-1, 1]) {
    const cap = new Mesh(new CylinderGeometry(0.62, 0.62, 0.15, 48), wood);
    cap.position.y = end * (HEIGHT / 2 + 0.05);
    lantern.add(cap);
  }
  const cord = new Mesh(new CylinderGeometry(0.022, 0.022, 1.5, 8), wood);
  cord.position.y = HEIGHT / 2 + 0.8;
  const tassel = new Mesh(
    new LatheGeometry([new Vector2(0, 0.62), new Vector2(0.05, 0.58), new Vector2(0.075, 0.42), new Vector2(0.05, 0.38), new Vector2(0.1, 0)], 16),
    new MeshStandardNodeMaterial({ color: '#8a1d0c', roughness: 0.9, emissive: '#5a1206', emissiveIntensity: 0.35 }),
  );
  tassel.position.y = -HEIGHT / 2 - 0.68;
  lantern.add(cord, tassel);
  lantern.scale.setScalar(radius);
  return lantern;
}

export interface Lanterns {
  group: Group;
  update(seconds: number): void;
}

const FLOATING = 26;

export function makeLanterns(wood: MeshStandardNodeMaterial): Lanterns {
  const group = new Group();

  const swinging = LANTERNS.map((lantern) => {
    // Hung from a point above, so it swings rather than spins.
    const drop = lantern.radius * (HEIGHT / 2 + 1.5);
    const pivot = new Group();
    pivot.position.copy(lantern.position).y += drop;
    const body = makeHangingLantern(lantern, wood);
    body.position.y = -drop;
    const halo = makeHalo(lantern.radius * 10, 0.55 * lantern.brightness);
    halo.position.y = -drop;
    pivot.add(body, halo);
    const light = new PointLight('#ff9a4c', 44 * lantern.brightness, 0, 2);
    light.position.copy(lantern.position);
    group.add(pivot, light);
    return pivot;
  });

  // Small paper lanterns set adrift on the lake.
  const random = seededRandom(5);
  const shape = new CylinderGeometry(0.19, 0.16, 0.36, 4, 6, true);
  shape.rotateY(Math.PI / 4);
  const material = new MeshBasicNodeMaterial();
  const up = positionGeometry.y.div(0.36).add(0.5);
  const glow = exp(up.sub(0.2).mul(-2.1)).clamp(0, 1.3);
  material.colorNode = mix(vec3(0.9, 0.16, 0.02), vec3(1, 0.6, 0.22), glow.mul(0.8)).mul(glow.mul(2.7).add(float(0.3)));
  const fleet = new InstancedMesh(shape, material, FLOATING);
  fleet.frustumCulled = false;
  const boats = Array.from({ length: FLOATING }, (_, i) => {
    const away = 5.5 + (i / FLOATING) ** 1.5 * 62 + random() * 3;
    // A loose stream that wanders from the near left out to the middle distance.
    const stream = Math.sin(away * 0.085 + 2.5) * (2.5 + away * 0.16) + (random() - 0.5) * (3 + away * 0.24);
    return { x: stream, z: -away, turn: random() * 6.28, phase: random() * 6.28, size: 0.85 + random() * 0.5 };
  });
  group.add(fleet);

  const matrix = new Matrix4();
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  const vertical = new Vector3(0, 1, 0);

  return {
    group,
    update(seconds) {
      swinging.forEach((pivot, i) => {
        pivot.rotation.z = Math.sin(seconds * 0.9 + i * 2) * 0.022 + Math.sin(seconds * 0.37 + i) * 0.014;
        pivot.rotation.x = Math.sin(seconds * 0.71 + i * 4) * 0.016;
      });
      boats.forEach((boat, i) => {
        position.set(
          boat.x + Math.sin(seconds * 0.06 + boat.phase) * 0.7,
          WATER_LEVEL + 0.15 + Math.sin(seconds * 1.1 + boat.phase) * 0.018,
          boat.z + Math.cos(seconds * 0.05 + boat.phase) * 0.6,
        );
        quaternion.setFromAxisAngle(vertical, boat.turn + Math.sin(seconds * 0.11 + boat.phase) * 0.5);
        fleet.setMatrixAt(i, matrix.compose(position, quaternion, scale.setScalar(boat.size)));
      });
      fleet.instanceMatrix.needsUpdate = true;
    },
  };
}
