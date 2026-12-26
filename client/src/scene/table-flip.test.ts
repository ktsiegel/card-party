import { Group, InstancedMesh, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, BoxGeometry, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { CARD } from './cards';
import { layoutFor } from './layout';
import { TABLE_TOP } from './setting';
import { type Solid, unflip } from './shared';
import { FLIP, makeTableFlip } from './table-flip';
import { onPile } from './table-pieces';

const layout = layoutFor(1.6, 4);
const animals: Solid[] = layout.players.map(({ x, z }) => ({ x, z, radius: 0.8, bottom: 0, top: 3 }));

/** A table with a rail, two cards in it, a mark on the wood, and a pile of 20. */
function setUp() {
  const { x, z } = layout.table;
  const table = new Mesh(new BoxGeometry(x * 2, TABLE_TOP, z * 2).translate(0, TABLE_TOP / 2, 0));
  const bomb = new Group();
  const cards = new Group();
  const shape = new BoxGeometry(CARD.width, CARD.height, CARD.thickness);
  const hand = [0, 1].map((i) => {
    const card = new Mesh(shape);
    card.position.set(i, TABLE_TOP + 0.6, 2);
    return card;
  });
  const rail = new Mesh(new BoxGeometry(4, 0.1, 0.2));
  rail.position.set(0, TABLE_TOP, 2);
  const mark = new Mesh(new PlaneGeometry(), new MeshBasicNodeMaterial({ transparent: true }));
  const pile = new InstancedMesh(shape, rail.material, 60);
  pile.count = 20;
  for (let i = 0; i < 20; i++) pile.setMatrixAt(i, onPile(layout, i + 1));
  cards.add(...hand, rail, mark, pile);
  const scene = new Group().add(table, bomb, cards);
  const flip = makeTableFlip({ cards, setting: { table: [table], landing: { water: -0.4, deck: { left: -9, right: 9, back: -9, front: 9 }, posts: [] } } }, bomb, () => animals);
  const all = [table, bomb, ...hand, rail, mark, pile];
  const places = () => (scene.updateMatrixWorld(), all.map(({ matrixWorld }) => matrixWorld.toArray().map((each) => +each.toFixed(5))));
  const copies = () => [...pile.instanceMatrix.array];
  /** Where every card is. */
  const cardsNow = () => {
    scene.updateMatrixWorld();
    return [...hand.map(({ matrixWorld }) => matrixWorld.clone()), ...Array.from({ length: 20 }, (_, i) => {
      const place = new Matrix4();
      pile.getMatrixAt(i, place);
      return place;
    })];
  };
  return { table, bomb, rail, mark, flip, places, copies, cardsNow };
}

test.each([0, 1, 2, 3])('the table turns over once, never through the floor or an animal, and all is back in place: %i', (by) => {
  const { table, bomb, mark, flip, places, copies } = setUp();
  const [before, pile] = [places(), copies()];
  flip.start(layout.players[by]!, layout);
  let [upsideDown, highest] = [0, 0];
  const corners = [-1, 1].flatMap((x) => [0, TABLE_TOP].flatMap((y) => [-1, 1].map((z) => new Vector3(x * layout.table.x, y, z * layout.table.z))));
  for (let i = 0; i < 400 && !flip.over; i++) {
    flip.update({ delta: 0.01 });
    places();
    const up = new Vector3(0, 1, 0).transformDirection(table.matrixWorld).y;
    upsideDown = Math.min(upsideDown, up);
    highest = Math.max(highest, table.matrixWorld.elements[13]!);
    for (const corner of corners) {
      const at = corner.clone().applyMatrix4(table.matrixWorld);
      expect(at.y).toBeGreaterThan(-0.05);
      expect(Math.abs(at.z)).toBeLessThan(layout.table.z + 0.45);
    }
    // The grain stays where it was on the wood.
    expect(corners[0]!.clone().applyMatrix4(table.matrixWorld).applyMatrix4(unflip.value).distanceTo(corners[0]!)).toBeLessThan(1e-5);
  }
  expect(upsideDown).toBeLessThan(-0.95);
  expect(highest).toBeGreaterThan(2);
  expect(mark.visible).toBe(false);
  // On its feet again already, with the bomb.
  const now = places();
  now[0]!.forEach((value, i) => expect(value).toBeCloseTo(before[0]![i]!, 4));
  now[1]!.forEach((value, i) => expect(value).toBeCloseTo(before[1]![i]!, 4));
  flip.stop();
  expect(places()).toEqual(before);
  expect(copies()).toEqual(pile);
  expect([mark.visible, bomb.matrixAutoUpdate, flip.running]).toEqual([true, true, false]);
  expect(unflip.value.equals(new Matrix4())).toBe(true);
});

test('cards fly up, come down clear of the animals, and end on the pile', () => {
  const { flip, cardsNow } = setUp();
  flip.start(layout.players[2]!, layout);
  const highest = cardsNow().map(() => 0);
  for (let i = 0; i < FLIP.gather * 100 - 5; i++) {
    flip.update({ delta: 0.01 });
    cardsNow().forEach(({ elements }, j) => (highest[j] = Math.max(highest[j]!, elements[13]!)));
  }
  expect(Math.min(...highest)).toBeGreaterThan(2);
  for (const { elements } of cardsNow()) {
    const [x, y, z] = [elements[12]!, elements[13]!, elements[14]!];
    expect(y).toBeLessThan(0.2);
    for (const animal of animals) expect(Math.hypot(x - animal.x, z - animal.z)).toBeGreaterThan(animal.radius);
  }
  while (!flip.over) flip.update({ delta: 0.01 });
  const { x, z } = layout.pile;
  for (const { elements } of cardsNow()) expect(Math.hypot(elements[12]! - x, elements[14]! - z)).toBeLessThan(0.05);
});
