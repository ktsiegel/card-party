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

/** How to make each animal. */
export const ANIMALS: Record<Avatar, () => Parts> = {
  penguin,
  bear,
  bunny,
  dog,
  reindeer,
  tRex,
  hippo,
  sheep,
  fox,
  cow,
};
