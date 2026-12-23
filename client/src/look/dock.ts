import { DirectionalLight, Group, HemisphereLight, SpotLight } from 'three/webgpu';
import { makeLanterns } from './lanterns';
import { makeMist } from './mist';
import type { MakeSetting } from './setting';
import { DECK, LANTERNS, postOf, standIn, WATER_LEVEL } from './shared';
import { makeSurroundings } from './surroundings';
import { makeFurniture } from './table';
import { makeWater } from './water';

/** A lantern-lit dock on a lake at night. */
export const makeDock: MakeSetting = (renderer, camera) => {
  const furniture = makeFurniture(renderer, camera);
  const lanterns = makeLanterns(furniture.darkWood);
  const water = makeWater(camera);

  // A lantern hanging over the table, just above the frame.
  const overhead = new SpotLight('#ffc48c', 135, 0, 0.8, 1, 2);
  overhead.position.set(-1.1, 7.2, 2.6);
  overhead.target.position.set(0, 0.8, -0.2);
  overhead.castShadow = true;
  overhead.shadow.mapSize.set(2048, 2048);
  overhead.shadow.radius = 5;
  overhead.shadow.bias = -0.0004;
  // Drawn once a frame, however many reflections there are.
  overhead.shadow.autoUpdate = false;
  const moonlight = standIn(new DirectionalLight('#6fb0e8', 0.3));
  moonlight.position.set(8, 6, -16);

  const group = new Group();
  group.add(makeSurroundings(), water.mesh, makeMist(), furniture.group, lanterns.group);
  group.add(overhead, overhead.target, moonlight, standIn(new HemisphereLight('#2f6284', '#120a08', 0.5)));
  const hanging = LANTERNS.flatMap((lantern) => {
    const { position: { x, y, z }, radius } = lantern;
    return [{ ...postOf(lantern), radius: 0.1, bottom: 0, top: 6 }, { x, z, radius, bottom: y - radius * 1.25, top: y + radius * 1.25 }];
  });
  return {
    group,
    darkWood: furniture.darkWood,
    table: Object.values(furniture.table),
    landing: { water: WATER_LEVEL, deck: DECK, posts: [...hanging, ...furniture.piles] },
    arrange: furniture.arrange,
    update(seconds, current) {
      water.follow(current);
      lanterns.update(seconds);
      overhead.shadow.needsUpdate = true;
    },
  };
};
