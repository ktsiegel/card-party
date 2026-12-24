import type { Avatar } from '../../messages';
import { bear } from './bear';
import { bunny } from './bunny';
import { dog } from './dog';
import { penguin } from './penguin';
import { reindeer } from './reindeer';
import type { Parts } from './rig';

/** How to make each animal. Penguins stand in for the others until those are brought over. */
export const ANIMALS: Record<Avatar, () => Parts> = {
  penguin,
  bear,
  bunny,
  dog,
  reindeer,
  tRex: penguin,
  hippo: penguin,
  sheep: penguin,
  fox: penguin,
};
