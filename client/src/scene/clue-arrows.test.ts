import { getVariantByRecipe, type StateClue } from '@hanabi-live/game';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { Mesh, Sprite } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Game } from '../connection';
import { CLUE_COLORS, suitLook } from '../suits';
import { CARD } from './cards';
import { arrowLook, makeClueArrows } from './clue-arrows';
import type { GameScene } from './scene';

vi.mock('../card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));
beforeEach(() => {
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal('Path2D', class {});
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
});

const clue = (what: object, ...list: number[]) => ({ giver: 0, target: 1, segment: 1, list, negativeList: [], ...what }) as unknown as StateClue;
const red = { type: 'color', color: 0 };
const three = { type: 'rank', rank: 3 };

test('a color clue has its color and symbol, and a number clue its number', () => {
  const variant = getVariantByRecipe('r-y-g-b-p');
  variant.clueColors.forEach(({ name }, color) => {
    const { colors, symbols } = CLUE_COLORS[name]!;
    expect(arrowLook(clue({ type: 'color', color }), variant)).toMatchObject({ color: colors[0], symbol: symbols[0] });
  });
  expect(arrowLook(clue(three), variant)).toMatchObject({ color: '#ffffff', text: '3' });
});

test('the symbol on a black arrow is light', () => {
  const variant = getVariantByRecipe('r-y-g-b-p-bk');
  const color = variant.clueColors.findIndex(({ name }) => name === 'Black');
  expect(arrowLook(clue({ type: 'color', color }), variant)).toMatchObject({ color: suitLook(variant, 5).colors[0], ink: '#ffffff' });
});

test('hidden clues show only what everyone hears', () => {
  const quack = [clue({}), clue(red), clue(three)].map((each) => arrowLook(each, getVariantByRecipe('r-y-g-b-p_duck')));
  expect(quack[0]).toEqual({ color: '#ffffff', ink: '#0a0d1c', text: 'Quack' });
  const farm = getVariantByRecipe('r-y-g-b-p_cowpig');
  expect(['color', 'rank'].map((visibleType) => arrowLook(clue({ visibleType }), farm).text)).toEqual(['Moo', 'Oink']);
});

/** Four cards in hands, of which some are `covered` by the pointer. */
function setUp(recipe = 'r-y-g-b-p') {
  const cards = new Map([1, 2, 3, 4].map((order) => [order, new Mesh()]));
  const covered = new Set<number>();
  let step = () => {};
  const scene = { onFrame: (next: () => void) => (step = next) } as unknown as GameScene;
  const { show } = makeClueArrows(scene, { find: (order) => cards.get(order) }, { covers: (order) => covered.has(order) });
  const variant = getVariantByRecipe(recipe);
  return {
    cards, covered, show,
    say: (clues: StateClue[], over = false) => show({ variant, seat: 1, state: { hands: [[3, 4], [1, 2]], clues, turn: { currentPlayerIndex: over ? undefined : 0 } } } as unknown as Game),
    marked: () => (step(), [...cards].filter(([, { children }]) => children.some((child) => child instanceof Sprite && child.visible)).map(([order]) => order)),
  };
}

test('arrows are above the cards of the latest clue, until the next one or the end', () => {
  const { cards, say, show, marked } = setUp();
  const [first, second] = [clue(red, 1, 2), clue(three, 2, 4)];
  say([]);
  expect(marked()).toEqual([]);
  say([first]);
  expect(marked()).toEqual([1, 2]);
  expect(cards.get(1)!.children[0]!.position.y).toBeGreaterThan(0);
  say([first, second]);
  expect(marked()).toEqual([2, 4]);
  expect(cards.get(2)!.children).toHaveLength(1);
  // Played or discarded.
  cards.delete(4);
  say([first, second]);
  expect(marked()).toEqual([2]);
  say([first, second], true);
  expect(marked()).toEqual([]);
  say([first]);
  show();
  expect(marked()).toEqual([]);
});

test('an old arrow is freed', () => {
  vi.useFakeTimers();
  const { cards, say, show } = setUp();
  say([clue(red, 1)]);
  const freed = vi.fn();
  (cards.get(1)!.children[0] as Sprite).addEventListener('dispose' as never, freed);
  show();
  vi.runAllTimers();
  vi.useRealTimers();
  expect(freed).toHaveBeenCalledOnce();
});

test('an arrow makes room for the one of the pointer', () => {
  const { covered, say, marked } = setUp();
  say([clue(red, 1, 2)]);
  covered.add(1);
  expect(marked()).toEqual([2]);
  covered.clear();
  expect(marked()).toEqual([1, 2]);
});

test('arrows at your own cards are low, and lower still if the stacks have signs', () => {
  const top = (recipe: string) => {
    const { cards, say } = setUp(recipe);
    say([clue(three, 1)]);
    const { position, scale } = cards.get(1)!.children[0]!;
    return position.y + scale.y / 2 - CARD.height / 2;
  };
  expect(top('r-y-g-b-p')).toBeLessThan(0.3);
  for (const recipe of ['r-y-g-b-p-t_updown', 'r-y-g-b-p_sudoku', 'r-y-g-b-p.rev']) expect(top(recipe)).toBeLessThan(0.1);
});
