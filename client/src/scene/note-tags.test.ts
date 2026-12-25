import { Mesh } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import type { Game } from '../connection';
import { makeNoteTags } from './note-tags';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));

test('only your own cards with a note are marked', () => {
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal('Path2D', class {
    roundRect() {}
  });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  const cards = new Map([1, 2, 3, 4].map((order) => [order, new Mesh()]));
  const notes: Record<number, string> = { 1: 'red', 3: 'she knows this one', 9: 'played before' };
  const tags = makeNoteTags({ find: (order) => cards.get(order) }, { of: (order) => notes[order] ?? '' });
  const show = (yours: number[], watching = false) => tags.show({ seat: 1, watching, state: { hands: [[3, 4], yours] } } as unknown as Game);
  const marks = () => [...cards.values()].map(({ children }) => children.length);

  show([1, 2]);
  expect(marks()).toEqual([1, 0, 0, 0]);
  notes[2] = 'not 5';
  show([1, 2]);
  expect(marks()).toEqual([1, 1, 0, 0]);
  show([1, 2], true);
  expect(marks()).toEqual([0, 0, 0, 0]);
  show([1]);
  tags.show();
  expect(marks()).toEqual([0, 0, 0, 0]);
});
