import { DirectionalLight, Group, HemisphereLight, type Quaternion, SpotLight, Vector3 } from 'three/webgpu';
import type { MakeSetting } from '../setting';
import { LAMPS, standIn } from '../shared';
import { clock, PACE, RIVER, travel } from './course';
import { makeRaft, whole } from './raft';
import { makeScenery } from './scenery';
import { makeTubes } from './tubes';
import { makeWater } from './water';

/** As many as can play. */
const SEATS = 5;

/** Floating down a gentle river towards the setting sun: a raft for a table, and everyone in an inner tube. */
export const makeRiver: MakeSetting = (renderer, camera) => {
  const raft = makeRaft(renderer);
  const tubes = makeTubes();
  const water = makeWater(camera, SEATS);

  // The last daylight, from the open sky behind us, and the sun, from far enough to the side to warm one edge of everyone.
  const daylight = new SpotLight('#ffdcb8', 150, 0, 0.8, 1, 2);
  daylight.position.set(-2.6, 7.4, 4.2);
  daylight.target.position.set(0, 0.6, -0.6);
  daylight.castShadow = true;
  daylight.shadow.mapSize.set(2048, 2048);
  daylight.shadow.radius = 6;
  daylight.shadow.bias = -0.0004;
  // Drawn once a frame, however many reflections there are.
  daylight.shadow.autoUpdate = false;
  const sunlight = standIn(new DirectionalLight('#ff8a35', 5));
  sunlight.position.set(-1.1, 0.42, -0.8);
  // The same two for the animals, which work out their own light. The sun is so far off that it hardly weakens across the raft.
  LAMPS[0]!.position.value.set(-66, 25, -48);
  LAMPS[0]!.color.value.setRGB(23, 10.6, 3.5);
  LAMPS[1]!.position.value.set(-3, 9, 15);
  LAMPS[1]!.color.value.setRGB(0.9, 0.66, 0.48);

  const group = new Group();
  group.add(makeScenery(), water.mesh, raft.group);
  group.add(daylight, daylight.target, sunlight, standIn(new HemisphereLight('#8db4c8', '#2f5a5c', 1)));

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let before: number | undefined;
  const tip = new Vector3();
  return {
    description: 'A raft floating down a river at sunset, with animals in inner tubes around it. Click an animal to change it, or the river to launch a firework.',
    group,
    darkWood: raft.darkWood,
    table: raft.parts,
    square: true,
    aside: 3,
    landing: {
      water: RIVER,
      posts: [],
      rock(middle: Vector3, turn: Quaternion) {
        if (middle.y > RIVER + 0.3) return;
        const t = clock.value;
        middle.y += Math.sin(t * 1.3 + middle.x * 1.7) * 0.018 + Math.sin(t * 0.8 + middle.z * 2.1) * 0.014;
        tip.set(turn.x + Math.sin(t * 1.1 + middle.z) * 0.012, turn.y, turn.z + Math.sin(t * 0.9 + middle.x) * 0.012);
        turn.set(tip.x, tip.y, tip.z, turn.w).normalize();
      },
    },
    sit: tubes.sit,
    arrange: raft.arrange,
    update(seconds, current) {
      const passed = calm.matches ? 0 : Math.min(0.1, seconds - (before ?? seconds));
      before = seconds;
      clock.value += passed;
      travel.value += passed * PACE;
      tubes.update((i, x, z, radius) => water.floats[i]!.value.set(x, z, radius, 0));
      whole.value = raft.parts[0]!.visible ? 1 : 0;
      water.follow(current);
      daylight.shadow.needsUpdate = true;
    },
  };
};
