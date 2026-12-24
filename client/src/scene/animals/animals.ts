import type { Avatar } from '../../messages';
import type { Parts } from './rig';
import { penguin } from './penguin';

/** How to make each animal. Penguins stand in for the others until those are brought over. */
export const ANIMALS: Record<Avatar, () => Parts> = {
  penguin,
  bear: penguin,
  bunny: penguin,
  dog: penguin,
  reindeer: penguin,
  tRex: penguin,
  hippo: penguin,
  sheep: penguin,
  fox: penguin,
};
