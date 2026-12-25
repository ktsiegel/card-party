import { type BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Mesh, MeshStandardNodeMaterial, BoxGeometry, Shape, Vector2 } from 'three/webgpu';
import { attribute, float, mix, normalWorldGeometry, positionWorld, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Arrangement, TABLE_TOP, type Wreck } from '../setting';
import { noise } from '../shared';
import { beat, kick } from './beat';
import { ink } from './lights';
import { makeWreck } from './wreck';

/** The top is built this far from its middle to its sides, then stretched to fit. */
const RADIUS = 3;
const THICKNESS = 0.24;
/** Half its width and depth. */
export const size = uniform(new Vector2(6, 2.5));
/** How wide it is at a depth, from -1 at the back to 1, as shares. The cut corners leave room for the players there. */
const reach = (depth: number): number => Math.min(1 + 0.5 * (depth + 0.05), 1, 1 - 0.6 * Math.max(0, depth - 0.55));
const PANELS = 2;
/** How wide the sheets of metal on them are. */
const SHEET = 2.9;

/** Panels of sheet metal, side by side. `aPlank` is the same as for the night lake's table. */
function topShape(): BufferGeometry {
  const deep = (RADIUS * 2) / PANELS;
  return mergeGeometries(
    Array.from({ length: PANELS }, (_, i) => {
      const [from, to] = [-RADIUS + i * deep + 0.006, -RADIUS + (i + 1) * deep - 0.006];
      const edge = (side: number): Vector2[] =>
        Array.from({ length: 9 }, (_, step) => {
          const z = side > 0 ? from + ((to - from) * step) / 8 : to - ((to - from) * step) / 8;
          return new Vector2(side * reach(z / RADIUS) * RADIUS, z);
        });
      const bevel = 0.02;
      const panel = new ExtrudeGeometry(new Shape([...edge(1), ...edge(-1)]), { depth: THICKNESS - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2 });
      panel.rotateX(Math.PI / 2).translate(0, -bevel, 0);
      const smooth = toCreasedNormals(panel, 0.6);
      const look = [(from + to) / 2, i + deep / 2, i * 0.37, (i * 0.618) % 1];
      return smooth.setAttribute('aPlank', new Float32BufferAttribute(Array.from({ length: smooth.getAttribute('position').count }, () => look).flat(), 4));
    }),
  );
}

export interface Table {
  darkWood: MeshStandardNodeMaterial;
  parts: Mesh[];
  wreck: Wreck;
  arrange(table: Arrangement['table']): void;
}

/** A bar of brushed metal on flight cases, with a strip of light round it. */
export function makeTable(): Table {
  const plank = attribute('aPlank', 'vec4');
  const at = positionWorld.xz;
  // Matte metal, brushed from side to side. Each sheet was brushed on its own.
  const sheet = at.x.div(SHEET).add(0.5);
  const lot = sheet.floor().mul(0.381).add(plank.w).fract();
  const own = at.add(vec2(lot.mul(17), lot.mul(5)));
  const cloudy = noise(own.mul(vec2(0.05, 0.05))).r;
  const brushed = noise(own.mul(vec2(0.09, 7.3))).a.mul(0.5).add(noise(own.mul(vec2(0.17, 19.1))).a.mul(0.5));
  const steel = vec3(0.27, 0.305, 0.4).mul(smoothstep(0.3, 0.7, brushed).mul(0.16).add(0.92)).mul(cloudy.mul(0.24).add(0.88)).mul(lot.mul(0.16).add(0.92));
  // Black along the outer edge.
  const depth = at.y.div(size.y);
  const wide = depth.add(0.05).mul(0.5).add(1).min(1).min(depth.sub(0.55).max(0).mul(0.6).oneMinus()).mul(size.x);
  const inside = wide.sub(at.x.abs()).mul(0.94).min(size.y.sub(at.y.abs()));
  const metal = smoothstep(0.075, 0.065, inside).max(smoothstep(0.9, 0.6, normalWorldGeometry.y));
  const shadowed = smoothstep(0.065, 0.16, inside).mul(0.35).add(0.65);
  // Where one panel or sheet meets the next is a thin dark gap.
  const fromMiddle = at.y.sub(plank.x.mul(size.y).div(RADIUS)).abs();
  const toPanelEdge = size.y.div(PANELS).sub(fromMiddle);
  const aside = sheet.fract().sub(0.5).abs().mul(SHEET);
  const seam = smoothstep(0.012, 0.03, toPanelEdge).min(smoothstep(0.008, 0.018, float(SHEET / 2).sub(aside))).mul(0.6).add(0.4);
  // Flat screws hold each sheet down in its corners and halfway along.
  const screwAt = vec2(aside.min(aside.sub(SHEET / 2 - 0.12).abs()), toPanelEdge.sub(0.12));
  const screw = screwAt.length();
  const slot = smoothstep(0.011, 0.006, screwAt.x.add(screwAt.y.mul(0.6)).abs()).mul(smoothstep(0.032, 0.026, screw));
  const screwed = smoothstep(0.034, 0.04, screw).add(smoothstep(0.034, 0.028, screw).mul(1.12)).min(1.12).sub(slot.mul(0.7));
  const held = mix(float(1), screwed, smoothstep(0.2, 0.25, inside));
  // Somebody left a smiley on it.
  const face = at.div(size).sub(vec2(0.7, 0.74)).mul(size).div(0.27);
  const turned = vec2(face.x.mul(0.94).add(face.y.mul(0.34)), face.y.mul(0.94).sub(face.x.mul(0.34)));
  const on = smoothstep(1, 0.96, turned.length());
  const eyes = smoothstep(1, 0.8, vec2(turned.x.abs().sub(0.27).div(0.1), turned.y.add(0.25).div(0.2)).length());
  const mouth = smoothstep(0.075, 0.045, turned.length().sub(0.62).abs()).mul(smoothstep(0.02, 0.1, turned.y));
  const sticker = mix(vec3(0.95, 0.68, 0.02), vec3(0.02), eyes.max(mouth).max(smoothstep(0.88, 0.92, turned.length())));
  const plain = mix(steel.mul(held), sticker, on).mul(shadowed);
  const color = mix(plain, mix(vec3(0.03, 0.028, 0.036), vec3(0.4, 0.4, 0.44).mul(cloudy.mul(0.4).add(0.7)), smoothstep(0.6, 0.9, normalWorldGeometry.y)), metal).mul(seam);
  const material = new MeshStandardNodeMaterial();
  material.colorNode = color;
  material.roughnessNode = mix(mix(vec3(0.5), vec3(0.62), brushed), vec3(0.36), metal).x;
  // A thin strip of light runs round its side.
  const up = positionWorld.y.sub(TABLE_TOP - THICKNESS * 0.55).abs();
  const strip = smoothstep(0.028, 0.02, up).mul(1.25).add(up.mul(-13).exp().mul(0.24)).mul(kick.mul(0.35).add(0.75)).mul(smoothstep(0.5, 0.2, normalWorldGeometry.y.abs()));
  // The lights of the stage lie on the metal as a dull sheen, drawn out towards us by the brushing.
  const lamps = noise(vec2(at.x.mul(0.035).add(beat.div(128)), 0.3)).r;
  const sheen = mix(ink(1), ink(0), smoothstep(0.35, 0.65, lamps)).mul(smoothstep(size.y.mul(0.7), size.y.negate(), at.y).pow(1.6)).mul(brushed.mul(0.5).add(0.6)).mul(kick.mul(0.25).add(0.8)).mul(on.oneMinus()).mul(held).mul(0.34);
  material.emissiveNode = mix(color.mul(0.05).add(sheen), ink(0).mul(0.03), metal).add(mix(ink(0), vec3(1), 0.12).mul(strip));
  const top = new Mesh(topShape(), material);
  top.position.y = TABLE_TOP;

  const casing = new MeshStandardNodeMaterial({ roughness: 0.6 });
  casing.colorNode = vec3(0.05, 0.05, 0.06);
  const cases = new Mesh(mergeGeometries([-1, 0, 1].map((x) => new BoxGeometry(0.38, TABLE_TOP - THICKNESS, 1.2).translate(x * 0.42, (TABLE_TOP - THICKNESS) / 2, 0))), casing);

  const parts = [top, cases];
  for (const part of parts) part.castShadow = part.receiveShadow = true;
  const rail = new MeshStandardNodeMaterial({ roughness: 0.45 });
  rail.colorNode = vec3(0.035, 0.034, 0.042);
  return {
    darkWood: rail,
    parts,
    wreck: makeWreck(top, () => ({ half: size.value, top: TABLE_TOP, reach, sheet: SHEET })),
    arrange({ x, z }) {
      size.value.set(x, z);
      top.scale.set(x / RADIUS, 1, z / RADIUS);
      cases.scale.set(x, 1, z);
    },
  };
}
