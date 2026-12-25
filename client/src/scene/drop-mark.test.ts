import { getVariantByRecipe } from '@hanabi-live/game';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { Box3, Vector3 } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { makeDropMark } from './drop-mark';
import { layoutFor } from './layout';
import { TABLE_TOP } from './setting';
import { playArea } from './table-pieces';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));

test.each([[1.6, 'r-y-g-b-p'], [0.5, 'r-y-g-b-p'], [0.5, 'r-y-g-b-p-ra'], [1.6, 'r-y-g-b-p-ra']])('at %f, it lies on the table close around the stacks of %s', (aspect, recipe) => {
  const mark = makeDropMark();
  expect(mark.group.visible).toBe(false);
  for (const players of [2, 5, 3]) {
    const [layout, variant] = [layoutFor(aspect, players), getVariantByRecipe(recipe)];
    mark.show({ layout, variant, over: false });
    expect(mark.group.visible).toBe(true);
    const around = new Box3().setFromObject(mark.group, true);
    const cards = new Box3().setFromPoints(playArea(layout, variant));
    const gaps = [cards.min.clone().sub(around.min), around.max.clone().sub(cards.max)];
    for (const { x, z } of gaps) for (const gap of [x, z]) {
      expect(gap).toBeGreaterThan(0.05);
      expect(gap).toBeLessThan(0.13);
    }
    expect(around.getSize(new Vector3()).y).toBeLessThan(0.001);
    expect(around.min.y - TABLE_TOP).toBeLessThan(0.01);
  }
  mark.show();
  expect(mark.group.visible).toBe(false);
});
