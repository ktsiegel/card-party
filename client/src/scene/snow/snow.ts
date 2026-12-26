import { DirectionalLight, Group, HemisphereLight, MathUtils, SpotLight, Vector2, Vector3 } from 'three/webgpu';
import { LAMPS, standIn } from '../animal-light';
import { makeTable } from '../night-water/table';
import type { MakeSetting } from '../setting';
import { bakeWood, timber } from '../wood';
import { makeFirs, ON_TERRACE, TRUNKS } from './firs';
import { makeFlakes } from './flakes';
import { makeGround } from './ground';
import { makeLodgeAndAll, makeRim } from './lodge';
import { makeMountains } from './mountains';
import { makeSnowman } from './snowman';
import { FIRE, LODGE, snowAt } from './terrace';

/** A lamp over the table, just above the picture. The only light that casts real shadows. */
function makeLamp(): SpotLight {
  const lamp = new SpotLight('#ffd0a0', 135, 0, 0.8, 1, 2);
  lamp.position.set(-1.1, 7.2, 2.6);
  lamp.target.position.set(0, 0.8, -0.2);
  lamp.castShadow = true;
  lamp.shadow.bias = -0.0004;
  // Drawn when `update` says so, and not again for every reflection.
  lamp.shadow.autoUpdate = false;
  return lamp;
}

/** How high above the horizon the picture has to reach, for the peaks and some sky to be in it. */
const SKYLINE = MathUtils.degToRad(9.5);

/** Which way whatever a small ball at a point has run into looks: the snow, a fir or the front of the lodge. */
function meets(at: Vector3): Vector3 | undefined {
  const { x, y, z } = at;
  const ground = snowAt(x, z);
  if (y <= ground) return new Vector3(ground - snowAt(x + 0.2, z), 0.2, ground - snowAt(x, z + 0.2)).normalize();
  for (const [firX, firZ, tall] of ON_TERRACE) {
    const [dx, dz] = [x - firX, z - firZ];
    if (Math.hypot(dx, dz) < tall * 0.26 * (1 - y / tall)) return new Vector3(dx, tall * 0.1, dz).normalize();
  }
  const front = new Vector3(Math.sin(LODGE.turn), 0, Math.cos(LODGE.turn));
  const [dx, dz] = [x - LODGE.x, z - LODGE.z];
  const inside = dx * front.x + dz * front.z < 0.1 && Math.abs(dx * front.z - dz * front.x) < LODGE.wide / 2;
  return inside && y < 4.5 ? front : undefined;
}

/** The snowy terrace of a ski lodge, high over a valley, as the last sun leaves the peaks. */
export const makeSnow: MakeSetting = (camera, renderer) => {
  const boards = bakeWood(renderer, new Vector2(14, 6), 0.75);
  const table = makeTable(boards, camera);
  const tabletop = table.parts[0]!;
  const rim = makeRim(tabletop);
  const lamp = makeLamp();
  const mountains = makeMountains();
  const flakes = makeFlakes();
  const snowman = makeSnowman();
  const skylight = standIn(new DirectionalLight('#7f9bef', 0.5));
  skylight.position.set(-3, 8, 6);
  // From the lodge, and from the fire.
  LAMPS[0]!.position.value.set(-10.5, 3.2, -7);
  LAMPS[0]!.color.value.setRGB(2.7, 1.35, 0.55);
  LAMPS[1]!.position.value.copy(FIRE).setY(1.5);
  LAMPS[1]!.color.value.setRGB(4.2, 1.6, 0.5);
  const fire = LAMPS[1]!.color.value.clone();

  const group = new Group();
  group.add(mountains.group, makeGround(table.shade), makeFirs(), ...makeLodgeAndAll(), snowman.mesh, flakes.mesh);
  group.add(table.mirror, ...table.parts, rim.mesh);
  group.add(lamp, lamp.target, skylight, standIn(new HemisphereLight('#5f7cc8', '#39405e', 0.7)));

  return {
    description: 'A table in the snow outside a ski lodge, with a fire and strings of lights, below snowy mountains with ski runs and a chairlift at dusk.',
    group,
    darkWood: timber(boards, 0.5),
    table: table.parts,
    attached: [rim.mesh],
    landing: { water: -30, deck: { left: -60, right: 60, back: -11, front: 30 }, posts: TRUNKS },
    dry: true,
    bursts: [0.5, 0.56, 0.47, 0.59],
    farthest: 60,
    valley: true,
    snowballs: { meets: (at) => snowman.meets(at) ?? meets(at), throwAt: snowman.throwAt, held: snowman.held },
    setQuality(quality) {
      table.setQuality(quality);
      flakes.setQuality(quality);
      mountains.setQuality(quality);
      lamp.shadow.mapSize.setScalar(quality.shadows);
      lamp.shadow.radius = (quality.shadows / 2048) * 5;
    },
    arrange({ table: size, lying }) {
      table.arrange(size);
      rim.arrange(size, lying);
      snowman.arrange(camera);
      // Seen from high above the table, the picture ends below the horizon, so there the mountains sink into it.
      const down = -Math.asin(camera.getWorldDirection(new Vector3()).y);
      const top = MathUtils.degToRad(camera.fov / 2) - down;
      mountains.group.rotation.x = Math.min(0, top - SKYLINE);
    },
    update({ seconds, delta, still }, shadows) {
      snowman.update(delta, still);
      mountains.group.position.copy(camera.position);
      mountains.update(seconds);
      rim.mesh.visible = tabletop.visible;
      const flicker = 1 + Math.sin(seconds * 9.1) * 0.05 + Math.sin(seconds * 14.7 + 1) * 0.05 + Math.sin(seconds * 3.7) * 0.06;
      LAMPS[1]!.color.value.copy(fire).multiplyScalar(flicker);
      // Three.js sets it back once they are drawn.
      if (shadows) lamp.shadow.needsUpdate = true;
    },
  };
};
