import { Group } from 'three/webgpu';
import type { Viewport } from '../../viewport';
import type { MakeSetting, Panel } from '../setting';
import { makeMist } from './mist';
import { makeShore } from './shore';
import { makeSky, makeStars, placeMoon } from './sky';
import { makeWater } from './water';

/** A lake among hills on a misty, moonlit night. */
export const makeNightWater: MakeSetting = (camera) => {
  const water = makeWater(camera);
  const group = new Group();
  group.add(makeSky(), makeStars(), ...makeShore(), water.mesh, makeMist());

  let panels: readonly Panel[] = [];
  /** The picture that the moon was last placed for, if nothing has changed since. */
  let moonlit: Viewport | undefined;
  return {
    description: 'A lake at night, with mist, hills and a moon.',
    group,
    setQuality: water.setQuality,
    arrange(arrangement) {
      panels = arrangement.panels;
      moonlit = undefined;
    },
    update({ viewport }) {
      if (moonlit !== viewport) placeMoon(camera, viewport, panels);
      moonlit = viewport;
      water.follow(camera);
    },
  };
};
