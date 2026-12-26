import { getVariantByRecipe, START_CARD_RANK } from '@hanabi-live/game';
import { type InstancedMesh, type Mesh, type MeshStandardNodeMaterial, type Node, Scene, type Texture, type TextureNode } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { ON_SHEET } from './card-sheets';
import { CARD, type Cards, makeCards } from './cards';

const drawn = vi.hoisted((): unknown[] => []);
// Node has no canvas.
vi.mock('../card-face', () => ({
  WIDTH: 286,
  HEIGHT: 406,
  dim: ({ picture }: { picture: object }) => ({ picture: 'dimmed', of: picture }),
  drawBack: () => drawn.push('back') && gray({ picture: 'back' }, 9),
  drawCard(_: unknown, face: { suitIndex: number; rank: number }, _width: number, danger: boolean) {
    if (face.rank === 3) throw new Error('No picture');
    return drawn.push(face) && gray({ picture: danger ? 'warning' : face }, face.suitIndex * 10 + face.rank + (danger ? 100 : 0));
  },
}));

vi.mock('../clue-marks', () => ({ drawKnown: (_: unknown, known: object) => drawn.push(known) && { picture: known } }));

/** A canvas filled with one gray, from which the sheets copy. */
const gray = <T extends object>(picture: T, value: number): T => Object.defineProperty(picture, 'getContext', { value: () => ({ getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4).fill(value) }) }) });

let frames: (() => void)[] = [];
/** Runs a frame, and all that waits for it. */
async function nextFrame(): Promise<void> {
  await new Promise((done) => setTimeout(done));
  frames.splice(0).forEach((frame) => frame());
  await new Promise((done) => setTimeout(done));
}
beforeEach(() => {
  drawn.length = 0;
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame));
});

/** The pictures that a material shows: the back, and then the front if there is one. */
function texturesIn(node: Node | null): Texture[] {
  const found = new Set<Texture>();
  node!.traverse((part) => void ((part as TextureNode).isTextureNode && found.add((part as TextureNode).value)));
  return [...found];
}
/** So that each card has its own picture, as when there is no room left. */
const ALONE = { fronts: 0, backs: 0 };
const materialOf = (card: Mesh) => card.material as MeshStandardNodeMaterial;

const variant = getVariantByRecipe('r-y-g-b-ra');
const [red1, rainbow1, rainbow5] = [{ suitIndex: 0, rank: 1 }, { suitIndex: 4, rank: 1 }, { suitIndex: 4, rank: 5 }] as const;

test('a face-down card is the same as any other, whatever it was before', () => {
  const cards = makeCards(variant, ALONE);
  const [unknown, hidden] = [cards.make(), cards.make(rainbow5)];
  cards.show(hidden);
  const told = ({ name, userData, children }: typeof hidden) => ({ name, userData, children });
  expect(told(hidden)).toEqual(told(unknown));
  expect(hidden.material).toBe(unknown.material);
  expect(hidden.geometry).toBe(unknown.geometry);
});

test('equal cards share one picture, and only one is drawn per frame', async () => {
  const cards = makeCards(variant, ALONE);
  const [first, second, other, last] = [red1, { ...red1 }, rainbow1, rainbow5].map((face) => cards.make(face)) as [Mesh, Mesh, Mesh, Mesh];
  expect(second.material).toBe(first.material);
  expect(other.geometry).toBe(first.geometry);
  const counts: number[] = [];
  for (let i = 0; i < 6; i++) {
    counts.push(drawn.length);
    await nextFrame();
  }
  expect(counts).toEqual([0, 1, 2, 3, 4, 4]);
  for (const [card, picture] of [[first, red1], [other, rainbow1], [last, rainbow5]] as const) {
    const { colorNode, emissiveNode } = materialOf(card);
    const pictures = texturesIn(colorNode);
    expect(texturesIn(emissiveNode)).toEqual(pictures);
    expect(pictures.map(({ image }) => image)).toEqual([{ picture: 'back' }, { picture }]);
    // Otherwise it never reaches the graphics card, and the card stays black.
    for (const { version } of pictures) expect(version).toBeGreaterThan(0);
  }
});

test('the front looks towards +z, and the picture is the right way round on both sides', () => {
  const { geometry } = makeCards(variant, ALONE).make(red1);
  const { position, normal, uv, aFront } = geometry.attributes;
  expect(geometry.groups).toEqual([]); // One draw call.
  const sides = { front: 0, back: 0 };
  for (let i = 0; i < position!.count; i++) {
    const isFront = aFront!.getX(i) === 1;
    // The rest is the edge, which is all one color.
    if (!isFront && uv!.getX(i) === uv!.getX(position!.count - 1)) continue;
    sides[isFront ? 'front' : 'back']++;
    const way = isFront ? 1 : -1;
    expect(position!.getZ(i)).toBeCloseTo((way * CARD.thickness) / 2);
    expect(Math.sign(normal!.getZ(i))).toBe(way);
    // Seen from its own side, the picture runs from left to right.
    expect(uv!.getX(i)).toBeCloseTo(0.5 + (way * position!.getX(i)) / CARD.width);
    expect(uv!.getY(i)).toBeCloseTo(0.5 + position!.getY(i) / CARD.height);
  }
  expect(sides.front).toBeGreaterThan(0);
  expect(sides.back).toBe(sides.front);
});

test('a card that nobody can draw shows its back, and the next is still drawn', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const cards = makeCards(variant, ALONE);
  for (const face of [{ suitIndex: 9, rank: 1 }, { suitIndex: 0, rank: 9 }]) {
    expect(cards.make(face as never).material).toBe(cards.make().material);
  }
  const upOrDown = makeCards(getVariantByRecipe('r-y-g-b-p-t_updown'), ALONE);
  expect(upOrDown.make({ suitIndex: 0, rank: START_CARD_RANK }).material).not.toBe(upOrDown.make().material);
  cards.make({ suitIndex: 0, rank: 3 }); // Fails to draw.
  const next = cards.make(red1);
  for (let i = 0; i < 3; i++) await nextFrame();
  expect(error).toHaveBeenCalledOnce();
  expect(texturesIn(materialOf(next).colorNode).map(({ image }) => image)).toContainEqual({ picture: red1 });
});

test('your own cards show what is known about them, and pictures that no card has are freed', async () => {
  const cards = makeCards(variant, ALONE);
  const [first, second, gone] = [cards.make(), cards.make(), cards.make()] as const;
  const plain = first.material;
  const known = (...left: number[]) => ({ suits: { left, gone: [] }, ranks: { left: [1, 2], gone: [3] } });
  for (const card of [first, second, gone]) cards.mark(card, known(0, 1));
  await nextFrame();
  await nextFrame();
  const before = materialOf(first);
  expect(before).not.toBe(plain);
  expect([second.material, gone.material]).toEqual([before, before]);
  let freed = 0;
  for (const part of [before, ...texturesIn(before.colorNode)]) part.addEventListener('dispose', () => freed++);

  cards.mark(first, known(1));
  const pictureOf = (card: Mesh) => texturesIn(materialOf(card).colorNode).map(({ image }) => image);
  expect(pictureOf(first)).toEqual([{ picture: known(0, 1) }]); // Until its own is drawn.
  await nextFrame();
  expect(pictureOf(first)).toEqual([{ picture: known(1) }]);
  cards.show(second, red1);
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  gone.dispatchEvent({ type: 'dispose' } as never); // As `retire` does.
  expect(freed).toBe(0); // The next pictures still need its shaders.
  vi.runAllTimers();
  vi.useRealTimers();
  expect(freed).toBe(2);

  // Before the fronts of others, and not at all if it changes again first.
  cards.make(rainbow1);
  drawn.length = 0;
  cards.mark(first, known(2));
  cards.mark(first, known(3));
  await nextFrame();
  expect(drawn).toEqual([known(3)]);
  cards.show(first);
  expect(first.material).toBe(plain);
});

test('a teammate’s card can show what they know, and then its front again', async () => {
  const cards = makeCards(variant, ALONE);
  const card = cards.make(red1);
  const front = card.material;
  const pictures = () => texturesIn(materialOf(card).colorNode).map(({ image }) => image);
  await nextFrame();
  await nextFrame();
  const known = { suits: { left: [0, 1], gone: [] }, ranks: { left: [1], gone: [] } };
  cards.mark(card, known);
  expect(card.material).toBe(front); // Until the other is drawn. A back in between would flash.
  await nextFrame();
  expect(pictures()).toEqual([{ picture: known }]);
  const freed = vi.fn();
  materialOf(card).addEventListener('dispose', freed);
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  cards.warn(card, red1, false);
  vi.runAllTimers();
  vi.useRealTimers();
  expect(card.material).toBe(front);
  expect(freed).toHaveBeenCalledOnce();
});

test('a teammate’s whole hand turns over at once, and not at all if it is let go before', async () => {
  const cards = makeCards(variant, ALONE);
  const hand = [red1, rainbow1, rainbow5].map((face) => cards.make(face));
  for (let i = 0; i < 4; i++) await nextFrame();
  const fronts = hand.map(({ material }) => material);
  const known = (...left: number[]) => ({ suits: { left, gone: [] }, ranks: { left: [1], gone: [] } });
  const hold = () => hand.forEach((card, i) => cards.mark(card, known(i && 1))); // The last two look the same.
  const turned = () => hand.map(({ material }, i) => material !== fronts[i]);
  hold();
  await nextFrame();
  expect(turned()).toEqual([false, false, false]);
  await nextFrame();
  expect(turned()).toEqual([true, true, true]);
  expect(hand[2]!.material).toBe(hand[1]!.material);

  const letGo = () => hand.forEach((card, i) => cards.warn(card, [red1, rainbow1, rainbow5][i]!, false));
  letGo();
  hold();
  await nextFrame();
  letGo();
  await nextFrame();
  await nextFrame();
  expect(turned()).toEqual([false, false, false]);

  // Pictures that are there already, as on your own cards, need no wait.
  const yours = [0, 1].map((suit) => [cards.make(), known(suit)] as const);
  for (const [card, about] of yours) cards.mark(card, about);
  await nextFrame();
  await nextFrame();
  hold();
  await new Promise((done) => setTimeout(done));
  expect(turned()).toEqual([true, true, true]);
});

test('a warning goes on and off one card, and off once the card is played', async () => {
  const cards = makeCards(variant, ALONE);
  const [card, equal] = [cards.make(red1), cards.make(red1)] as const;
  const plain = card.material;
  const pictures = () => texturesIn(materialOf(card).colorNode).map(({ image }) => image);
  await nextFrame();
  await nextFrame();
  cards.warn(card, red1, true);
  expect(pictures()).toEqual([{ picture: 'back' }, { picture: red1 }]); // Until its own is drawn.
  await nextFrame();
  expect(pictures()).toEqual([{ picture: 'back' }, { picture: 'warning' }]);
  expect(equal.material).toBe(plain);
  cards.warn(card, red1, false);
  expect(card.material).toBe(plain);
  cards.warn(card, red1, true);
  cards.show(card, red1);
  expect(card.material).toBe(plain);
});

test('a card whose like has been played is dimmed, until it leaves the hand', async () => {
  const cards = makeCards(variant, ALONE);
  const [card, equal] = [cards.make(red1), cards.make(red1)] as const;
  const plain = card.material;
  const pictures = () => texturesIn(materialOf(card).colorNode).map(({ image }) => image);
  await nextFrame();
  await nextFrame();
  cards.warn(card, red1, false, true);
  expect(pictures()).toEqual([{ picture: 'back' }, { picture: red1 }]); // Until its own is drawn.
  await nextFrame();
  expect(pictures()).toEqual([{ picture: 'back' }, { picture: 'dimmed', of: red1 }]);
  expect(equal.material).toBe(plain); // As the one on the stack.
  cards.show(card, red1);
  expect(card.material).toBe(plain);
});

test('disposing frees everything, and stops the drawing', async () => {
  const cards = makeCards(variant, ALONE);
  const [card, unknown] = [cards.make(red1), cards.make()];
  const parts = [card.geometry, materialOf(card), materialOf(unknown), ...texturesIn(materialOf(card).colorNode)];
  const freed: unknown[] = [];
  for (const part of parts) part.addEventListener('dispose', () => freed.push(part));
  await nextFrame();
  cards.dispose();
  expect(freed).toHaveLength(5);
  expect(new Set(freed)).toEqual(new Set(parts));
  await nextFrame();
  await nextFrame();
  expect(drawn).toEqual(['back']);
});

/** What the first sheet, of fronts, draws in a frame: where each card is, and the gray of its picture. */
function drawnBy(scene: Scene, cards: Cards): [x: number, gray: number][] {
  scene.updateMatrixWorld();
  const mesh = cards.together.children[0] as InstancedMesh;
  const { data, width, height } = (texturesIn((mesh.material as MeshStandardNodeMaterial).colorNode).at(-1) as Texture<{ data: Uint8Array; width: number; height: number }>).image;
  return Array.from({ length: mesh.count }, (_, i) => [
    mesh.instanceMatrix.array[i * 16 + 12]!,
    data[mesh.geometry.getAttribute('aLayer').getX(i) * width * height * 4]!,
  ]);
}

test('cards with a front are drawn together, where they are, until they leave', async () => {
  const cards = makeCards(variant);
  const scene = new Scene().add(cards.together);
  const [first, same, other] = [red1, red1, rainbow5].map((face) => cards.make(face)) as [Mesh, Mesh, Mesh];
  [first, same, other].forEach((card, i) => card.position.setX(i + 1));
  scene.add(first, same, other);
  for (let i = 0; i < 4; i++) await nextFrame();
  expect(drawnBy(scene, cards)).toEqual([[1, 1], [2, 1], [3, 45]]);
  expect(first.layers.mask).toBe(1 << ON_SHEET); // Not by itself as well.

  same.visible = false;
  first.position.setX(7);
  cards.warn(other, rainbow5, true);
  expect(drawnBy(scene, cards)).toEqual([[7, 1], [3, 45]]); // The usual picture, until the one with the warning is drawn.
  await nextFrame();
  expect(drawnBy(scene, cards)).toEqual([[7, 1], [3, 145]]);

  // The bomb blows up copies.
  first.removeFromParent();
  const copy = first.clone();
  copy.position.setX(9);
  scene.add(copy);
  expect(drawnBy(scene, cards)).toEqual([[3, 145], [9, 1]]);
  cards.show(other); // Face down, it has the same back as the rest of the deck.
  expect(other.layers.isEnabled(ON_SHEET)).toBe(false);
  expect(drawnBy(scene, cards)).toEqual([[9, 1]]);
});

test('a front that no card has makes room for another, and a card without room is drawn by itself', async () => {
  const cards = makeCards(variant, { fronts: 2, backs: 0 });
  const scene = new Scene().add(cards.together);
  const [first, second, third] = [red1, rainbow1, rainbow5].map((face) => cards.make(face)) as [Mesh, Mesh, Mesh];
  scene.add(first, second, third);
  for (let i = 0; i < 5; i++) await nextFrame();
  expect(drawnBy(scene, cards).map(([, value]) => value)).toEqual([1, 41]);
  expect(third.layers.isEnabled(ON_SHEET)).toBe(false);
  expect(texturesIn(materialOf(third).colorNode).map(({ image }) => image)).toContainEqual({ picture: rainbow5 });

  first.removeFromParent();
  const next = cards.make({ suitIndex: 1, rank: 2 });
  scene.add(next);
  expect(next.layers.isEnabled(ON_SHEET)).toBe(true);
  expect(drawnBy(scene, cards).map(([, value]) => value)).toEqual([41, 0]); // Dark, not the picture that was there before.
  await nextFrame();
  expect(drawnBy(scene, cards).map(([, value]) => value)).toEqual([41, 12]);
});
