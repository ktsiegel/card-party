import { Group, HemisphereLight, SpotLight } from 'three/webgpu';
import { BODIES, LAMPS, ONLOOKERS, standIn } from '../animal-light';
import type { Arrangement, MakeSetting } from '../setting';
import { beat, cheer, keepTime, power } from './beat';
import { makeCrowd } from './crowd';
import { makeHall } from './hall';
import { makeLights, palette } from './lights';
import { makeStage } from './stage';
import { makeTable } from './table';
import type { Color } from 'three/webgpu';

/** The lamp over the table. The only light that casts real shadows. It hangs so high that a card doesn't turn white when the bomb throws it up. */
function makeLamp(): SpotLight {
  const lamp = new SpotLight('#ffeedd', 235, 0, 0.8, 0.7, 1.7);
  lamp.position.set(-1.65, 11, 4);
  lamp.target.position.set(0, 0.8, -0.2);
  lamp.castShadow = true;
  lamp.shadow.bias = -0.0004;
  // Drawn when `update` says so.
  lamp.shadow.autoUpdate = false;
  return lamp;
}

/** In the middle of the dance floor in a warehouse at night, among raving animals, with the DJ on the stage. */
export const makeRave: MakeSetting = () => {
  const table = makeTable();
  const lamp = makeLamp();
  const crowd = makeCrowd();
  const group = new Group();
  group.add(...makeHall(), ...makeStage(), ...crowd.meshes, ...table.parts);
  const lights = makeLights(group);
  group.add(lamp, lamp.target, standIn(new HemisphereLight('#6a5aa8', '#20122c', 0.55)));

  // From the stage, for the animals at the table.
  LAMPS[0]!.position.value.set(-7, 6.5, -11);
  LAMPS[1]!.position.value.set(7, 6.5, -9);

  let position: (() => number | undefined) | undefined;
  let arranged: Arrangement['table'] | undefined;
  /** Where the players were when the crowd last made room for them. */
  let seen = '';
  /** The same, with the table. Placing everyone takes a while, so not for nothing. */
  let made = '';
  /** Where they were in the last frame. */
  let last = '';
  return {
    description: 'A table in the middle of a warehouse rave, with animals dancing all around it and a DJ on the stage.',
    group,
    darkWood: table.darkWood,
    table: table.parts,
    wreck: table.wreck,
    landing: { water: -0.4, deck: { left: -17, right: 17, back: -12, front: 14 }, posts: [] },
    dry: true,
    bursts: [0.4, 0.6, 0.46, 0.54],
    farthest: 17,
    setQuality(quality) {
      lamp.shadow.mapSize.setScalar(quality.shadows);
      // In the map's own pixels, so that edges stay equally soft.
      lamp.shadow.radius = (quality.shadows / 2048) * 5;
    },
    arrange(arrangement) {
      arranged = arrangement.table;
      table.arrange(arranged);
      seen = '';
    },
    groove: () => ({ beats: beat.value, cheer: cheer.value }),
    celebrate: lights.celebrate,
    listen: (ask) => (position = ask),
    update({ delta, still }, shadows) {
      // For someone who prefers reduced motion, everyone stands still.
      const beats = keepTime(still ? 0 : delta, still ? undefined : position?.());
      lights.update(beats, delta, still);
      const inks = palette.array as Color[];
      const pulse = (0.8 + 0.5 * Math.exp(-(beats % 1) * 2.6)) * (0.4 + 0.6 * power.value);
      LAMPS.forEach(({ color }, i) => color.value.copy(inks[i]!).multiplyScalar(2.4 * pulse));
      const places = [...BODIES, ...ONLOOKERS].map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).sort().join(' ');
      // Not while they walk to other places, or the dancers would jump about.
      if (arranged && places !== seen && (!seen || places === last)) {
        seen = places;
        const room = `${arranged.x.toFixed(2)},${arranged.z.toFixed(2)} ${places}`;
        if (room !== made) crowd.arrange(arranged);
        made = room;
      }
      last = places;
      if (shadows) lamp.shadow.needsUpdate = true;
    },
  };
};
