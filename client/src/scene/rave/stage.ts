import { BoxGeometry, type BufferGeometry, CylinderGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { exp, mix, positionWorld, smoothstep, step, uv, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Float, noise, UNREFLECTED, type Vec2, type Vec3 } from '../shared';
import { beat, kick, partyAge, power } from './beat';
import { lit } from './hall';
import { ink, onScreen } from './lights';

export const STAGE = { front: -12.2, back: -18, half: 10, height: 1.95 };
export const BOOTH = { z: -13, height: 0.85, half: 1.9 };
const SCREEN = { width: 17, height: 6.2, y: 5.4, z: -17.4 };

/** What the screen shows, for a place on it in units: rings, bars and rays, four bars of music each. */
function show(at: Vec2): Vec3 {
  const round = at.length();
  const angle = at.y.atan(at.x);
  const rings = smoothstep(0.35, 0.9, round.mul(1.5).sub(beat.mul(1.5)).mul(Math.PI).sin()).mul(exp(round.mul(-0.16)));
  const column = at.x.div(0.62).floor();
  const level = noise(vec2(column.mul(0.071), beat.mul(0.031))).r.sub(0.22).mul(1.9).add(kick.mul(0.22)).mul(6.2);
  const bars = step(at.y.add(3.1), level).mul(step(0.14, at.x.div(0.62).fract()));
  const rays = smoothstep(0.1, 0.5, angle.mul(8).add(beat.mul(Math.PI / 4)).sin()).mul(smoothstep(0.4, 1.4, round));
  const scene = beat.div(16).floor().mod(4);
  const is = (i: number): Float => step(scene.sub(i).abs(), 0.5);
  // Mixed, two of the colors could turn grey, so each ring has one.
  const every = round.mul(0.75).sub(beat.mul(0.75)).add(0.25).floor().mod(2);
  return mix(ink(0), ink(1), every.abs()).mul(rings).mul(is(0).add(is(3)))
    .add(mix(ink(2), ink(0), step(0.55, at.y.add(3.1).div(6.2))).mul(bars).mul(is(1)))
    .add(mix(ink(1), ink(2), rays).mul(rays.mul(0.85).add(0.1)).mul(is(2)));
}

/** For a completed stack: a burst of rays in its colors, which reaches further as the lights grow. */
function burst(at: Vec2): Vec3 {
  const round = at.length();
  const angle = at.y.atan(at.x);
  const spokes = smoothstep(0.15, 0.85, angle.mul(14).cos()).mul(0.85).add(smoothstep(0.5, 0.95, angle.mul(14).add(Math.PI).cos()).mul(0.4));
  const out = round.mul(0.3).sub(beat.mul(0.5)).fract().oneMinus().pow(1.6);
  const reach = partyAge.mul(1.25);
  const third = angle.div(Math.PI * 2).add(0.5).mul(3).add(round.mul(0.1)).fract().mul(3);
  const color = mix(mix(ink(0), ink(1), smoothstep(0.8, 1.2, third)), ink(2), smoothstep(1.8, 2.2, third));
  return color.mul(spokes.mul(out.mul(0.9).add(0.15)).mul(smoothstep(reach, reach.sub(1.2), round)).add(exp(round.mul(-1.1)).mul(power).mul(0.6))).mul(1.25);
}

function makeScreen(): Mesh {
  const { width, height, y, z } = SCREEN;
  const material = new MeshBasicNodeMaterial();
  const at = uv().sub(0.5).mul(vec2(width, height));
  // Made of small lamps, in panels.
  const PITCH = 0.1;
  const dot = at.div(PITCH).fract().sub(0.5).length();
  const pixel = at.div(PITCH).floor().add(0.5).mul(PITCH);
  const panel = at.div(vec2(width / 10, height / 4)).fract().sub(0.5).abs();
  const seam = smoothstep(0.5, 0.49, panel.x.max(panel.y));
  material.colorNode = mix(show(pixel).mul(0.72), burst(pixel), onScreen).mul(kick.mul(0.5).add(0.75)).mul(smoothstep(0.5, 0.3, dot).mul(0.85).add(0.15)).mul(seam).add(vec3(0.004, 0.004, 0.008));
  const screen = new Mesh(new PlaneGeometry(width, height).translate(0, y, z), material);
  screen.layers.set(UNREFLECTED);
  return screen;
}

/** The platform, the booth with its decks, and walls of speakers. */
function makeStructure(): Mesh[] {
  const { front, back, half, height } = STAGE;
  const black: BufferGeometry[] = [];
  const box = (size: [number, number, number], at: [number, number, number], into = black) => into.push(new BoxGeometry(...size).translate(...at));
  box([half * 2, height, front - back], [0, height / 2, (front + back) / 2]);
  box([SCREEN.width + 0.5, SCREEN.height + 0.5, 0.3], [0, SCREEN.y, SCREEN.z - 0.2]);
  // The booth.
  const top = height + BOOTH.height;
  box([BOOTH.half * 2, BOOTH.height, 0.9], [0, height + BOOTH.height / 2, BOOTH.z]);
  for (const x of [-1.15, 1.15]) {
    box([0.95, 0.12, 0.75], [x, top + 0.06, BOOTH.z]);
    black.push(new CylinderGeometry(0.32, 0.32, 0.05, 24).translate(x, top + 0.145, BOOTH.z));
  }
  box([0.75, 0.16, 0.75], [0, top + 0.08, BOOTH.z]);
  const dark = new MeshBasicNodeMaterial();
  dark.colorNode = lit(vec3(0.07, 0.07, 0.085));

  const cabinets: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 2; column++) {
        cabinets.push(new BoxGeometry(1.9, 1.5, 1.4).translate(side * (11.4 + column * 1.95), 0.76 + row * 1.53, -12.6 + column * 0.25));
      }
    }
  }
  const speaker = new MeshBasicNodeMaterial();
  // Two cones to a cabinet, which push out with the kick.
  const inside = uv().sub(0.5).mul(vec2(1.9, 1.5));
  const cone = vec2(inside.x.abs().sub(0.46), inside.y).length();
  const rim = smoothstep(0.43, 0.41, cone).mul(smoothstep(0.35, 0.37, cone));
  const cup = smoothstep(0.36, 0.34, cone).mul(cone.mul(2.4).add(0.12).sub(kick.mul(0.12)));
  const edge = smoothstep(0.03, 0.05, vec2(0.95, 0.75).sub(inside.abs()).x.min(vec2(0.95, 0.75).sub(inside.abs()).y));
  // A ring of light round each cone.
  const halo = smoothstep(0.022, 0.006, cone.sub(0.435).abs());
  speaker.colorNode = lit(vec3(0.07).add(rim.mul(0.75)).add(cup.mul(0.34)).add(edge.oneMinus().mul(0.35)).mul(vec3(1, 0.98, 1.08))).add(ink(0).mul(halo).mul(kick.mul(0.5).add(0.12)));

  // A strip of light along the edge of the stage, and the front of the booth.
  const strips: BufferGeometry[] = [];
  box([half * 2, 0.07, 0.05], [0, height - 0.05, front + 0.02], strips);
  const strip = new MeshBasicNodeMaterial();
  strip.colorNode = ink(1).mul(kick.mul(1.2).add(1.1));
  const face = new MeshBasicNodeMaterial();
  const on = uv().sub(0.5).mul(vec2(BOOTH.half * 2, BOOTH.height));
  const chevron = on.x.abs().add(on.y.mul(0.8)).mul(2.2).sub(beat.mul(0.5)).fract();
  face.colorNode = mix(ink(0), ink(1), positionWorld.x.div(BOOTH.half * 2).add(0.5)).mul(smoothstep(0.42, 0.5, chevron).mul(smoothstep(0.92, 0.84, chevron)).mul(1.5).add(0.03));
  const front_ = new Mesh(new PlaneGeometry(BOOTH.half * 2 - 0.1, BOOTH.height - 0.1).translate(0, height + BOOTH.height / 2, BOOTH.z + 0.46), face);

  const parts = [new Mesh(mergeGeometries(black), dark), new Mesh(mergeGeometries(cabinets), speaker), new Mesh(mergeGeometries(strips), strip), front_];
  for (const part of parts) part.layers.set(UNREFLECTED);
  return parts;
}

export const makeStage = (): Mesh[] => [makeScreen(), ...makeStructure()];
