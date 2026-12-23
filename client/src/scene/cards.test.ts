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
  drawCard(_: unknown, face: { rank: number }) {
    if (face.rank === 3) throw new Error('No picture');
    return drawn.push(face) && { picture: face };
  },
}));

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

function textureIn(node: Node | null): Texture {
  let found: Texture | undefined;
  node!.traverse((part) => void ((part as TextureNode).isTextureNode && (found = (part as TextureNode).value)));
  return found!;
}
const front = (card: Mesh) => (card.material as MeshStandardNodeMaterial[])[0]!;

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
  expect(front(second)).toBe(front(first));
  expect(other.geometry).toBe(first.geometry);
  const counts: number[] = [];
  for (let i = 0; i < 6; i++) {
    counts.push(drawn.length);
    await nextFrame();
  }
  expect(counts).toEqual([0, 1, 2, 3, 4, 4]);
  for (const [card, picture] of [[first, red1], [other, rainbow1], [last, rainbow5]] as const) {
    const { colorNode, emissiveNode } = front(card);
    expect(textureIn(emissiveNode)).toBe(textureIn(colorNode));
    expect(textureIn(colorNode).image).toEqual({ picture });
    // Otherwise it never reaches the graphics card, and the card stays black.
    expect(textureIn(colorNode).version).toBeGreaterThan(0);
  }
});

test('the front looks towards +z, and the picture is the right way round on both sides', () => {
  const { geometry } = makeCards(variant).make(red1);
  const { position, normal, uv } = geometry.attributes;
  expect(geometry.groups.map(({ materialIndex }) => materialIndex)).toEqual([0, 1]);
  const [front, rest] = geometry.groups as [(typeof geometry.groups)[0], (typeof geometry.groups)[0]];
  expect(rest.start + rest.count).toBe(position!.count);
  for (let i = 0; i < front.count * 2; i++) {
    const way = i < front.count ? 1 : -1;
    expect(position!.getZ(i)).toBeCloseTo((way * CARD.thickness) / 2);
    expect(Math.sign(normal!.getZ(i))).toBe(way);
    // Seen from its own side, the picture runs from left to right.
    expect(uv!.getX(i)).toBeCloseTo(0.5 + (way * position!.getX(i)) / CARD.width);
    expect(uv!.getY(i)).toBeCloseTo(0.5 + position!.getY(i) / CARD.height);
  }
});

test('a card that nobody can draw shows its back, and the next is still drawn', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const cards = makeCards(variant);
  for (const face of [{ suitIndex: 9, rank: 1 }, { suitIndex: 0, rank: 9 }]) {
    expect(cards.make(face as never).material).toBe(cards.make().material);
  }
  const start = makeCards(getVariantByRecipe('r-y-g-b-p-t_updown')).make({ suitIndex: 0, rank: START_CARD_RANK });
  expect(start.material).toHaveLength(2);
  cards.make({ suitIndex: 0, rank: 3 }); // Fails to draw.
  const next = cards.make(red1);
  for (let i = 0; i < 3; i++) await nextFrame();
  expect(error).toHaveBeenCalledOnce();
  expect(textureIn(front(next).colorNode).image).toEqual({ picture: red1 });
});

test('disposing frees everything, and stops the drawing', async () => {
  const cards = makeCards(variant);
  const card = cards.make(red1);
  const [face, back] = card.material as MeshStandardNodeMaterial[];
  const parts = [card.geometry, ...[face!, back!].flatMap((material) => [material, textureIn(material.colorNode)])];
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
