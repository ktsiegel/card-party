import { getVariantByRecipe, START_CARD_RANK } from '@hanabi-live/game';
import type { Mesh, MeshStandardNodeMaterial, Node, Texture, TextureNode } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { CARD, makeCards } from './cards';

const drawn = vi.hoisted((): unknown[] => []);
// Node has no canvas.
vi.mock('../card-face', () => ({
  WIDTH: 286,
  HEIGHT: 406,
  drawBack: () => drawn.push('back') && { picture: 'back' },
  drawCard(_: unknown, face: { rank: number }, _width: number, danger: boolean) {
    if (face.rank === 3) throw new Error('No picture');
    return drawn.push(face) && { picture: danger ? 'warning' : face };
  },
}));

vi.mock('../clue-marks', () => ({ drawKnown: (_: unknown, known: object) => drawn.push(known) && { picture: known } }));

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
const materialOf = (card: Mesh) => card.material as MeshStandardNodeMaterial;

const variant = getVariantByRecipe('r-y-g-b-ra');
const [red1, rainbow1, rainbow5] = [{ suitIndex: 0, rank: 1 }, { suitIndex: 4, rank: 1 }, { suitIndex: 4, rank: 5 }] as const;

test('a face-down card is the same as any other, whatever it was before', () => {
  const cards = makeCards(variant);
  const [unknown, hidden] = [cards.make(), cards.make(rainbow5)];
  cards.show(hidden);
  const told = ({ name, userData, children }: typeof hidden) => ({ name, userData, children });
  expect(told(hidden)).toEqual(told(unknown));
  expect(hidden.material).toBe(unknown.material);
  expect(hidden.geometry).toBe(unknown.geometry);
});

test('equal cards share one picture, and only one is drawn per frame', async () => {
  const cards = makeCards(variant);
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
  const { geometry } = makeCards(variant).make(red1);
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
  const cards = makeCards(variant);
  for (const face of [{ suitIndex: 9, rank: 1 }, { suitIndex: 0, rank: 9 }]) {
    expect(cards.make(face as never).material).toBe(cards.make().material);
  }
  const upOrDown = makeCards(getVariantByRecipe('r-y-g-b-p-t_updown'));
  expect(upOrDown.make({ suitIndex: 0, rank: START_CARD_RANK }).material).not.toBe(upOrDown.make().material);
  cards.make({ suitIndex: 0, rank: 3 }); // Fails to draw.
  const next = cards.make(red1);
  for (let i = 0; i < 3; i++) await nextFrame();
  expect(error).toHaveBeenCalledOnce();
  expect(texturesIn(materialOf(next).colorNode).map(({ image }) => image)).toContainEqual({ picture: red1 });
});

test('your own cards show what is known about them, and pictures that no card has are freed', async () => {
  const cards = makeCards(variant);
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
  const cards = makeCards(variant);
  const card = cards.make(red1);
  const front = card.material;
  const pictures = () => texturesIn(materialOf(card).colorNode).map(({ image }) => image);
  await nextFrame();
  await nextFrame();
  const known = { suits: { left: [0, 1], gone: [] }, ranks: { left: [1], gone: [] } };
  cards.mark(card, known);
  expect(pictures()).toEqual([{ picture: 'back' }]); // Until its own is drawn. Cards share it, so no front may show on it.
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

test('a warning goes on and off one card, and off once the card is played', async () => {
  const cards = makeCards(variant);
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

test('disposing frees everything, and stops the drawing', async () => {
  const cards = makeCards(variant);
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
