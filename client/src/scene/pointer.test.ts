import { cardOrderSchema } from '@hanabi-live/game';
import { BoxGeometry, Mesh, Sprite } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { makePointer } from './pointer';

test('marks the cards it is given, and only those', () => {
  vi.stubGlobal('Path2D', class {});
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ stroke() {}, fill() {} }) }) });
  const cards = [0, 1, 2].map(() => new Mesh(new BoxGeometry()));
  const point = makePointer({ find: (order) => cards[order] });
  const marked = (...orders: number[]) => {
    point(orders.map((order) => cardOrderSchema.parse(order)));
    return cards.map(({ children }) => children.length);
  };
  expect(marked(0, 2)).toEqual([2, 0, 2]);
  const [outline, arrow] = cards[0]!.children;
  expect(outline!.scale.x).toBeGreaterThan(1);
  expect(arrow).toBeInstanceOf(Sprite);
  expect(arrow!.position.y).toBeGreaterThan(0.6); // Above the card, not over its number.
  expect(marked(1)).toEqual([0, 2, 0]);
  expect(marked(7, 2)).toEqual([0, 0, 2]); // Card 7 has left its hand.
  expect(marked()).toEqual([0, 0, 0]);
});
