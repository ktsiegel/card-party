import { BoxGeometry, BufferAttribute, CylinderGeometry, Group, InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial, type Object3D, PlaneGeometry, PointLight, SkinnedMesh, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import { LEVELS } from '../quality';
import type { Frame, Setting } from '../setting';
import { flash } from '../shared';
import { makeBomb, STRIKES } from './bomb';

const SPOT = { x: 3.3, z: 1.6, size: 0.36 };

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ fillText() {} }) }) });
});

function setUp(still = false) {
  const wood = new MeshStandardNodeMaterial();
  const disc = new CylinderGeometry(4, 4, 0.2).translate(0, 0.76, 0);
  disc.setAttribute('aPlank', new BufferAttribute(new Float32Array(disc.getAttribute('position').count * 4), 4));
  const legs = new InstancedMesh(new BoxGeometry(0.2, 0.6, 0.2), wood, 4);
  for (let i = 0; i < 4; i++) legs.setMatrixAt(i, new Matrix4().makeTranslation(i - 1.5, 0.3, 0));
  const table = [new Mesh(disc, wood), new Mesh(new BoxGeometry(2, 0.6, 1).translate(0, 0.3, 0), wood), legs];
  const card = new Mesh(new BoxGeometry(0.6, 0.8, 0.01), wood);
  card.position.set(1, 1.5, 0.5);
  const cards = new Group().add(card);
  const unused = new Group();
  unused.visible = false;
  const setting: Pick<Setting, 'table' | 'landing'> = { table, landing: { water: -0.6, deck: { left: -8, right: 8, back: -6, front: 11 }, posts: [] } };
  const bomb = makeBomb(setting, { loose: [cards, unused], animals: () => [] });
  bomb.place(SPOT);
  const wreck = bomb.group.children.find((child) => child instanceof Group && !child.visible)!;
  const light = bomb.group.children.find((child) => child instanceof PointLight)!;
  let moving = false;
  /** Draws frames for a while, and says how bright the flame was in each. */
  const run = (duration: number): number[] =>
    Array.from({ length: Math.round(duration * 30) }, () => {
      // Without the flicker, which follows the clock.
      const frame: Frame = { seconds: 0, delta: 1 / 30, still, viewport: { width: 390, height: 844, pixelRatio: 2 }, quality: LEVELS.medium };
      moving = bomb.update(frame);
      return light.intensity;
    });
  /** How far the flame is from the middle of the bomb, in radii, or 0 if it is out. */
  const reach = (): number => (light.intensity ? Math.hypot(light.position.x - SPOT.x, light.position.z - SPOT.z) / SPOT.size : 0);
  /** All that shows, but for the smoke. */
  const picture = (): unknown[] => {
    const seen: unknown[] = [];
    bomb.group.traverseVisible((object: Object3D) => {
      const { drawRange } = (object as { geometry?: { drawRange?: object } }).geometry ?? {};
      seen.push([object.visible, object.position.toArray(), object.scale.toArray(), { ...drawRange }]);
    });
    return JSON.parse(JSON.stringify([...seen, light.intensity], (_, value) => (typeof value === 'number' ? +value.toFixed(6) : value)));
  };
  /** Where the pieces are, or nothing while the table is whole. */
  const pieces = (): Vector3[] => {
    const found: Vector3[] = [];
    if (wreck.visible) wreck.traverse((object) => object instanceof SkinnedMesh && found.push(...object.skeleton.bones.map(({ position }) => position.clone())));
    return found;
  };
  const gone = (): boolean => {
    const shown = new Set([...table, cards].map(({ visible }) => visible));
    expect(shown.size).toBe(1);
    return shown.has(false);
  };
  /** Whether the table and the cards on it stand as they were. */
  const whole = (): boolean => {
    expect(gone()).toBe(pieces().length > 0);
    return !gone();
  };
  /** The copies of loose things that are drawn. */
  const strewn = (): Object3D[] => wreck.children.find((child) => child instanceof Group)!.children;
  /** How dark the picture is, from 0 to 1. */
  const dark = (): number => {
    const veil = bomb.group.children.find(({ renderOrder }) => renderOrder === 100)!;
    return veil.visible ? (veil.userData.dark as { value: number }).value : 0;
  };
  /** The number painted on the bomb, or 4 for the question mark. */
  const lives = (): number => {
    let found: number | undefined;
    bomb.group.traverse(({ userData }) => (found ??= (userData.lives as { value: number } | undefined)?.value));
    return found!;
  };
  return { lives, moves: () => moving, setting, bomb, light, run, reach, picture, pieces, gone, whole, dark, table, card, cards, unused, wreck, strewn };
}

test('the pieces are made only after the first picture, and again after the table changes', () => {
  const { bomb, run, whole, strewn } = setUp();
  for (let time = 0; time < 2; time++) {
    run(9 / 30);
    expect(strewn()).toEqual([]);
    run(1 / 30);
    expect(strewn().length).toBeGreaterThan(0);
    run(1);
    expect([strewn(), whole()]).toEqual([[], true]);
    bomb.place({ ...SPOT, x: 3 });
  }
});

test('each wrong card burns the fuse clearly shorter, and the third puts it out', () => {
  const { bomb, run, reach } = setUp();
  run(1);
  let last = reach();
  for (let strikes = 1; strikes <= STRIKES; strikes++) {
    bomb.strike();
    run(0.1);
    // It takes a moment to burn down.
    expect(last - reach()).toBeLessThan(0.3);
    // Until just before the blast, for the third.
    run(1.2);
    expect(bomb.strikes).toBe(strikes);
    expect(last - reach()).toBeGreaterThan(0.4);
    last = reach();
  }
  expect(last).toBe(0);
  bomb.strike();
  expect(bomb.strikes).toBe(STRIKES);
});

test('the bomb says how many lives are left', () => {
  const { bomb, run, lives } = setUp();
  const seen = [];
  for (let strikes = 0; strikes <= STRIKES; strikes++) {
    if (strikes) bomb.strike();
    run(0.1);
    seen.push(lives());
    run(1.2);
  }
  expect(seen).toEqual([3, 2, 1, 0]);
  bomb.show(1);
  run(0.1);
  expect(lives()).toBe(2);
});

test('the bomb gives no number while wrong cards are secret, until they are told', () => {
  const { bomb, run, lives } = setUp();
  bomb.secret = true;
  run(0.1);
  expect(lives()).toBe(4);
  bomb.strike();
  run(0.1);
  expect(lives()).toBe(2);
  bomb.show(0);
  bomb.secret = false;
  run(0.1);
  expect(lives()).toBe(3);
});

test('a second wrong card carries on from where the fuse is, and ends in the same place', () => {
  const { bomb, light, run, picture } = setUp();
  bomb.strike();
  run(0.4);
  const halfway = light.position.clone();
  bomb.strike();
  run(1 / 30);
  expect(light.position.distanceTo(halfway) / SPOT.size).toBeLessThan(0.1);
  run(2);
  const end = picture();
  bomb.show(2);
  run(1 / 30);
  expect(end).toEqual(picture());
});

test('a count that makes no sense shows the nearest that does', () => {
  const { bomb, run } = setUp();
  for (const [count, shown] of [[4, 3], [-1, 0], [1.5, 1], [NaN, 0]] as const) {
    bomb.show(count);
    expect(run(0.1).every(Number.isFinite)).toBe(true);
    expect(bomb.strikes).toBe(shown);
  }
});

test('after a reconnect or a restart, the bomb looks as it did to those who watched', () => {
  for (let strikes = 0; strikes < STRIKES; strikes++) {
    const [watched, back] = [setUp(), setUp()];
    for (let i = 0; i < strikes; i++) {
      watched.bomb.strike();
      watched.run(2);
    }
    watched.run(1);
    back.bomb.show(strikes);
    back.run(0.1);
    expect(back.picture()).toEqual(watched.picture());

    // Even while the fuse is burning, unless that is for this very number.
    if (strikes === 2) continue;
    watched.bomb.show(1);
    watched.bomb.strike();
    watched.run(0.5);
    watched.bomb.show(strikes);
    watched.run(1 / 30);
    expect(watched.picture()).toEqual(back.picture());
  }
});

test('the flame leaps up and smokes as the fuse burns, but not with reduced motion', () => {
  const [normal, calm] = [false, true].map((still) => {
    const { bomb, run } = setUp(still);
    const [steady] = run(1);
    bomb.strike();
    const leap = Math.max(...run(1)) / steady!;
    return { leap, shown: bomb.group.children.filter(({ visible }) => visible).length };
  });
  expect(normal!.leap).toBeGreaterThan(1.5);
  expect(calm!.leap).toBeCloseTo(1);
  expect(calm!.shown).toBe(normal!.shown - 1);
});

test('the third wrong card blows up the table, and starting again brings it back', () => {
  const { bomb, run, whole, pieces, card } = setUp();
  run(1);
  const before = card.matrixWorld.clone();
  for (let round = 0; round < 2; round++) {
    bomb.strike();
    bomb.strike();
    run(3);
    expect([bomb.exploded, whole(), bomb.shake.length()]).toEqual([false, true, 0]);
    bomb.strike();
    run(1.5);
    // It swells first.
    expect([bomb.exploded, whole()]).toEqual([false, true]);
    run(1);
    expect([bomb.exploded, whole()]).toEqual([true, false]);
    // In the air by now, and later down on the dock or in the water.
    expect(Math.max(...pieces().map(({ y }) => y))).toBeGreaterThan(2);
    run(6);
    expect(pieces().length).toBeGreaterThan(5);
    expect(pieces().every(({ y }) => y < 1.5 && y > -1.5)).toBe(true);

    bomb.show(0);
    run(1);
    expect([bomb.exploded, whole()]).toEqual([false, true]);
    expect(card.parent?.visible).toBe(true);
    card.updateMatrixWorld();
    expect(card.matrixWorld.equals(before)).toBe(true);
  }
});

test('the pieces are as far on a slow device, and fly from where the bomb last stood', () => {
  const blow = (slow: boolean, moved = false): Vector3[] => {
    const { bomb, run, pieces } = setUp();
    let now = 0;
    // There is time for only one step of the physics in each frame.
    const clock = slow ? vi.spyOn(performance, 'now').mockImplementation(() => (now += 20)) : undefined;
    for (let i = 0; i < STRIKES; i++) bomb.strike();
    run(1);
    if (moved) bomb.place({ ...SPOT, x: -SPOT.x });
    run(2.5);
    clock?.mockRestore();
    return pieces();
  };
  const usual = blow(false);
  expect(usual.length).toBeGreaterThan(5);
  expect(blow(true)).toEqual(usual);
  expect(blow(false, true)).not.toEqual(usual);
});

test('showing the same number again changes nothing', () => {
  const [once, often] = [setUp(), setUp()];
  for (let strikes = 1; strikes <= STRIKES; strikes++) {
    for (const { bomb } of [once, often]) bomb.strike();
    for (let i = 0; i < 90; i++) {
      once.run(1 / 30);
      often.bomb.show(strikes);
      often.run(1 / 30);
      expect(often.reach()).toBe(once.reach());
    }
  }
  expect(once.pieces().length).toBeGreaterThan(5);
  expect(often.pieces()).toEqual(once.pieces());
});

test('a second wreck is made of what is there then, and nothing is left of the first', () => {
  const { bomb, run, pieces, table, card, cards, unused, wreck, strewn } = setUp();
  cards.scale.setScalar(0.5);
  unused.add(new Mesh(card.geometry, card.material));
  const freed = vi.fn();
  /** Half the width of the tabletop that the pieces are made of. */
  const madeOf = (): number => {
    const top = wreck.children.find((child) => child instanceof SkinnedMesh)!;
    top.geometry.computeBoundingBox();
    return top.geometry.boundingBox!.max.x;
  };
  for (let round = 0; round < 2; round++) {
    bomb.show(STRIKES);
    for (let i = 0; i < 1000 && !pieces().length; i++) run(1 / 30);
    // The card and the bomb's collar.
    expect(strewn().length).toBe(2);
    expect(strewn().some(({ scale }) => scale.x === 0.5)).toBe(true);
    expect(bomb.group.children[0]!.visible).toBe(false);
    for (const copy of strewn()) copy.addEventListener('dispose' as never, freed);
    expect(madeOf()).toBeCloseTo(round ? 8 : 4);
    const lying = pieces();
    bomb.place({ ...SPOT, x: 0 });
    run(0.2);
    expect(pieces()).toEqual(lying);

    bomb.show(0);
    run(0.2);
    expect(freed).toHaveBeenCalledTimes((round + 1) * 2);
    expect(unused.visible).toBe(false);
    // The table grows.
    table[0]!.scale.x = 2;
    bomb.place(SPOT);
    run(0.5);
    // It is broken anew soon, and not at the third wrong card, when there is much else to do.
    expect(madeOf()).toBeCloseTo(8);
  }
});

test('after a reconnect, the table is gone at once, and the same wreck follows', () => {
  const [watched, back] = [setUp(), setUp()];
  for (let i = 0; i < STRIKES; i++) watched.bomb.strike();
  watched.run(12);
  back.bomb.show(STRIKES);
  for (let i = 0; i < 1000 && !back.pieces().length; i++) {
    back.run(1 / 30);
    expect(back.bomb.exploded).toBe(true);
    expect([back.gone(), back.dark(), back.bomb.shake.length()]).toEqual([true, 0, 0]);
  }
  expect(back.pieces()).toEqual(watched.pieces());
  back.run(1);
  expect(back.pieces()).toEqual(watched.pieces());

  // Starting again before the wreck is ready brings everything back too.
  back.bomb.show(0);
  back.run(0.1);
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 20));
  back.bomb.show(STRIKES);
  back.run(1 / 30);
  expect([back.gone(), back.pieces().length]).toEqual([true, 0]);
  clock.mockRestore();
  back.bomb.show(0);
  back.run(0.1);
  expect(back.whole()).toBe(true);
});

test('with reduced motion, nothing shakes or flies: the wreck is just there when the picture comes back', () => {
  const [normal, calm] = [setUp(), setUp(true)];
  for (const { bomb } of [normal, calm]) for (let i = 0; i < STRIKES; i++) bomb.strike();
  let shaken = 0;
  let wreck: Vector3[] = [];
  for (let i = 0; i < 1000 && (!wreck.length || calm.dark()); i++) {
    normal.run(1 / 30);
    calm.run(1 / 30);
    shaken = Math.max(shaken, normal.bomb.shake.length());
    expect(normal.dark()).toBe(0);
    expect(calm.bomb.shake.length()).toBe(0);
    if (!calm.pieces().length) {
      // The change happens in the dark.
      if (calm.gone()) expect(calm.dark()).toBeGreaterThan(0.9);
      continue;
    }
    if (!wreck.length) {
      wreck = calm.pieces();
      expect(calm.dark()).toBeGreaterThan(0.9);
    }
    expect(calm.pieces()).toEqual(wreck);
  }
  expect(shaken).toBeGreaterThan(0.05);
  expect(wreck.length).toBeGreaterThan(5);
});

test('only so many loose things fly, and flat or hidden ones do no harm', () => {
  const { bomb, run, cards, card, strewn } = setUp();
  cards.add(new Mesh(new PlaneGeometry(1, 1), card.material));
  const hidden = card.clone();
  hidden.scale.setScalar(0);
  cards.add(hidden);
  const pile = new InstancedMesh(card.geometry, card.material as MeshStandardNodeMaterial, 500);
  for (let i = 0; i < 500; i++) pile.setMatrixAt(i, new Matrix4().makeTranslation(-3, 0.9 + i * 0.01, 0));
  // Even if the pile comes first, single cards go before it.
  cards.add(pile);
  cards.children.reverse();
  card.add(new Group()); // Such as a clue's marks, which nothing could take off a copy.
  for (let i = 0; i < STRIKES; i++) bomb.strike();
  run(2);
  expect(strewn().filter((copy) => !(copy instanceof InstancedMesh) && copy.visible).length).toBe(2);
  expect(strewn().flatMap((copy) => copy.children)).toEqual([]);
  let flying = 0;
  bomb.group.traverseVisible((object) => {
    if (!(object instanceof InstancedMesh) || object.count !== 500) return;
    for (let i = 0; i < 500; i++) {
      const matrix = new Matrix4();
      object.getMatrixAt(i, matrix);
      expect(matrix.elements.every(Number.isFinite)).toBe(true);
      if (matrix.elements[0] || matrix.elements[1] || matrix.elements[2]) flying++;
    }
  });
  expect(flying).toBeGreaterThan(40);
  expect(flying).toBeLessThan(60);

  const freed = vi.fn();
  const flown = strewn().find((copy) => copy instanceof InstancedMesh) as InstancedMesh;
  flown.instanceMatrix.addEventListener('dispose' as never, freed);
  bomb.show(0);
  expect(freed).toHaveBeenCalled();
});

test('the blast lights everything up once and fades, but not with reduced motion', () => {
  /** How bright it is on the table and, from the flash, on the lake. */
  const glare = (still: boolean): [light: number, flash: number][] => {
    const { bomb, run } = setUp(still);
    for (let i = 0; i < STRIKES; i++) bomb.strike();
    run(1.7);
    return Array.from({ length: 60 }, () => {
      // As the fireworks do before the bomb's turn.
      flash.color.value.setRGB(0, 0, 0);
      const [light] = run(1 / 30);
      return [light!, flash.color.value.r];
    });
  };
  const [normal, calm] = [glare(false), glare(true)];
  for (const [which, least] of [[0, 30], [1, 0.4]] as const) {
    const levels = normal.map((each) => each[which]);
    const brightest = levels.indexOf(Math.max(...levels));
    expect(levels[brightest]).toBeGreaterThan(least);
    // Bright within a few frames, and dimmer in each one after that.
    expect(brightest).toBeLessThan(5);
    levels.slice(brightest + 1).forEach((level, i) => expect(level).toBeLessThan(levels[brightest + i]!));
    expect(Math.max(...calm.map((each) => each[which]))).toBe(0);
  }
});

test('the fire burns with the blast, with dust and splashes from what lands, and goes out', () => {
  const { bomb, run, wreck } = setUp();
  const swarms = (): Mesh<InstancedBufferGeometry>[] => {
    const found: Mesh<InstancedBufferGeometry>[] = [];
    wreck.traverseVisible((object) => object instanceof Mesh && object.geometry instanceof InstancedBufferGeometry && found.push(object as Mesh<InstancedBufferGeometry>));
    return found;
  };
  for (let i = 0; i < STRIKES; i++) bomb.strike();
  run(6);
  // Dust is the palest smoke, and only what lands gives rise to it, to rings and to drops.
  const [ripples, drops, puffs, sparks] = swarms().map(({ geometry }) => {
    const [move, look] = [geometry.getAttribute('aMove'), geometry.getAttribute('aLook')];
    const alive = Array.from({ length: geometry.instanceCount }, (_, i) => i).filter((i) => move.getW(i) > 0);
    return { all: alive.length, dust: alive.filter((i) => look.getZ(i) > 1).length };
  });
  for (const count of [ripples!.all, drops!.all, puffs!.dust, sparks!.all]) expect(count).toBeGreaterThan(0);
  expect(puffs!.all).toBeGreaterThan(puffs!.dust);
  // It goes out, though everything has long come to rest.
  run(6);
  expect(swarms()).toEqual([]);
});

test('in another setting, it blows up the table there', () => {
  const { setting, bomb, run, table, pieces, wreck } = setUp();
  run(1);
  const old = table[0]!;
  const other = new Mesh(old.geometry, old.material);
  setting.table = [other];
  run(1);
  expect([old.visible, other.visible]).toEqual([true, true]);
  for (let i = 0; i < STRIKES; i++) bomb.strike();
  run(3);
  expect([bomb.exploded, old.visible, other.visible]).toEqual([true, true, false]);
  const wrecks = () => bomb.group.children.filter((child) => child.getObjectByProperty('isSkinnedMesh', true));
  const [there, ...rest] = wrecks();
  expect([there!.visible, there === wreck, rest.length]).toEqual([true, false, 0]);

  // Back to the first, for a new game.
  setting.table = table;
  bomb.show(0);
  run(0.2);
  expect([old.visible, other.visible, pieces().length]).toEqual([true, true, 0]);
  expect(wrecks()).toEqual([wreck]);
  for (let i = 0; i < STRIKES; i++) bomb.strike();
  run(3);
  expect([old.visible, other.visible]).toEqual([false, true]);
  expect(pieces().length).toBeGreaterThan(5);
});

test('the pieces get their shaders ready without a gap in the picture', () => {
  const { bomb, run, table, card, cards, pieces, wreck } = setUp();
  run(10 / 30);
  expect(pieces().length).toBeGreaterThan(0);
  expect(wreck.scale.x).toBeLessThan(0.001);
  expect([...table, card, cards].every(({ visible }) => visible)).toBe(true);
  // One more is drawn in each frame, so that no frame has to wait for them all.
  const drawn = (): number => {
    let count = 0;
    wreck.traverseVisible((object) => void (object instanceof Mesh && count++));
    return count;
  };
  const counts = Array.from({ length: 30 }, () => (run(1 / 30), drawn()));
  const most = Math.max(...counts);
  expect(most).toBeGreaterThan(5);
  expect(counts.slice(0, most)).toEqual(counts.slice(0, most).map((_, i) => i + 1));
  expect([counts.at(-1), pieces()]).toEqual([0, []]);
  // At the blast, all of them show.
  bomb.show(STRIKES);
  for (let i = 0; i < 1000 && !pieces().length; i++) run(1 / 30);
  expect(drawn()).toBeGreaterThan(5);
});

test('the bomb asks for smooth frames while the fuse burns down and while the wreck still moves', () => {
  const { bomb, run, moves } = setUp();
  run(5);
  expect(moves()).toBe(false);
  for (const until of [STRIKES - 1, STRIKES]) {
    while (bomb.strikes < until) bomb.strike();
    run(1);
    expect(moves()).toBe(true);
    if (until === STRIKES) {
      run(6);
      expect(moves()).toBe(true);
    }
    run(10);
    expect(moves()).toBe(false);
  }
});
