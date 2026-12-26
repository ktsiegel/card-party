import { BoxGeometry, type BufferGeometry, Mesh, MeshBasicNodeMaterial, MeshLambertNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { float, fwidth, hash, mix, positionWorld, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atFeet } from '../animal-light';
import { type Float, noise, UNREFLECTED, type Vec2 } from '../shared';
import { FOOTPRINTS } from './gear';
import { finish, type Finish, lit, makeGearMaterial, ROOM, STRIPS, WINDOW } from './light';
import { size } from './table';

/** The track of green turf for pushing sleds, from side to side behind the players. */
const TURF = { from: -9.9, to: -7.3 };
/** The width of a rubber tile. */
const TILE = 2;

/** How much light gets to the floor beside what stands on it: 1 in the open. */
function open(at: Vec2): Float {
  let light: Float = float(1);
  for (const { x, z, wide, deep } of FOOTPRINTS) {
    const off = at.sub(vec2(x, z)).abs().sub(vec2(wide / 2, deep / 2)).max(0).length();
    light = light.mul(smoothstep(-0.15, 0.75, off).mul(0.72).add(0.28));
  }
  return light;
}

function makeFloor(shade: Float): Mesh {
  const at = positionWorld.xz;
  const fine = noise(at.mul(0.9));
  const worn = noise(at.mul(0.041)).r;
  // Black rubber with flecks of two colors, in square tiles.
  const flecks = (apart: number, share: number): Float => {
    const spot = at.div(apart);
    const own = hash(spot.x.floor().add(400).add(spot.y.floor().add(400).mul(971)));
    const off = spot.fract().sub(vec2(own.mul(17).fract().mul(0.5).add(0.25), own.mul(29).fract().mul(0.5).add(0.25)));
    const turned = own.mul(40);
    const long = vec2(off.x.mul(turned.cos()).add(off.y.mul(turned.sin())), off.y.mul(turned.cos()).sub(off.x.mul(turned.sin())).mul(1.7)).length();
    // Too small to see far off, where they melt into the rubber.
    const blur = fwidth(spot.x).max(fwidth(spot.y));
    return mix(smoothstep(0.24, 0.16, long).mul(step(own, share)), float(share * 0.09), smoothstep(0.25, 0.7, blur));
  };
  const cell = at.div(TILE).fract().sub(0.5).abs().mul(TILE);
  // Far off, a joint is thinner than a pixel, and only darkens it a little.
  const line = (off: Float, along: Float): Float => {
    const soft = fwidth(along).mul(0.7);
    return smoothstep(soft.add(0.022), 0.004, float(TILE / 2).sub(off)).mul(float(0.03).div(soft.add(0.03)));
  };
  const joint = line(cell.x, at.x).max(line(cell.y, at.y));
  const rubber = vec3(0.062, 0.062, 0.07).mul(fine.a.mul(0.5).add(0.75))
    .add(vec3(0.085, 0.1, 0.125).mul(flecks(0.055, 0.42)))
    .add(vec3(0.2, 0.085, 0.045).mul(flecks(0.075, 0.2)))
    .mul(joint.mul(0.6).oneMinus());
  // Turf, with pale lines across it at every other step, and a stripe along both sides.
  const inside = smoothstep(TURF.from, TURF.from + 0.03, at.y).mul(smoothstep(TURF.to, TURF.to - 0.03, at.y));
  const fromEdge = at.y.sub(TURF.from).min(float(TURF.to).sub(at.y));
  const lines = smoothstep(0.045, 0.03, at.x.div(3).add(0.5).fract().sub(0.5).abs().mul(3)).mul(step(0.42, fromEdge))
    .max(smoothstep(0.05, 0.035, fromEdge.sub(0.3).abs()));
  const blades = noise(at.mul(vec2(2.3, 0.7))).a.mul(0.6).add(noise(at.mul(vec2(7, 2.6))).a.mul(0.6));
  const turf = mix(vec3(0.024, 0.13, 0.09).mul(blades.mul(1.1).add(0.45)).mul(worn.mul(0.7).add(0.65)), vec3(0.34, 0.38, 0.35), lines.mul(0.7));
  const color = mix(rubber, turf, inside).toVar();
  const rough = mix(worn.mul(0.3).add(0.32), float(0.95), inside);
  const shaded = open(at).mul(atFeet(at)).mul(shade);
  const material = new MeshLambertNodeMaterial();
  material.colorNode = color.mul(shaded).mul(0.5);
  material.emissiveNode = lit(color, rough, float(0)).mul(shaded).mul(smoothstep(17, 6, at.mul(vec2(0.8, 1)).length()).mul(0.55).add(0.45));
  const floor = new Mesh(new PlaneGeometry(ROOM.side * 2, ROOM.front - ROOM.back).rotateX(-Math.PI / 2).translate(0, 0, (ROOM.front + ROOM.back) / 2), material);
  floor.receiveShadow = true;
  floor.layers.set(UNREFLECTED);
  return floor;
}

/** The slats on the walls: how far from one to the next, their size, and the height at which they start. */
const SLAT = { apart: 0.34, wide: 0.23, deep: 0.09, from: 0.6 };

/** Wooden slats up to the ceiling on both sides, on a dark wall. */
function makeWalls(): Mesh {
  const { side, back, front, height } = ROOM;
  const material = new MeshBasicNodeMaterial();
  const along = positionWorld.z;
  const slat = along.div(SLAT.apart);
  const own = noise(vec2(slat.floor().mul(0.173), 0.4)).r;
  const grain = noise(vec2(along.mul(1.3), positionWorld.y.mul(0.06).add(slat.floor().mul(0.31)))).r;
  const wood = vec3(0.4, 0.2, 0.095).mul(own.mul(0.8).add(0.55)).mul(grain.mul(0.7).add(0.6));
  // Dark felt between the slats, and on their flanks less light the deeper it goes.
  const out = smoothstep(side - 0.005, side - SLAT.deep, positionWorld.x.abs());
  const slats = mix(vec3(0.014), wood.mul(out.mul(0.75).add(0.25)), smoothstep(0, 0.1, out));
  // A band of black along the foot, where things get knocked.
  const wall = mix(vec3(0.052, 0.05, 0.058), slats, smoothstep(SLAT.from - 0.01, SLAT.from, positionWorld.y));
  const pool = smoothstep(11, 2, positionWorld.y).mul(0.4).add(0.6);
  material.colorNode = lit(wall, float(0.7), float(0)).mul(pool);
  // Each slat has a front and two flanks.
  const slatted = [-1, 1].flatMap((sign) => Array.from({ length: Math.floor((front - back) / SLAT.apart) }, (_, i) => {
    const z = (Math.floor(back / SLAT.apart) + i + 1.5) * SLAT.apart;
    const [tall, middle] = [height - SLAT.from, (height + SLAT.from) / 2];
    return [
      new PlaneGeometry(SLAT.wide, tall).rotateY((-sign * Math.PI) / 2).translate(sign * (side - SLAT.deep), middle, z),
      ...[-1, 1].map((flank) => new PlaneGeometry(SLAT.deep, tall).rotateY(flank > 0 ? 0 : Math.PI).translate(sign * (side - SLAT.deep / 2), middle, z + (flank * SLAT.wide) / 2)),
    ];
  }).flat());
  const walls = new Mesh(
    mergeGeometries([
      ...slatted,
      // Behind the camera, for what may look back there.
      new PlaneGeometry(side * 2, height).rotateY(Math.PI).translate(0, height / 2, front),
      new PlaneGeometry(front - back, height).rotateY(Math.PI / 2).translate(-side, height / 2, (front + back) / 2),
      new PlaneGeometry(front - back, height).rotateY(-Math.PI / 2).translate(side, height / 2, (front + back) / 2),
    ]),
    material,
  );
  walls.layers.set(UNREFLECTED);
  return walls;
}

/** The ceiling with its beams, pipes and lamps, and the frame of the window. */
function makeFrame(): Mesh {
  const { side, back, front, height } = ROOM;
  const parts: BufferGeometry[] = [];
  const box = (look: Finish, [w, h, d]: [number, number, number], [x, y, z]: [number, number, number]) => parts.push(finish(new BoxGeometry(w, h, d).translate(x, y, z), look));
  const concrete: Finish = { color: '#3d424c', rough: 0.95 };
  const steel: Finish = { color: '#17181c', rough: 0.4 };
  box(concrete, [side * 2, 0.2, front - back], [0, height + 0.1, (front + back) / 2]);
  for (let z = back + 2.5; z < front; z += 4) box({ color: '#23272f', rough: 0.9 }, [side * 2, 0.5, 0.34], [0, height - 0.2, z]);
  // Lamps, bright on their underside and dark on top.
  for (let x = -STRIPS.apart * 1.5; x <= STRIPS.out; x += STRIPS.apart) {
    const [long, middle] = [STRIPS.to - STRIPS.from, (STRIPS.to + STRIPS.from) / 2];
    box(steel, [0.34, 0.14, long], [x, STRIPS.y + 0.09, middle]);
    box({ color: '#ffe2bd', glow: 0.7 }, [STRIPS.half * 2, 0.04, long], [x, STRIPS.y, middle]);
  }
  // A rail along the foot of the slats.
  for (const sign of [-1, 1]) box({ color: '#3a2a20', rough: 0.7 }, [0.14, 0.07, front - back], [sign * (side - 0.07), SLAT.from - 0.02, (front + back) / 2]);
  // The sill and what is above the window.
  box({ color: '#241f1e', rough: 0.8 }, [side * 2, WINDOW.low, 0.4], [0, WINDOW.low / 2, back - 0.1]);
  box({ color: '#2b2726', rough: 0.8 }, [side * 2, height - WINDOW.high, 0.4], [0, (height + WINDOW.high) / 2, back - 0.1]);
  for (let x = -side; x <= side + 0.1; x += side / 5) box(steel, [0.16, WINDOW.high, 0.24], [x, WINDOW.high / 2, back]);
  for (const y of [WINDOW.low, 5.9, WINDOW.high]) box(steel, [side * 2, 0.13, 0.2], [0, y, back]);
  const frame = new Mesh(mergeGeometries(parts), makeGearMaterial());
  frame.layers.set(UNREFLECTED);
  return frame;
}

export function makeRoom(): Mesh[] {
  // Little light gets under the table.
  const under = smoothstep(0.35, 1.3, positionWorld.xz.div(size).length()).mul(0.8).add(0.2);
  return [makeFloor(under), makeWalls(), makeFrame()];
}
