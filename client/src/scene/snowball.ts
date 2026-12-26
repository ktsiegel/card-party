import { IcosahedronGeometry, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, Quaternion, Sprite, SpriteNodeMaterial, Vector3 } from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { float, normalView, normalWorldGeometry, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import { makeQuiet } from '../shaders';
import type { Seats } from './animals/seats';
import type { GameScene } from './scene';
import { seededRandom, UNREFLECTED } from './shared';

/** Who throws the ones that no player does. The players have the places before that. */
const NO_PLAYER = 5;
/** As many can be in the air, or on heads: one for each of them. */
const MOST = NO_PLAYER + 1;
/** How big one is, for an animal of size 1. */
const RADIUS = 0.17;
/** How high one rises for each unit of the way, above the straight line. Enough to clear the cards, and to come down over a ducked head. */
const ARC = 0.11;
/** How fast it falls more and more, for each second. The animals are some 2.3 units tall. How long it flies follows from these two. */
const GRAVITY = 12;
/** Seconds until whoever is between a target and someone who isn't a player gets out of the way, which is just before the throw. */
const MAKES_WAY = 2.43;
/** How wide and high an animal is without its ears, as shares of its height with them. */
const [WIDE, TALL] = [0.28, 0.88];
/** Someone in between also makes way for one that comes this close, as from above that looks like a hit. */
const NEAR = 0.45;
/** Seconds before it gets there that it is still aimed at a face that moves out of its way, but not far enough. */
const HOMES = 0.25;
/** One that missed is lost after so many more seconds, if it still hasn't met anything. */
const LOST = 3;
/** Seconds that its remains lie in the snow, and that they take to sink in. */
const [LIES, SINKS] = [2.6, 0.8];
/** One from this far round, in radians, still lands on the face, and from here on it lands on that side of the head, or the back of it. */
const [FACING, BESIDE] = [0.7, 1.5];
/** Crumbs that one bursts into, and seconds that they fly. */
const [CRUMBS, FLY] = [52, 0.95];
/** Seconds from the hit until the animal shakes its head, and until the last snow is off its face. */
const [SHAKES, CLEAN] = [0.75, 1.4];
/** The head flings the snow off in as many bursts, one for each turn to a side. */
const BURSTS = 6;
/** Seconds until everything has fallen. */
const OVER = CLEAN + FLY;
/** So small that none of it shows, but it is still drawn. */
const TINY = 1e-4;
const [OUT, UP] = [new Vector3(0, 0, 1), new Vector3(0, 1, 0)];
/** Frames without a new shader before these have their own made, after the rain's. */
const IDLE = 16;

/** A ball of packed snow, not quite round. */
function lump(seed: number, detail = 3): IcosahedronGeometry {
  const ball = new IcosahedronGeometry(1, detail);
  const position = ball.getAttribute('position');
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const { x, y, z } = point;
    const bumps = Math.sin(x * 4 + seed) * Math.sin(y * 5 + seed * 2) + Math.sin(z * 6 - seed) * Math.sin(x * 7 + y * 3) * 0.6;
    position.setXYZ(i, ...point.multiplyScalar(1 + bumps * 0.055).toArray());
  }
  for (const name of ['normal', 'uv']) ball.deleteAttribute(name);
  const smooth = mergeVertices(ball, 1e-3) as IcosahedronGeometry;
  smooth.computeVertexNormals();
  return smooth;
}

/** What sticks to a head: a big flat dab with smaller ones flung out around it. It looks along +z. */
function makeSplat(): Mesh['geometry'] {
  const random = seededRandom(31);
  const dabs = Array.from({ length: 11 }, (_, i) => {
    const round = (i / 11) * Math.PI * 2 + random() * 0.4;
    const [out, size] = i % 2 ? [0.42 + random() * 0.1, 0.05 + random() * 0.03] : [0.24 + random() * 0.06, 0.11 + random() * 0.05];
    return lump(i + 1, 2).scale(size * 1.15, size, size * 0.6).translate(Math.cos(round) * out, Math.sin(round) * out * 0.8, -0.05 - out * out * 0.55);
  });
  return mergeGeometries([lump(0).scale(0.31, 0.26, 0.13), lump(9, 2).scale(0.15, 0.13, 0.12).translate(0.05, 0.03, 0.06), ...dabs])!;
}

interface Throw {
  to: number;
  /** Where it left the hand. Undefined until then. */
  from: Vector3 | undefined;
  /** Where it lands on the head: this many radians to the left of the face. */
  turn: number;
  /** Seconds that it was made in, since it left the hand, and since it hit. */
  made: number;
  flown: number;
  hit: number | undefined;
  /** Where it goes: the face, or where that was before it ducked. */
  aim: Vector3 | undefined;
  /** It went over the head. */
  missed: boolean;
  /** What it met instead of a head, and which way that looks. */
  met: { at: Vector3; turn: Quaternion } | undefined;
  /** Seconds that the flight takes. */
  takes: number;
  at: Vector3;
  size: number;
  /** Where that was at the hit, and at each burst, as what flies off it doesn't turn with it any more. */
  left: { at: Vector3; turn: Quaternion }[];
}

export interface Snowballs {
  /** An animal scoops up some snow and throws it at another one, both clockwise from you. Whatever it was throwing before is gone. */
  throwAt(seat: number, to: number): void;
  /** Someone who isn't a player throws one at an animal, if the setting has them. */
  throwFromAside(to: number): void;
  /** Whether one is on its way to an animal, from the moment that its snow is scooped up. */
  comesAt(seat: number): boolean;
  /** Ends it all at once, as for a new game. */
  stop(): void;
}

/** Call it after `makeSeats`. `heard` runs when one leaves the hand, when it hits or goes over a head, and when it is shaken off. */
export function makeSnowballs({ effects, setting, onFrame }: Pick<GameScene, 'effects' | 'setting' | 'onFrame'>, seats: Pick<Seats, 'play' | 'hit' | 'throwAt' | 'snowball' | 'bearing' | 'onHead' | 'under' | 'solids'>, heard: (sound: 'throw' | 'hit' | 'miss' | 'shake') => void): Snowballs {
  // White, blue in its own shadow, with an edge that catches the evening light.
  const material = new MeshBasicNodeMaterial();
  const up = normalWorldGeometry.y.mul(0.5).add(0.5);
  const edge = float(1).sub(normalView.z.abs()).pow(3);
  material.colorNode = vec3(0.3, 0.38, 0.62).mul(up.oneMinus()).add(vec3(0.86, 0.85, 0.93).mul(up)).add(vec3(0.16, 0.12, 0.14).mul(edge));
  const [ball, splat] = [lump(3, 6), makeSplat()];
  const balls = Array.from({ length: MOST }, () => new Mesh(ball, material));
  const splats = Array.from({ length: MOST }, () => new Mesh(splat, material));
  const crumbs = new InstancedMesh(lump(5, 1), material, MOST * CRUMBS);
  crumbs.frustumCulled = false;
  const puffs = Array.from({ length: MOST }, () => {
    const powder = new SpriteNodeMaterial({ color: '#c3cae4', transparent: true, depthWrite: false });
    const thick = uniform(0);
    powder.opacityNode = smoothstep(0.5, 0, uv().sub(0.5).length()).pow(1.6).mul(thick);
    return Object.assign(new Sprite(powder), { thick });
  });
  const all = [...balls, ...splats, crumbs, ...puffs];
  for (const each of all) each.layers.set(UNREFLECTED);
  effects.add(...all);

  const random = seededRandom(77);
  /** Which way each crumb flies: out of the face with z, and how big it is. The first ones fly at once, and the rest in bursts when the head shakes. */
  const ways = Array.from({ length: CRUMBS }, (_, i) => {
    const round = random() * Math.PI * 2;
    const out = 0.5 + random() * 1.6;
    const burst = i < CRUMBS * 0.45 ? 0 : 1 + (i % BURSTS);
    if (burst) {
      // Out to the side that the head turns to.
      const way = new Vector3((burst % 2 ? 1 : -1) * (1.6 + random() * 2), 0.5 + random() * 1.5, 0.5 + random() * 1.1);
      return { way, size: 0.035 + random() ** 2 * 0.07, burst, spin: random() * 6 };
    }
    return { way: new Vector3(Math.cos(round) * out, Math.sin(round) * out * 0.8 + 1.3, 0.3 + random() * 1.5), size: 0.025 + random() ** 2 * 0.06, burst, spin: random() * 6 };
  });

  /** By who threw it. */
  const throws = new Map<number, Throw>();
  let cold: (() => boolean) | undefined = makeQuiet(IDLE);
  let warm: (() => boolean) | undefined;
  const [matrix, place, turn, size] = [new Matrix4(), new Vector3(), new Quaternion(), new Vector3()];
  /** Of the part of the head that is hit, while it is worked out. */
  const face = new Mesh();

  const flight = (from: Vector3, to: Vector3): number => Math.sqrt((8 * ARC * from.distanceTo(to)) / GRAVITY);
  /** Where it is after so many seconds: evenly along, and down ever faster, as anything that is thrown. */
  function along(from: Vector3, to: Vector3, takes: number, flown: number, onto: Vector3): Vector3 {
    onto.lerpVectors(from, to, flown / takes);
    onto.y += (GRAVITY / 2) * flown * (takes - flown);
    return onto;
  }

  /** Those between the thrower and the face duck too, unless it goes over their heads anyway. */
  function makeWay(from: Vector3, to: number): void {
    const takes = flight(from, face.position);
    seats.solids().forEach(({ x, z, top }, seat) => {
      if (seat === to) return;
      for (let i = 1; i < 30; i++) {
        const { x: ballX, y, z: ballZ } = along(from, face.position, takes, (takes * i) / 30, place);
        if (Math.hypot(ballX - x, ballZ - z) < top * WIDE + RADIUS + NEAR && y - RADIUS < top * TALL + NEAR) return seats.play(seat, 'duck');
      }
    });
  }

  /** Follows the face with what is thrown, unless that ducks, in as many seconds as it has left. */
  function aimAt(each: Throw, left: number, delta: number): void {
    each.aim ??= face.position.clone();
    const under = seats.under(each.to, left);
    // Someone who is up again too soon, or down too late, gets it in the face after all.
    if (under === undefined || (!under && left < HOMES)) each.aim.lerp(face.position, 1 - Math.exp(-delta * 25));
  }

  /** Flies on, and answers false once it has met something. */
  function fly(each: Throw, delta: number): boolean {
    const before = each.flown;
    each.flown += delta;
    const { from, takes, at } = each;
    if (!each.missed) {
      aimAt(each, Math.max(0, takes - each.flown), delta);
      if (each.flown >= takes) {
        if (!seats.under(each.to, takes - each.flown)) {
          each.hit = 0;
          each.at.copy(face.position);
          seats.hit(each.to, each.turn);
          heard('hit');
          return false;
        }
        each.missed = true;
        heard('miss');
      }
    }
    // In small steps, so that it doesn't go through anything.
    const steps = each.missed ? Math.ceil(delta * 120) : 1;
    for (let i = 1; i <= steps; i++) {
      const flown = before + (delta * i) / steps;
      along(from!, each.aim!, takes, flown, at);
      const way = flown > takes ? setting.snowballs?.meets(at) : undefined;
      if (!way && flown < takes + LOST) continue;
      each.met = { at: at.clone(), turn: new Quaternion().setFromUnitVectors(OUT, way ?? UP) };
      each.hit = 0;
      return false;
    }
    return true;
  }

  /** What is left of one that missed: a flat heap, with crumbs and powder around it, which soon can't be told from the other snow. */
  function lie(seat: number, each: Throw, delta: number, still: boolean): boolean {
    const [ballOf, splatOf, puff] = [balls[seat]!, splats[seat]!, puffs[seat]!];
    const { at, turn: facing } = each.met!;
    each.hit! += delta;
    const hit = each.hit!;
    ballOf.visible = false;
    splatOf.visible = puff.visible = true;
    splatOf.position.copy(at);
    splatOf.quaternion.copy(facing);
    const left = MathUtils.smoothstep(hit, -0.02, 0.05) * (1 - MathUtils.smoothstep(hit, LIES, LIES + SINKS));
    const wide = (each.size / RADIUS) * 0.85;
    splatOf.scale.set(wide, wide, wide * 0.7 * left).clampScalar(TINY, wide);
    burst(puff, hit, wide, at, facing);
    scatter(seat, still, hit, wide, () => ({ at, turn: facing }), at.y);
    return hit < LIES + SINKS;
  }

  /** The powder that one gives off. */
  function burst(puff: (typeof puffs)[number], hit: number, wide: number, at: Vector3, facing: Quaternion): void {
    puff.position.copy(at).addScaledVector(place.set(0, 0, 1).applyQuaternion(facing), 0.15);
    puff.scale.setScalar(wide * (0.5 + 1.7 * Math.sqrt(Math.min(1, hit / 0.5))));
    puff.thick.value = 0.7 * (1 - MathUtils.smoothstep(hit, 0, 0.45));
  }

  /** The crumbs that fly off at the hit, and at each `burst` of those that are shaken off, if there is a place for that. */
  function scatter(seat: number, still: boolean, hit: number, wide: number, from: (burst: number) => { at: Vector3; turn: Quaternion } | undefined, floor: number): void {
    if (still) return;
    ways.forEach(({ way, size: big, burst, spin }, i) => {
      const age = hit - (burst && SHAKES + 0.04 + ((burst - 1) * (CLEAN - SHAKES - 0.1)) / BURSTS);
      const start = age <= 0 || age > FLY ? undefined : from(burst);
      if (!start) return;
      place.copy(way).multiplyScalar(wide * age * (1 - 0.3 * age)).applyQuaternion(start.turn).add(start.at);
      place.y = Math.max(floor + 0.03, place.y - 3.6 * age * age);
      size.setScalar(wide * big * (1 - MathUtils.smoothstep(age, FLY * 0.7, FLY)));
      crumbs.setMatrixAt(seat * CRUMBS + i, matrix.compose(place, turn.setFromAxisAngle(size.clone().normalize(), spin + age * 5), size));
    });
  }

  function show(seat: number, each: Throw, delta: number, still: boolean): boolean {
    const [ballOf, splatOf, puff] = [balls[seat]!, splats[seat]!, puffs[seat]!];
    if (!seats.onHead(each.to, face, each.turn)) return false;
    if (each.met) return lie(seat, each, delta, still);
    if (!each.from) {
      const held = seat === NO_PLAYER ? setting.snowballs?.held() : seats.snowball(seat);
      if (!held) return false; // It does something else now.
      each.size = Math.max(held.size, TINY) * RADIUS;
      each.at.copy(held.at);
      const bearing = seats.bearing(each.to, held.at);
      each.turn = bearing * MathUtils.smoothstep(Math.abs(bearing), FACING, BESIDE);
      seats.onHead(each.to, face, each.turn);
      if (held.thrown) {
        each.from = held.at.clone();
        each.takes = flight(each.from, face.position);
        heard('throw');
      }
      if (seat === NO_PLAYER && each.made < MAKES_WAY && each.made + delta >= MAKES_WAY) makeWay(held.at, each.to);
      each.made += delta;
      aimAt(each, each.takes || Infinity, delta);
    } else if (each.hit === undefined) {
      if (fly(each, delta)) ballOf.rotation.set(each.flown * 9, each.flown * 5, 0);
      if (each.met) return !still && lie(seat, each, 0, still);
    } else {
      if (each.hit < SHAKES && each.hit + delta >= SHAKES) heard('shake');
      each.hit += delta;
    }
    const { hit } = each;
    // Someone who prefers reduced motion doesn't see it fly.
    ballOf.visible = hit === undefined && !(still && each.from);
    ballOf.position.copy(each.at);
    ballOf.scale.setScalar(each.size);
    splatOf.visible = puff.visible = hit !== undefined;
    if (hit === undefined) return true;

    // Spreads out as it lands, and is shaken off.
    const stuck = MathUtils.smoothstep(hit, -0.02, 0.07) * (1 - MathUtils.smoothstep(hit, SHAKES + 0.05, CLEAN));
    splatOf.position.copy(face.position);
    splatOf.quaternion.copy(face.quaternion);
    splatOf.scale.copy(face.scale).multiplyScalar(Math.max(TINY, stuck));
    burst(puff, hit, face.scale.y, face.position, face.quaternion);
    if (still) puff.thick.value = 0;
    scatter(seat, still, hit, face.scale.y, (burst) => (each.left[burst] ??= { at: face.position.clone(), turn: face.quaternion.clone() }), 0);
    return hit < OVER;
  }

  const nowhere = new Matrix4().makeScale(0, 0, 0);
  onFrame(({ delta, still }) => {
    if (setting.snowballs) {
      if (cold?.()) [cold, warm] = [undefined, makeQuiet(3)];
      else if (warm?.()) warm = undefined;
    }
    const showing = throws.size > 0 || (!!warm && !cold);
    for (const each of all) each.visible = showing && !throws.size;
    if (!showing) return false;
    for (let i = 0; i < crumbs.count; i++) crumbs.setMatrixAt(i, nowhere);
    if (!throws.size) {
      for (const each of [...balls, ...splats, ...puffs]) each.scale.setScalar(TINY);
    } else {
      crumbs.visible = true;
      for (const [seat, each] of throws) if (!show(seat, each, delta, still)) throws.delete(seat);
      // What just ended is hidden from the next frame on.
    }
    crumbs.instanceMatrix.needsUpdate = true;
    return true;
  });

  const begin = (seat: number, to: number): void =>
    void throws.set(seat, { to, from: undefined, turn: 0, made: 0, flown: 0, hit: undefined, aim: undefined, missed: false, met: undefined, takes: 0, at: new Vector3(), size: TINY, left: [] });
  return {
    throwAt(seat, to) {
      seats.throwAt(seat, to);
      begin(seat, to);
    },
    throwFromAside(to) {
      if (!setting.snowballs || !seats.onHead(to, face)) return;
      setting.snowballs.throwAt(face.position);
      begin(NO_PLAYER, to);
    },
    comesAt: (seat) => [...throws.values()].some(({ to, hit, missed }) => to === seat && hit === undefined && !missed),
    stop: () => throws.clear(),
  };
}
