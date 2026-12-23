import { getVariantByRecipe } from '@hanabi-live/game';
import type { Mesh, MeshStandardNodeMaterial, Node, TextureNode } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { CARD, makeCards } from './cards';

const drawn = vi.hoisted((): unknown[] => []);
// Node has no canvas.
vi.mock('../card-face', () => ({
  WIDTH: 286,
  HEIGHT: 406,
  drawBack: () => drawn.push('back') && { picture: 'back' },
  drawCard: (_: unknown, face: unknown) => drawn.push(face) && { picture: face },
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

function imageIn(node: Node | null): unknown {
  let image: unknown;
  node!.traverse((part) => (image ??= (part as TextureNode).isTextureNode && (part as TextureNode).value.image));
  return image;
}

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
  const front = (card: Mesh) => (card.material as MeshStandardNodeMaterial[])[0]!;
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
    expect([colorNode, emissiveNode].map(imageIn)).toEqual([{ picture }, { picture }]);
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
