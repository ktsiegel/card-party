import { getVariantByRecipe } from '@hanabi-live/game';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { Box3, Vector3 } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { makeDropMark, playArea } from './drop-mark';
import { RAIL, SPACING } from './hands';
import { layoutFor } from './layout';
import { TABLE_TOP } from './setting';
import { stacksReach } from './table-pieces';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));

test.each([[1.6, 'r-y-g-b-p'], [0.5, 'r-y-g-b-p'], [0.5, 'r-y-g-b-p-ra'], [1.6, 'r-y-g-b-p-ra']])('at %f, it lies on the table close around the area for %s', (aspect, recipe) => {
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

const ALL = [[1.6, false], [2.2, true], [0.5, false]].flatMap(([aspect, low]) => [2, 3, 4, 5].map((players) => [aspect as number, players, low as boolean] as const));
test.each(ALL)('at %f with %i players, low %s, the area is the stacks and the bare table behind them', (aspect, players, low) => {
  const layout = layoutFor(aspect, players, low);
  const { table, card, hands, stacks } = layout;
  for (const recipe of ['r-y-g-b-p', 'r-y-g-b-p-ra', 'r-y-g-b-p:Throw It in a Hole']) {
    const name = recipe.split(':')[1];
    const variant = name ? { ...getVariantByRecipe(recipe.split(':')[0]!), throwItInAHole: true } : getVariantByRecipe(recipe);
    const { across, deep } = stacksReach(layout, variant);
    const area = playArea(layout, variant);
    const { min, max } = new Box3().setFromPoints(area);
    expect([min.x, max.x]).toEqual([-across, across]);
    expect(max.z).toBeGreaterThanOrEqual(stacks + deep);
    expect(min.z).toBeLessThanOrEqual(stacks - deep);
    // It has room for all of the stacks.
    area.forEach((corner, i) => {
      const next = area[(i + 1) % area.length]!;
      for (const x of [-across, across]) for (const z of [stacks - deep, stacks + deep]) {
        expect((next.x - corner.x) * (corner.z - z) - (corner.z - next.z) * (x - corner.x)).toBeGreaterThan(-1e-9);
      }
    });
    if (min.z === stacks - deep) continue;
    // All of it is on the table and in front of the others' hands, with room for the line, but it goes up to one of them.
    const outline = area.flatMap((corner, i) => Array.from({ length: 50 }, (_, step) => corner.clone().lerp(area[(i + 1) % area.length]!, step / 50)));
    const toEdge = Math.min(...outline.map(({ x, z }) => z + table.z * Math.sqrt(1 - (x / table.x) ** 2)));
    let least = Infinity;
    for (const hand of hands.slice(1)) {
      const half = ((players > 3 ? 4 : 5) * SPACING * card) / 2;
      for (let along = -half; along <= half; along += 0.02) {
        const ahead = (RAIL.width * card) / 2;
        const [x, z] = [hand.x + along * Math.cos(hand.turn) + ahead * Math.sin(hand.turn), hand.z - along * Math.sin(hand.turn) + ahead * Math.cos(hand.turn)];
        least = Math.min(least, ...outline.map((at) => Math.hypot(at.x - x, at.z - z)));
      }
    }
    expect(Math.min(least, toEdge)).toBeGreaterThan(0.11 * card);
    expect(Math.min(least, toEdge)).toBeLessThan(0.2);
  }
});
