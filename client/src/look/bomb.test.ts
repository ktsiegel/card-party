import { BoxGeometry, BufferAttribute, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { makeBomb } from './bomb';
import { DECK } from './shared';

function setUp(still = false) {
  const wood = new MeshStandardNodeMaterial();
  const legs = new InstancedMesh(new BoxGeometry(0.2, 0.6, 0.2), wood, 4);
  for (let i = 0; i < 4; i++) legs.setMatrixAt(i, new Matrix4().makeTranslation(i - 1.5, 0.3, 0));
  const top = new CylinderGeometry(3, 3, 0.2);
  top.setAttribute('aPlank', new BufferAttribute(new Float32Array(top.getAttribute('position').count * 4), 4));
  const table = [new Mesh(top, wood), new Mesh(new BoxGeometry(2, 0.6, 1), wood), legs];
  const card = new Mesh(new BoxGeometry(0.6, 0.8, 0.01), wood);
  card.position.set(1, 1.5, 0.5);
  card.updateMatrixWorld();
  const pile = new InstancedMesh(card.geometry, wood, 5);
  pile.count = 3;
  const onExplode = vi.fn();
  const bomb = makeBomb({ table, loose: [new Group().add(card, pile)], animals: () => [], landing: { water: -0.6, deck: DECK, posts: [] }, still: () => still, onExplode });
  bomb.place(2, 1, 0.5, 0.3);
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 30) bomb.update(1 / 30);
    card.updateMatrixWorld();
  };
  return { bomb, table, card, onExplode, run };
}

test.each([false, true])('the third wrong card destroys the table, and starting again restores it (reduced motion: %s)', (still) => {
  const { bomb, table, card, onExplode, run } = setUp(still);
  const before = card.matrixWorld.clone();
  for (let round = 1; round <= 2; round++) {
    bomb.strike();
    bomb.strike();
    run(20);
    expect(bomb.strikes).toBe(2);
    expect(table[0]!.visible).toBe(true);

    bomb.strike();
    run(3);
    bomb.strike();
    run(12);
    expect(bomb.strikes).toBe(3);
    expect(onExplode).toHaveBeenCalledTimes(round);
    expect(table.some((part) => part.visible)).toBe(false);
    expect(card.matrixWorld.equals(before)).toBe(false);
    expect([...bomb.group.children, card].every((part) => part.matrixWorld.elements.every(Number.isFinite))).toBe(true);

    bomb.reset();
    run(5);
    expect(bomb.strikes).toBe(0);
    expect(table.every((part) => part.visible)).toBe(true);
    expect(card.matrixWorld.equals(before)).toBe(true);
  }
}, 60_000);

test('the pieces land in the same place at any frame rate', () => {
  const [slow, fast] = [30, 120].map((rate) => {
    const { bomb, card } = setUp();
    for (let i = 0; i < 3; i++) bomb.strike();
    for (let t = 0; t < 14 * rate; t++) bomb.update(1 / rate);
    return card.matrixWorld;
  });
  expect(slow).toEqual(fast);
}, 60_000);
