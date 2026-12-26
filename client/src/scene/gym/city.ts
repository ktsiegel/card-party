import { BoxGeometry, type BufferGeometry, CylinderGeometry, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry } from 'three/webgpu';
import { attribute, cameraPosition, float, fwidth, hash, max, mix, normalWorldGeometry, positionWorld, smoothstep, step, varying, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Float, noise, seededRandom, time, UNREFLECTED, type Vec3 } from '../shared';
import { evening } from './light';

/** How far down the streets are. */
export const STREETS = -62;
/** From one street to the next, and how much of that is street. */
const BLOCK = 26;
const STREET = 7;
/** The size of a window, with the wall round it. */
const PANE = { wide: 1.5, high: 2.1 };
const NEAR = -58;
const FAR = -420;

/** Air between us and the city, with the last light in it. */
function hazy(color: Vec3): Vec3 {
  const way = positionWorld.sub(cameraPosition);
  const far = way.length().sub(50).max(0).mul(-0.0085).exp().oneMinus().mul(0.93);
  // Blue where one looks down on it, and pink further off.
  const down = way.normalize().y;
  const dusk = mix(vec3(0.05, 0.075, 0.25), vec3(0.62, 0.23, 0.2), smoothstep(90, 330, way.length()).mul(smoothstep(-0.7, -0.15, down)));
  return mix(color.clamp(0, 1.6), mix(dusk, evening(down.max(-0.02)).mul(0.6), smoothstep(-0.12, 0.01, down)), far);
}

function makeBuildings(): Mesh {
  const [skyline, below] = [seededRandom(23), seededRandom(7)];
  const parts: BufferGeometry[] = [];
  for (let row = -1; row * BLOCK > FAR; row--) {
    const z = row * BLOCK;
    // Low ones right below the window, which only show if one looks down.
    const close = z > NEAR;
    const reach = Math.ceil(((close ? 130 : 60) - z * 1.25) / BLOCK);
    const random = close ? below : skyline;
    for (let column = -reach; column <= reach; column++) {
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const plot = (BLOCK - STREET) / 2;
        const [x, back] = [column * BLOCK + (dx * plot) / 2, z + (dz * plot) / 2];
        // Taller towards one part of the city, and nothing near that would hide the rest.
        const downtown = Math.exp(-(((x - 55) / 95) ** 2) - ((z + 230) / 95) ** 2) + 0.75 * Math.exp(-(((x + 120) / 60) ** 2) - ((z + 260) / 70) ** 2);
        const tall = close ? 7 + random() * 9 : Math.min(10 + random() * 22 + downtown * (18 + random() ** 1.6 * 88), 34 - (z - NEAR) * 0.24);
        const [wide, deep] = [plot * (0.72 + random() * 0.24), plot * (0.72 + random() * 0.24)];
        const own = random();
        const keep = (part: BufferGeometry) => parts.push(part.setAttribute('aOwn', new Float32BufferAttribute(new Array(part.getAttribute('position').count).fill(own), 1)));
        const add = (w: number, h: number, d: number, y: number) => {
          const box = new BoxGeometry(w, h, d);
          // Whole windows from corner to corner and down from the roof. On the roof, from 0 to 1.
          const [spot, uv] = [box.getAttribute('position'), box.getAttribute('uv')];
          for (let i = 0; i < 24; i++) {
            const across = i < 8 ? d : w;
            // No windows in what is small and stands on a roof.
            if (h < PANE.high) uv.setXY(i, 0, 0);
            else if (i < 8 || i >= 16) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(across / PANE.wide)), (spot.getY(i) - h / 2) / PANE.high);
          }
          keep(box.translate(x, STREETS + y + h / 2, back));
        };
        add(wide, tall, deep, 0);
        if (tall > 34) add(wide * 0.66, tall * (0.12 + random() * 0.2), deep * 0.66, tall);
        else if (random() < 0.6) add(wide * 0.25, 1.6, deep * 0.3, tall);
        // A water tank on some of the roofs that one looks down on.
        if (tall <= 34 && z > -170 && Math.abs(x) < 130 && own > 0.62) {
          const tank = new CylinderGeometry(1, 1.05, 2.3, 8);
          tank.getAttribute('uv').array.fill(0);
          keep(tank.translate(x + wide * (own - 0.5) * 0.5, STREETS + tall + 1.15, back - deep * 0.25));
        }
      }
    }
  }
  const material = new MeshBasicNodeMaterial();
  const own = varying(attribute<'float'>('aOwn', 'float'));
  const normal = normalWorldGeometry;
  const side = step(0.5, normal.x.abs());
  const place = varying(attribute<'vec2'>('uv', 'vec2'));
  const pane = place.toVar();
  const cell = pane.floor();
  const into = pane.fract().sub(0.5).abs();
  // Small ones melt into an even glow.
  const blur = max(fwidth(pane.x), fwidth(pane.y));
  const sharp = smoothstep(0.75, 0.25, blur);
  const luck = hash(cell.x.add(cell.y.mul(57)).add(own.mul(9000)).add(side.mul(311)).abs());
  const glass = smoothstep(0.36, 0.3, into.x).mul(smoothstep(0.37, 0.31, into.y));
  // Some floors are at work and others have gone home.
  const floor = hash(cell.y.add(own.mul(700)).abs());
  const busy = own.mul(7.3).fract().mul(0.27).add(0.05).mul(mix(float(0.2), float(1.7), step(0.55, floor)));
  const lights = mix(own.mul(7.3).fract().mul(0.065).add(0.012), glass.mul(step(luck, busy)).mul(luck.mul(37).fract().mul(0.6).add(0.3)), sharp).mul(smoothstep(330, 90, positionWorld.sub(cameraPosition).length()).mul(0.6).add(0.4));
  const warm = mix(vec3(1.5, 0.8, 0.32), vec3(0.85, 0.95, 1.15), step(0.78, own.mul(13.7).fract()));
  const wall = mix(vec3(0.03, 0.036, 0.085), vec3(0.062, 0.05, 0.095), own).mul(normal.x.mul(0.35).add(0.9));
  const upright = step(normal.y.abs(), 0.5);
  const roof = vec3(0.04, 0.042, 0.075).mul(noise(positionWorld.xz.mul(0.03)).r.add(0.6))
    // A low wall round it.
    .mul(smoothstep(0.44, 0.45, place.sub(0.5).abs().x.max(place.sub(0.5).abs().y)).mul(1.1).add(1));
  // The streets light the lowest floors. On the thin edge of a wall a pixel can be worked out for a point far below them, and without a limit would glare.
  const low = positionWorld.y.sub(STREETS).max(0).mul(-0.13).exp();
  material.colorNode = hazy(mix(roof, wall.add(warm.mul(lights)).add(vec3(0.7, 0.3, 0.09).mul(low).mul(0.55)), upright));
  return new Mesh(mergeGeometries(parts), material);
}

/** Streets full of lamps and cars, seen from above. */
function makeStreets(): Mesh {
  const material = new MeshBasicNodeMaterial();
  // The buildings stand in groups of four round the multiples of `BLOCK`, and the streets run between them.
  const at = positionWorld.xz.add(BLOCK / 2);
  const middle = at.div(BLOCK).fract().sub(0.5).abs().sub(0.5).abs().mul(BLOCK);
  const road = (off: Float): Float => smoothstep(STREET / 2, STREET / 2 - 1, off);
  const glow = road(middle.x).max(road(middle.y));
  // White lights come towards us on one side, and red ones go away on the other.
  const cars = (off: Float, along: Float, line: Float, way: number): Vec3 => {
    const lane = along.div(5).add(time.mul(way * 0.9)).add(hash(line.abs()).mul(40));
    const car = step(hash(lane.floor().abs().add(line.mul(91).abs())), 0.24).mul(smoothstep(0.34, 0.1, lane.fract().sub(0.5).abs()));
    return (way > 0 ? vec3(1.6, 1.35, 0.95) : vec3(1.5, 0.12, 0.06)).mul(car).mul(smoothstep(0.6, 0.3, off.sub(way * 1.3).abs()));
  };
  const signed = at.div(BLOCK).add(0.5).fract().sub(0.5).mul(BLOCK);
  const line = at.div(BLOCK).add(0.5).floor();
  const traffic = [1, -1].map((way) => cars(signed.x, at.y, line.x, way).add(cars(signed.y, at.x, line.y.add(500), way))).reduce((sum, each) => sum.add(each));
  const lamps = noise(at.mul(0.021)).r.mul(0.6).add(0.5);
  material.colorNode = hazy(vec3(0.05, 0.045, 0.07).add(vec3(1, 0.42, 0.12).mul(glow).mul(lamps).mul(0.55)).add(traffic));
  return new Mesh(new PlaneGeometry(1300, 460).rotateX(-Math.PI / 2).translate(0, STREETS, -260), material);
}

function makeSky(): Mesh {
  const material = new MeshBasicNodeMaterial();
  const way = positionWorld.sub(cameraPosition).normalize();
  const cloud = noise(vec2(way.x.mul(0.35).add(time.mul(0.0006)), way.y.mul(2.1))).r;
  const banks = smoothstep(0.5, 0.75, cloud).mul(smoothstep(0, 0.06, way.y)).mul(smoothstep(0.42, 0.1, way.y));
  const star = noise(vec2(way.x, way.y).mul(9)).r;
  material.colorNode = evening(way.y).mul(float(0.8)).mul(banks.mul(0.35).oneMinus()).add(vec3(0.6, 0.18, 0.12).mul(banks).mul(0.4)).add(smoothstep(0.8, 0.84, star).mul(smoothstep(0.25, 0.5, way.y)).mul(0.7));
  // All round, and nearer than the camera's limit, which would cut a flat one off at the sides.
  const sky = new Mesh(new SphereGeometry(650, 32, 20).scale(-1, 1, 1), material);
  sky.frustumCulled = false;
  return sky;
}

/** The city at nightfall, from high up. */
export function makeCity(): Mesh[] {
  const parts = [makeSky(), makeStreets(), makeBuildings()];
  for (const part of parts) part.layers.set(UNREFLECTED);
  return parts;
}
