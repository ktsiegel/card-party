import type { Avatar } from '../../messages';
import { bear } from './bear';
import { bunny } from './bunny';
import { cow } from './cow';
import { dog } from './dog';
import { fox } from './fox';
import { hippo } from './hippo';
import { penguin } from './penguin';
import { reindeer } from './reindeer';
import type { Parts } from './rig';
import { sheep } from './sheep';
import { tRex } from './t-rex';

/** With dumbbells of its own color. */
const lifting = (make: () => Parts, weights: string) => (): Parts => ({ ...make(), weights });

/** How to make each animal. */
export const ANIMALS: Record<Avatar, () => Parts> = {
  penguin: lifting(penguin, '#ffb52e'),
  bear: lifting(bear, '#e8503f'),
  bunny: lifting(bunny, '#ff86b0'),
  dog: lifting(dog, '#24a7a0'),
  reindeer: lifting(reindeer, '#d83a34'),
  tRex: lifting(tRex, '#9a5be0'),
  hippo: lifting(hippo, '#ff5f9e'),
  sheep: lifting(sheep, '#57a8f2'),
  fox: lifting(fox, '#ff8a1c'),
  cow: lifting(cow, '#5fbf4a'),
};
