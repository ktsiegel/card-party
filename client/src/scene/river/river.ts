import { DirectionalLight, Group, HemisphereLight, MathUtils, type PerspectiveCamera, SpotLight, Vector3 } from 'three/webgpu';
import { LAMPS, standIn } from '../animal-light';
import type { Viewport } from '../../viewport';
import type { MakeSetting, Panel } from '../setting';
import { unflip } from '../shared';
import { makeBanks, makeHills } from './banks';
import { CLEAR, curveAt, RIVER, wider } from './course';
import { makeLeaves, makeReeds, makeRocks } from './plants';
import { MORE_TUBES } from './lobby-tubes';
import { makeRaft, roomAt, whole } from './raft';
import { makeSky } from './sky';
import { makeTrees } from './trees';
import { makeTubes, PATTERNS } from './tubes';
import { makeWater } from './water';

/** As many as can play. */
const SEATS = 5;
/** Everyone's tubes, and then those of whoever watches. */
const TUBES = [...PATTERNS, ...MORE_TUBES];

/** The last daylight, from the open sky behind us. The only light that casts real shadows. */
function makeDaylight(): SpotLight {
  const daylight = new SpotLight('#ffdcb8', 150, 0, 0.8, 1, 2);
  daylight.position.set(-2.6, 7.4, 4.2);
  daylight.target.position.set(0, 0.6, -0.6);
  daylight.castShadow = true;
  daylight.shadow.bias = -0.0004;
  // Drawn when `update` says so, and not again for the reflection.
  daylight.shadow.autoUpdate = false;
  return daylight;
}

/** The most that the river grows for the lobby. */
const WIDEST = 20;
/** Room beside the lobby's animals, also when the camera drifts. */
const BESIDE = 0.4;

/** How much wider the river has to be for the lobby's animals, which are pictures in front of it, to lie on the water. */
function widen(floating: readonly Panel[], { width, height }: Viewport, camera: PerspectiveCamera): number {
  const reach = floating.flatMap(({ left, right, top, bottom }) =>
    Array.from({ length: 16 }, (_, i) => {
      const angle = (i / 8) * Math.PI;
      const [x, y] = [left + right + (right - left) * Math.cos(angle), top + bottom + (bottom - top) * Math.sin(angle)];
      const ahead = new Vector3(x / width - 1, 1 - y / height, 0.5).unproject(camera).sub(camera.position);
      // Nothing above the horizon is on the water.
      if (ahead.y >= 0) return WIDEST + CLEAR;
      const { x: across, z } = ahead.multiplyScalar((RIVER - camera.position.y) / ahead.y).add(camera.position);
      return Math.abs(across - curveAt(z)) + BESIDE;
    }),
  );
  return MathUtils.clamp(Math.max(0, ...reach) - CLEAR, 0, WIDEST);
}

/** Floating down a gentle river towards the setting sun, on a raft for a table, with everyone in an inner tube. */
export const makeRiver: MakeSetting = (camera, renderer) => {
  const raft = makeRaft(renderer);
  const tubes = makeTubes(TUBES.length, TUBES);
  const water = makeWater(camera, SEATS);
  const daylight = makeDaylight();
  // The sun shines from far enough to the side to warm one edge of everything.
  const sunlight = standIn(new DirectionalLight('#ff8a35', 5));
  sunlight.position.set(-1.1, 0.42, -0.8);
  // The same two for the animals. The sun is so far off that it hardly weakens across the raft.
  LAMPS[0]!.position.value.set(-66, 25, -48);
  LAMPS[0]!.color.value.setRGB(23, 10.6, 3.5);
  LAMPS[1]!.position.value.set(-3, 9, 15);
  LAMPS[1]!.color.value.setRGB(0.9, 0.66, 0.48);

  const group = new Group();
  group.add(makeSky(), makeHills(), makeBanks(), ...makeTrees(), makeReeds(), makeRocks(), makeLeaves());
  group.add(water.mesh, ...raft.parts);
  group.add(daylight, daylight.target, sunlight, standIn(new HemisphereLight('#8db4c8', '#2f5a5c', 1)));

  return {
    description: 'A raft floating down a river at sunset, with animals in inner tubes around it.',
    group,
    darkWood: raft.darkWood,
    table: raft.parts,
    landing: { water: RIVER, posts: [] },
    // The sun is on the left.
    bursts: [0.47, 0.64, 0.54, 0.6],
    // Behind the animals, and before the first trees that reach over the river.
    farthest: 20,
    setQuality(quality) {
      water.setQuality(quality);
      daylight.shadow.mapSize.setScalar(quality.shadows);
      // In the map's own pixels, so that edges stay equally soft.
      daylight.shadow.radius = (quality.shadows / 2048) * 6;
    },
    arrange({ table, viewport, floating = [] }) {
      raft.arrange(table);
      wider.value = widen(floating, viewport, camera);
    },
    sit: tubes.sit,
    room: roomAt,
    update({ seconds }, shadows) {
      tubes.update(seconds, (i, x, z, radius) => void water.floats[i]?.value.set(x, z, radius));
      whole.value = raft.parts[0]!.visible && !unflip.value.elements[13] ? 1 : 0;
      water.follow(camera);
      // Three.js sets it back once they are drawn.
      if (shadows) daylight.shadow.needsUpdate = true;
    },
  };
};
