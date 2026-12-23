import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  HalfFloatType,
  InstancedMesh,
  LatheGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  type PerspectiveCamera,
  type Texture,
  Vector2,
  type WebGPURenderer,
} from 'three/webgpu';
import { bumpMap, cameraPosition, float, hash, luminance, mix, mx_noise_float, normalize, normalWorldGeometry, positionGeometry, positionWorld, reflector, screenUV, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { Layout } from './layout';
import { LANTERNS, ON_TABLE, seededRandom, UNREFLECTED, type Vec2 } from './shared';

export const TABLE_TOP = 0.86;
/** The table is built round, at this radius, then stretched into an oval. */
const RADIUS = 3;
const THICKNESS = 0.21;
/** Where the legs stand round the oval, in turns from its right end. */
const LEGS = [0.18, 0.32, 0.5, 0.68, 0.82, 1];
/** World size covered by one wood texture. */
const WOOD_SPAN = 6;

/** Boards with their grain along x: color in rgb, surface height in alpha. */
function wood(at: Vec2, boardWidth: number) {
  const board = at.y.div(boardWidth).floor();
  const seed = hash(board.add(50));
  const across = at.y.div(boardWidth).fract();
  const wander = mx_noise_float(vec3(at.x.mul(0.45).add(seed.mul(60)), at.y.mul(1.3), seed.mul(17))).mul(0.5);
  const rings = at.y.add(wander.mul(0.55)).mul(26).add(mx_noise_float(vec3(at.x.mul(1.4), at.y.mul(7), seed.mul(9))).mul(1.3));
  const late = rings.sin().mul(0.5).add(0.5).pow(2.4);
  const fibre = mx_noise_float(vec3(at.x.mul(5), at.y.mul(130), seed.mul(31))).mul(0.5).add(0.5);
  const pores = smoothstep(0.66, 0.86, mx_noise_float(vec3(at.x.mul(9), at.y.mul(210), seed.mul(77))).mul(0.5).add(0.5));
  const blotch = mx_noise_float(vec3(at.mul(0.9), seed.mul(5))).mul(0.5).add(0.5);

  const pale = vec3(0.33, 0.17, 0.08);
  const dark = vec3(0.085, 0.034, 0.015);
  const grain = late.mul(0.62).add(fibre.mul(0.28)).add(blotch.mul(0.22)).clamp(0, 1);
  const tone = mix(pale, dark, grain).mul(seed.mul(0.45).add(0.75)).mul(pores.mul(0.45).oneMinus());
  const edge = across.min(across.oneMinus()).mul(boardWidth);
  const seam = smoothstep(0.004, 0.016, edge);
  return vec4(tone.mul(seam.mul(0.85).add(0.15)), seam.mul(0.8).add(grain.mul(0.12).oneMinus().mul(0.2)));
}

/** Draws the boards into a texture once, so the grain is filtered smoothly and costs little per frame. */
function bakeWood(renderer: WebGPURenderer, boardWidth: number): Texture {
  const target = new RenderTarget(2048, 2048, { type: HalfFloatType, generateMipmaps: true, depthBuffer: false });
  const map = target.texture;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 8;
  const material = new NodeMaterial();
  material.fragmentNode = wood(uv().mul(WOOD_SPAN), boardWidth);
  const quad = new QuadMesh(material);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(previous);
  material.dispose();
  return map;
}

/** A square leg that curves outwards (+z) to its foot, like those of a low Japanese table. */
function legShape(): BoxGeometry {
  const height = TABLE_TOP - THICKNESS + 0.02;
  const shape = new BoxGeometry(0.34, height, 0.34, 1, 10, 1);
  const at = shape.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const down = Math.max(0, 0.5 - at.getY(i) / height);
    const width = 1 - 0.45 * Math.sin(down * Math.PI * 0.75) ** 2;
    at.setXYZ(i, at.getX(i) * width, (1 - down) * height, at.getZ(i) * width - 0.22 + 0.62 * down ** 1.6);
  }
  shape.computeVertexNormals();
  return shape;
}

/** Bare wood: the caller sets the color, starting from the sample it returns. */
function woodMaterial(map: Texture, at: Vec2, roughness: number) {
  const material = new MeshStandardNodeMaterial();
  const sample = texture(map, at.div(WOOD_SPAN).add(0.5));
  material.roughnessNode = float(roughness).add(sample.a.oneMinus().mul(0.5)).add(sample.r.mul(0.25));
  material.normalNode = bumpMap(sample.a, float(0.6));
  return { material, sample };
}

export interface Furniture {
  group: Group;
  darkWood: MeshStandardNodeMaterial;
  /** The table's own parts. */
  table: { top: Mesh; apron: Mesh; legs: InstancedMesh };
  arrange(layout: Layout): void;
}

export function makeFurniture(renderer: WebGPURenderer, camera: PerspectiveCamera): Furniture {
  const group = new Group();
  const darkWood = new MeshStandardNodeMaterial({ color: '#2a160c', roughness: 0.55 });

  /** Half the table's width and depth. */
  const size = uniform(new Vector2());

  const tableWood = bakeWood(renderer, 0.6);
  // Rough enough that the lanterns light it without shining in it.
  const { material: tableMaterial, sample: grain } = woodMaterial(tableWood, positionWorld.xz, 0.8);
  // A dark ring inlaid near the rim. Dividing by the slope keeps its width even all the way round.
  const ring = size.sub(0.24);
  const around = positionWorld.xz.div(ring);
  const fromRing = around.length().mul(around.length().sub(1)).div(around.div(ring).length().max(0.001));
  const inlay = smoothstep(0.012, 0.004, fromRing.abs().sub(0.018));
  tableMaterial.colorNode = mix(grain.rgb, vec3(0.018, 0.007, 0.004), inlay.mul(0.85));

  // Polish: a soft reflection of the cards and fireworks, broken up a little by the grain.
  const mirror = reflector({ resolutionScale: 0.5, bounces: false, generateMipmaps: true });
  mirror.target.rotation.x = -Math.PI / 2;
  mirror.target.position.y = TABLE_TOP;
  mirror.reflector.getVirtualCamera(camera).layers.set(ON_TABLE);
  const wobble = vec2(grain.r.sub(0.12).mul(0.02), grain.a.sub(0.9).mul(0.03));
  const polish = normalize(cameraPosition.sub(positionWorld)).y.oneMinus().pow(3).mul(0.75).add(0.06).mul(grain.a);
  const facingUp = smoothstep(0.9, 0.99, normalWorldGeometry.y);
  const reflected = mirror.sample(screenUV.flipX().add(wobble)).level(float(1.6)).rgb;
  tableMaterial.emissiveNode = reflected.mul(polish).mul(facingUp);
  group.add(mirror.target);

  const rim: Vector2[] = [new Vector2(0, 0), new Vector2(RADIUS - 0.05, 0)];
  for (let i = 1; i <= 10; i++) {
    const angle = (i / 10) * Math.PI * 0.5;
    rim.push(new Vector2(RADIUS - 0.05 + Math.sin(angle) * 0.05, -0.05 + Math.cos(angle) * 0.05));
  }
  rim.push(new Vector2(RADIUS - 0.02, -0.17), new Vector2(RADIUS - 0.14, -THICKNESS), new Vector2(0, -THICKNESS));
  const top = new Mesh(new LatheGeometry(rim.reverse(), 160), tableMaterial);
  top.position.y = TABLE_TOP;
  top.name = 'tabletop';

  // Grain along the leg. A little light of its own, as the tabletop keeps the lanterns off it.
  const along = vec2(positionGeometry.y, positionGeometry.x.add(positionGeometry.z));
  const { material: legMaterial, sample: legGrain } = woodMaterial(tableWood, along, 0.7);
  legMaterial.colorNode = legGrain.rgb;
  legMaterial.emissiveNode = legGrain.rgb.mul(0.12);
  const legs = new InstancedMesh(legShape(), legMaterial, LEGS.length);
  legs.name = 'legs';
  legs.frustumCulled = false;
  const apron = new Mesh(new CylinderGeometry(RADIUS - 0.2, RADIUS - 0.2, 0.2, 96, 1, true), legMaterial);
  apron.name = 'apron';
  apron.position.y = TABLE_TOP - THICKNESS - 0.1;
  group.add(top, apron, legs);

  // Boards run away from the viewer, leading the eye out to the water.
  const { material: deckMaterial, sample: boards } = woodMaterial(bakeWood(renderer, 0.375), positionWorld.zx, 0.62);
  // Weathered grey next to the oiled table, so the table stays the warm thing in the frame.
  const planks = boards.rgb.mul(0.5);
  const underTable = smoothstep(0.45, 1.35, positionWorld.xz.div(size).length());
  deckMaterial.colorNode = mix(planks, vec3(0.62, 0.72, 0.8).mul(luminance(planks).mul(0.65).add(0.045)), 0.95).mul(underTable.mul(0.88).add(0.12));
  const deck = new Mesh(new BoxGeometry(17, 0.16, 15.9), deckMaterial);
  deck.position.set(0, -0.08, 3.05);
  group.add(deck);

  const random = seededRandom(2);
  const piles = new InstancedMesh(new CylinderGeometry(0.11, 0.12, 1.4, 16), darkWood, 9);
  for (let i = 0; i < 9; i++) piles.setMatrixAt(i, new Matrix4().makeTranslation(-8 + i * 2 + random() * 0.05, -0.72, -4.7));
  group.add(piles);

  // A post and arm for each lantern.
  const posts: Mesh[] = [];
  for (const { position, radius } of LANTERNS) {
    const side = Math.sign(position.x);
    const armHeight = position.y + radius * 2.68;
    const postX = position.x + side * 1.15;
    const post = new Mesh(new BoxGeometry(0.17, armHeight + 0.45, 0.17), darkWood);
    post.position.set(postX, (armHeight + 0.45) / 2, position.z);
    const arm = new Mesh(new BoxGeometry(1.75, 0.12, 0.12), darkWood);
    arm.position.set(position.x + side * 0.45, armHeight + 0.05, position.z);
    const brace = new Mesh(new BoxGeometry(0.75, 0.075, 0.075), darkWood);
    brace.position.set(postX - side * 0.27, armHeight - 0.24, position.z);
    brace.rotation.z = side * 0.8;
    group.add(post, arm, brace);
    posts.push(post, arm, brace);
  }

  for (const mesh of group.children) mesh.receiveShadow = mesh.castShadow = true;
  // The overhead light's shadow map barely reaches the posts and would cut them in half.
  for (const mesh of posts) mesh.receiveShadow = mesh.castShadow = false;
  // Hidden from the lake's low viewpoint, or too dark to matter in it.
  for (const mesh of [top, apron, legs, deck]) mesh.layers.set(UNREFLECTED);
  return {
    group,
    darkWood,
    table: { top, apron, legs },
    arrange({ table }) {
      size.value.set(table.x, table.z);
      for (const mesh of [top, apron]) mesh.scale.set(table.x / RADIUS, 1, table.z / RADIUS);
      LEGS.forEach((turn, i) => {
        const [x, z] = [Math.cos(turn * 2 * Math.PI) * table.x, Math.sin(turn * 2 * Math.PI) * table.z];
        // Facing straight out from the rim.
        const outwards = Math.atan2(x / table.x ** 2, z / table.z ** 2);
        legs.setMatrixAt(i, new Matrix4().makeRotationY(outwards).setPosition(x, 0, z));
      });
      legs.instanceMatrix.needsUpdate = true;
    },
  };
}
