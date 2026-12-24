import { DirectionalLight, Group, HemisphereLight, SpotLight } from 'three/webgpu';
import { LAMPS, standIn } from '../animal-light';
import type { MakeSetting } from '../setting';
import { makeBanks, makeHills } from './banks';
import { RIVER } from './course';
import { makeLeaves, makeReeds, makeRocks } from './plants';
import { makeRaft, whole } from './raft';
import { makeSky } from './sky';
import { makeTrees } from './trees';
import { makeTubes } from './tubes';
import { makeWater } from './water';

/** As many as can play. */
const SEATS = 5;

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

/** Floating down a gentle river towards the setting sun, on a raft for a table, with everyone in an inner tube. */
export const makeRiver: MakeSetting = (camera, renderer) => {
  const raft = makeRaft(renderer);
  const tubes = makeTubes(SEATS);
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
    arrange: ({ table }) => raft.arrange(table),
    sit: tubes.sit,
    update({ seconds }) {
      tubes.update(seconds, (i, x, z, radius) => water.floats[i]!.value.set(x, z, radius));
      whole.value = raft.parts[0]!.visible ? 1 : 0;
      water.follow(camera);
      // In every frame, or whatever moves would fall into the shadow it cast in the last one.
      daylight.shadow.needsUpdate = true;
    },
  };
};
