import { DirectionalLight, Group, HemisphereLight, SpotLight, Vector2 } from 'three/webgpu';
import type { Viewport } from '../../viewport';
import { standIn } from '../animal-light';
import { takeTurns } from '../quality';
import type { MakeSetting, Panel } from '../setting';
import type { Solid } from '../shared';
import { bakeWood, timber } from '../wood';
import { makeDock } from './dock';
import { DECK, LANTERNS, postOf, WATER_LEVEL } from './lake';
import { makeLanterns } from './lanterns';
import { makeMist } from './mist';
import { makeShore } from './shore';
import { makeSky, makeStars, placeMoon } from './sky';
import { makeTable } from './table';
import { makeWater } from './water';

/** A lantern hanging over the table, just above the picture. The only light that casts real shadows. */
function makeLamp(): SpotLight {
  const lamp = new SpotLight('#ffc48c', 135, 0, 0.8, 1, 2);
  lamp.position.set(-1.1, 7.2, 2.6);
  lamp.target.position.set(0, 0.8, -0.2);
  lamp.castShadow = true;
  lamp.shadow.bias = -0.0004;
  // Drawn when `update` says so, and not again for every reflection.
  lamp.shadow.autoUpdate = false;
  return lamp;
}

/** Each hanging lantern and its post, as wreckage meets them. */
const HANGING: Solid[] = LANTERNS.flatMap((lantern) => {
  const { position: { x, y, z }, radius } = lantern;
  return [
    { ...postOf(lantern), radius: 0.1, bottom: 0, top: 6 },
    { x, z, radius, bottom: y - radius * 1.25, top: y + radius * 1.25 },
  ];
});

/** A lantern-lit dock on a lake among hills, on a misty, moonlit night. */
export const makeNightWater: MakeSetting = (camera, renderer) => {
  const boards = bakeWood(renderer, new Vector2(14, 6), 0.75);
  const darkWood = timber(boards, 0.45);
  const table = makeTable(boards, camera);
  const dock = makeDock(renderer, timber(boards, 0.36), table.shade);
  const lanterns = makeLanterns(darkWood);
  const water = makeWater(camera);
  const lamp = makeLamp();
  const moonlight = standIn(new DirectionalLight('#6fb0e8', 0.3));
  moonlight.position.set(8, 6, -16);

  const group = new Group();
  group.add(makeSky(), makeStars(), ...makeShore(), water.mesh, makeMist());
  group.add(table.mirror, ...table.parts, dock.boards, dock.piles, lanterns.group);
  group.add(lamp, lamp.target, moonlight, standIn(new HemisphereLight('#2f6284', '#120a08', 0.5)));

  let panels: readonly Panel[] = [];
  /** The picture that the moon was last placed for, if nothing has changed since. */
  let moonlit: Viewport | undefined;
  const shadowTurns = takeTurns(2);
  return {
    description: 'A lantern-lit table on a dock, beside a lake at night.',
    group,
    darkWood,
    table: table.parts,
    landing: { water: WATER_LEVEL, deck: DECK, posts: [...HANGING, ...dock.posts] },
    setQuality(quality) {
      water.setQuality(quality);
      table.setQuality(quality);
      lamp.shadow.mapSize.setScalar(quality.shadows);
      // In the map's own pixels, so that edges stay equally soft.
      lamp.shadow.radius = (quality.shadows / 2048) * 5;
      shadowTurns.setQuality(quality);
    },
    arrange(arrangement) {
      table.arrange(arrangement.table);
      panels = arrangement.panels;
      moonlit = undefined;
    },
    update({ seconds, viewport }) {
      if (moonlit !== viewport) placeMoon(camera, viewport, panels);
      moonlit = viewport;
      water.follow(camera);
      lanterns.update(seconds);
      if (shadowTurns.next()) lamp.shadow.needsUpdate = true;
    },
  };
};
