import { Mesh, Sprite } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Game } from '../connection';
import { makeNoteTags, wrap } from './note-tags';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));
beforeEach(() => {
  const context = new Proxy({}, { get: (_, name) => (name === 'measureText' ? (text: string) => ({ width: text.length * 30 }) : () => {}), set: () => true });
  vi.stubGlobal('Path2D', class {
    roundRect() {}
  });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
});

test('a note is broken between words, or inside one that is too long', () => {
  const fits = (line: string) => line.length <= 6;
  expect(wrap('red or  green', fits)).toEqual(['red or', 'green']);
  expect(wrap('a multicolor', fits)).toEqual(['a', 'multic', 'olor']);
});

test('tags are on the cards in hands with a note, below your own, and follow the notes', () => {
  vi.useFakeTimers();
  const cards = new Map([1, 2, 3, 4].map((order) => [order, new Mesh()]));
  const notes: Record<number, string> = { 1: 'red', 3: 'she knows this one', 9: 'played before' };
  const tags = makeNoteTags({ find: (order) => cards.get(order) }, { of: (order) => notes[order] ?? '' });
  const show = (yours = [1, 2], low = false) => tags.show({ seat: 1, state: { hands: [[3, 4], yours] } } as unknown as Game, low);
  const tag = (order: number) => cards.get(order)!.children[0] as Sprite | undefined;
  const tagged = () => [...cards.keys()].filter((order) => tag(order));

  show();
  expect(tagged()).toEqual([1, 3]);
  expect(tag(1)!.position.y).toBeLessThan(tag(3)!.position.y);
  expect(tag(1)!.scale.x).toBeGreaterThan(tag(3)!.scale.x);

  // An unchanged note keeps its tag.
  const [old, freed] = [tag(1)!, vi.fn()];
  show();
  expect(tag(1)).toBe(old);
  old.material.addEventListener('dispose', freed);
  [notes[1], notes[2]] = ['red or green', 'not 5'];
  show();
  expect([tagged(), cards.get(1)!.children.length]).toEqual([[1, 2, 3], 1]);
  expect(tag(1)).not.toBe(old);
  vi.runAllTimers();
  expect(freed).toHaveBeenCalledOnce();

  // On a phone that is turned sideways, and back.
  show([1, 2], true);
  expect([tag(1)!.material, tag(1)!.scale.x]).toEqual([tag(3)!.material, tag(3)!.scale.x]);
  expect(tag(1)!.position.y).toBeGreaterThan(0);
  show();
  expect(tag(1)!.position.y).toBeLessThan(tag(3)!.position.y);

  // Played.
  show([2]);
  expect(tagged()).toEqual([2, 3]);
  // Another game has other cards for the same numbers.
  cards.set(2, new Mesh());
  show([2]);
  expect(tagged()).toEqual([2, 3]);
  tags.show();
  expect(tagged()).toEqual([]);
  vi.useRealTimers();
});
