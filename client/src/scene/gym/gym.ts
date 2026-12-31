import { Group, HemisphereLight, SpotLight, Vector2, Vector3 } from 'three/webgpu';
import { LAMPS, standIn } from '../animal-light';
import type { MakeSetting } from '../setting';
import { bakeWood } from '../wood';
import { makeCity, STREETS } from './city';
import { makeGear, RACK } from './gear';
import { ROOM, WINDOW } from './light';
import { makeRoom } from './room';
import { makeTable } from './table';

/** The lamp over the table. The only light that casts real shadows. */
function makeLamp(): SpotLight {
  const lamp = new SpotLight('#ffe3c2', 190, 0, 0.85, 0.9, 1.75);
  lamp.position.set(-1.6, 9.2, 1.9);
  lamp.target.position.set(0, 0.8, -0.2);
  lamp.castShadow = true;
  lamp.shadow.bias = -0.0004;
  // Drawn when `update` says so.
  lamp.shadow.autoUpdate = false;
  return lamp;
}

/** A gym high over a city at nightfall, with a window from wall to wall that fireworks can be seen through. */
export const makeGym: MakeSetting = (_, renderer) => {
  const table = makeTable(bakeWood(renderer, new Vector2(14, 6), 0.75));
  const lamp = makeLamp();
  const group = new Group();
  group.add(...makeCity(), ...makeRoom(), makeGear(), ...table.parts);
  group.add(lamp, lamp.target, standIn(new HemisphereLight('#ffe2c4', '#4a3a44', 0.7)));
  // From the ceiling, and the last blue light from the window.
  LAMPS[0]!.position.value.set(-5, 8, 2);
  LAMPS[0]!.color.value.setRGB(2.4, 1.75, 1.2);
  LAMPS[1]!.position.value.set(6, 6.5, -11);
  LAMPS[1]!.color.value.setRGB(0.9, 1.15, 2.6);

  return {
    description: 'A table in a gym high over a city at nightfall, with racks of dumbbells, weight plates and kettlebells, and a set of dumbbells beside each player.',
    group,
    darkWood: table.darkWood,
    table: table.parts,
    landing: { water: STREETS, deck: { left: -ROOM.side, right: ROOM.side, back: ROOM.back, front: ROOM.front }, posts: [] },
    dry: true,
    bursts: [0.2, 0.8],
    farthest: 50,
    valley: true,
    window: { top: new Vector3(0, WINDOW.high, ROOM.back), bottom: new Vector3(0, RACK.high, RACK.z) },
    weights: true,
    setQuality(quality) {
      lamp.shadow.mapSize.setScalar(quality.shadows);
      lamp.shadow.radius = (quality.shadows / 2048) * 5;
    },
    arrange: (arrangement) => table.arrange(arrangement.table),
    update(_, shadows) {
      if (shadows) lamp.shadow.needsUpdate = true;
    },
  };
};
