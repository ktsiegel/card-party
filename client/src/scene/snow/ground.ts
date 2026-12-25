import { Float32BufferAttribute, Mesh, MeshStandardNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { attribute, cameraPosition, normalize, normalWorldGeometry, output, positionWorld, smoothstep, varying, vec2, vec3, vec4 } from 'three/tsl';
import { atFeet } from '../animal-light';
import { type Float, noise, type Vec2 } from '../shared';
import { DUSK, FIRE, POSTS, SNOWMAN, snowAt, warmth } from './terrace';

/** A trail of footprints between two points: how deep the snow is trodden there. */
function trail(at: Vec2, [fromX, fromZ]: readonly [number, number], [toX, toZ]: readonly [number, number]): Float {
  const long = Math.hypot(toX - fromX, toZ - fromZ);
  const way = vec2((toX - fromX) / long, (toZ - fromZ) / long);
  const off = at.sub(vec2(fromX, fromZ));
  const along = off.dot(way);
  const across = off.dot(vec2(way.y.negate(), way.x)).add(along.mul(0.7).sin().mul(0.3));
  const steps = along.div(0.46);
  const side = steps.floor().mod(2).mul(2).sub(1);
  const print = vec2(steps.fract().sub(0.5).mul(0.46), across.sub(side.mul(0.17))).div(vec2(0.17, 0.1)).length();
  return smoothstep(1.15, 0.6, print).mul(smoothstep(0, 0.3, along)).mul(smoothstep(long, long - 0.3, along));
}

/** Two grooves behind someone who came in on skis. */
function tracks(at: Vec2, middle: number, bend: number, phase: number): Float {
  const off = at.x.sub(middle).sub(at.y.mul(0.24).add(phase).sin().mul(bend)).abs().sub(0.2).abs();
  return smoothstep(0.085, 0.04, off).mul(smoothstep(-8.6, -7.4, at.y));
}

/** How deep the snow is pressed down. */
const pressed = (at: Vec2): Float =>
  trail(at, [-13.8, -9.6], [-6, -4.4]).max(trail(at, [8.4, -5.6], [5.8, -4.2])).max(trail(at, [-12.5, 6], [-3.6, 5.4])).max(trail(at, [1.5, -5.8], [6.8, -8])).max(trail(at, [-6.5, 15], [-2.6, 6.4])).max(tracks(at, -11.8, 1.2, 0.4).mul(0.9));

/** What stands in the snow, seen from above. */
const FEET: readonly (readonly [number, number])[] = [
  ...POSTS.map(({ x, z }) => [x, z] as const),
  [7.25, -8.7], [8, -8.9], [8.75, -8.8], [-7.25, -8.4], [5.65, -8.5], [6.3, -8.75], [-6.1, -8.7], [8.7, -1.9], [8.3, -0.2],
];

/** Snow all over the terrace, trodden down round the table. `shade` is how much light gets past the table. */
export function makeGround(shade: Float): Mesh {
  const [wide, deep, front] = [100, 36, 20];
  const geometry = new PlaneGeometry(wide, deep, 280, 150).rotateX(-Math.PI / 2).translate(0, 0, front - deep / 2);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    // Finer in the middle.
    const x = position.getX(i);
    const across = x * (0.35 + 0.65 * (Math.abs(x) / (wide / 2)) ** 1.5);
    position.setX(i, across);
    position.setY(i, snowAt(across, position.getZ(i)));
  }
  geometry.computeVertexNormals();
  // Little light gets to the foot of anything.
  const shades = Array.from({ length: position.count }, (_, i) => {
    let light = 1;
    for (const [x, z] of FEET) light *= 1 - 0.55 * Math.exp(-(((position.getX(i) - x) / 0.3) ** 2) - ((position.getZ(i) - z) / 0.3) ** 2);
    return light;
  });
  geometry.setAttribute('aFoot', new Float32BufferAttribute(shades, 1));

  const at = positionWorld.xz;
  const material = new MeshStandardNodeMaterial({ roughness: 1 });
  const dent = pressed(at);
  // One side of each print faces the light in the west, and the other lies in its shade.
  const lip = pressed(at.add(vec2(0.05, -0.035))).sub(dent);
  const [soft, fine, grain] = [noise(at.mul(0.045)), noise(at.mul(0.17)), noise(at.mul(0.9))];
  const trodden = smoothstep(9.5, 5.5, vec2(at.x.mul(0.8), at.y.add(0.5)).length().add(soft.r.sub(0.5).mul(6)));
  const bumps = soft.gb.mul(0.16).add(fine.gb.mul(trodden.mul(0.2).add(0.05))).add(grain.gb.mul(trodden.mul(0.1).add(0.03)));
  const normal = normalize(normalWorldGeometry.add(vec3(bumps.x.negate(), 0, bumps.y.negate())));
  material.colorNode = vec3(0.3, 0.34, 0.42).mul(dent.mul(0.25).oneMinus());
  const sky = DUSK.mul(normal.z.mul(-0.35).add(normal.x.mul(0.3)).add(1)).mul(fine.r.sub(0.5).mul(trodden).mul(0.3).add(1));
  const toViewer = cameraPosition.sub(positionWorld);
  // Crystals that catch the light.
  const speck = smoothstep(0.86, 0.93, noise(at.mul(3.1)).r.add(noise(at.mul(2.3).add(toViewer.xz.mul(0.02))).a.sub(0.5).mul(0.6)));
  const soot = smoothstep(2.1, 0.9, at.sub(vec2(FIRE.x, FIRE.z)).length().add(fine.r.sub(0.5).mul(1.2)));
  const lit = sky.mul(dent.mul(0.28).oneMinus().add(lip.mul(0.5))).add(warmth(positionWorld, normal).mul(vec3(0.4, 0.4, 0.46)).mul(lip.mul(0.35).add(1))).mul(soot.mul(0.72).oneMinus());
  // Little light gets under the snowman.
  const under = smoothstep(0.75, 1.75, at.sub(SNOWMAN).length()).mul(0.45).add(0.55);
  const shaded = shade.mul(0.75).add(0.25);
  material.outputNode = vec4(output.rgb.mul(shade).add(lit.mul(shaded).mul(speck.mul(1.1).add(1))).mul(atFeet(at).mul(0.7).add(0.3)).mul(under).mul(varying(attribute<'float'>('aFoot', 'float'))), 1);
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
