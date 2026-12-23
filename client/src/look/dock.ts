import { DirectionalLight, Group, HemisphereLight, type PerspectiveCamera, SpotLight, Vector3 } from 'three/webgpu';
import { makeLanterns } from './lanterns';
import { makeMist } from './mist';
import { panels } from './panels';
import type { MakeSetting } from './setting';
import { DECK, LANTERNS, postOf, standIn, WATER_LEVEL } from './shared';
import { makeSurroundings, placeMoon } from './surroundings';
import { makeFurniture } from './table';
import { makeWater } from './water';

/** Aims a firework just below the panels and above the lake, where it can be seen. */
function aim(place: number, camera: PerspectiveCamera, width: number, height: number): { target: Vector3; size: number } {
  const column = [0.38, 0.62, 0.45, 0.55][place]!;
  const radius = Math.min(height * 0.125, width * 0.17);
  const [left, right] = [width * column - radius, width * column + radius];
  const covered = Math.max(0, ...panels().map((panel) => (panel.left < right && panel.right > left ? panel.bottom : 0)));
  const y = Math.max(covered + radius * 0.65, height * 0.17);
  const way = new Vector3(column * 2 - 1, 1 - (y / height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  // As far off as a burst of that size on screen can be with its lowest sparks at the water.
  const spread = (radius * 2 * Math.tan((camera.fov * Math.PI) / 360)) / height;
  const distance = Math.min(55, (camera.position.y - WATER_LEVEL) / Math.max(0.05, spread * 0.95 - way.y));
  return { target: way.multiplyScalar(distance).add(camera.position), size: (spread * distance) / 8 };
}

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
  /** Frames left in which to place the moon. The panels settle a frame after the window changes. */
  let moonFrames = 0;
  return {
    group,
    darkWood: furniture.darkWood,
    table: Object.values(furniture.table),
    landing: { water: WATER_LEVEL, deck: DECK, posts: [...hanging, ...furniture.piles] },
    aim,
    arrange(layout) {
      furniture.arrange(layout);
      moonFrames = 3;
    },
    update(seconds, current) {
      if (moonFrames > 0) placeMoon(current, innerWidth, innerHeight);
      moonFrames--;
      water.follow(current);
      lanterns.update(seconds);
      overhead.shadow.needsUpdate = true;
    },
  };
};
