import { Group, type Matrix4, Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { setViewingAngle } from '../viewing-angle';
import type { Viewport } from '../viewport';
import { CARD } from './cards';
import type { GameScene } from './scene';
import { type Arrangement, type Frame, TABLE_TOP } from './setting';
import { makeTableView } from './table-view';

const SCREENS: Record<string, [width: number, height: number]> = {
  laptop: [1280, 800],
  'iPhone 15': [393, 852],
  "iPhone 15 with Safari's bars": [393, 659],
  'iPhone 15 on its side': [852, 393],
  "iPhone 15 on its side with Safari's bars": [734, 343],
};
const GAMES = [[2, 5], [3, 5], [4, 4], [5, 4]] as const;

/** Runs a table's step without drawing anything. */
function start(width: number, height: number) {
  const camera = new PerspectiveCamera();
  const arranged: Arrangement[] = [];
  /** What the camera saw when the setting was arranged, which decides where the moon goes. */
  const views: Matrix4[] = [];
  let step: (frame: Frame) => void;
  const setting = { group: new Group(), arrange(arrangement: Arrangement) {
      arranged.push(arrangement);
      views.push(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
    },
  };
  const table = makeTableView({ camera, setting, onFrame: (added: typeof step) => (step = added) } as unknown as GameScene);
  let viewport: Viewport;
  const resize = (width: number, height: number) => (viewport = { width, height, pixelRatio: 1 });
  const frame = (seconds = 0, still = false): void => {
    camera.aspect = viewport.width / viewport.height;
    step({ viewport, seconds, still } as Frame);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };
  resize(width, height);
  return { setting, camera, table, arranged, views, resize, frame };
}

/** Finds an upright or flat rectangle in the picture, in pixels, from the point at the middle of its lower or nearest edge. */
function corners(camera: PerspectiveCamera, [width, height]: readonly [number, number], place: Object3D, wide: number, tall: number): Vector3[] {
  const parent = new Group();
  parent.add(place);
  parent.updateMatrixWorld(true);
  return [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([x, y]) => {
    const { x: across, y: up, z } = place.localToWorld(new Vector3((x! * wide) / 2, y! * tall, 0)).project(camera);
    return new Vector3(((across + 1) / 2) * width, ((1 - up) / 2) * height, z);
  });
}
function standing({ x, z, turn }: { x: number; z: number; turn: number }, lean = 0): Object3D {
  const place = new Object3D();
  place.position.set(x, TABLE_TOP + 0.1, z);
  place.rotation.set(-lean, turn, 0, 'YXZ');
  return place;
}
function lying(x: number, z: number, deep: number): Object3D {
  const place = new Object3D();
  place.position.set(x, TABLE_TOP, z + deep / 2);
  place.rotation.x = -Math.PI / 2;
  return place;
}

/** True if no straight line runs between two shapes without dents. */
function overlap(a: Vector3[], b: Vector3[]): boolean {
  return [a, b].every((shape) =>
    shape.every((from, i) => {
      const to = shape[(i + 1) % shape.length]!;
      const along = (points: Vector3[]) => points.map(({ x, y }) => (x - from.x) * (to.y - from.y) - (y - from.y) * (to.x - from.x));
      const [ours, theirs] = [along(a), along(b)];
      return Math.max(...ours) > Math.min(...theirs) && Math.max(...theirs) > Math.min(...ours);
    }),
  );
}

for (const [name, screen] of Object.entries(SCREENS)) {
  test.each(GAMES)(`${name}: with %i players, every card can be seen`, (players, cards) => {
    const { camera, table, frame } = start(...screen);
    table.show(players);
    frame();
    const { card, lean, hands, stacks, pile, bomb } = table.layout;
    expect(hands).toHaveLength(players);
    const [width, height] = [((cards - 1) * 0.9 + CARD.width) * card, CARD.height * card];
    const seen: Record<string, Vector3[]> = {
      stacks: corners(camera, screen, lying(0, stacks, height * 1.25), (4 * 1.09 + CARD.width * 1.25) * card, height * 1.25),
      pile: corners(camera, screen, lying(pile.x, pile.z, height), CARD.width * card, height),
      bomb: corners(camera, screen, standing({ ...bomb, turn: 0 }), bomb.size * 2, bomb.size * 2),
    };
    hands.forEach((hand, i) => (seen[`hand ${i}`] = corners(camera, screen, standing(hand, lean), width, height)));
    for (const [i] of hands.entries()) {
      const [left, right] = seen[`hand ${i}`]!;
      const pixels = Math.hypot(right!.x - left!.x, right!.y - left!.y) * ((CARD.width * card) / width);
      expect(pixels, `a card of hand ${i} is wide enough to read`).toBeGreaterThan(name === 'laptop' ? 45 : 19);
    }
    for (const [what, points] of Object.entries(seen)) {
      for (const { x, y } of points) {
        expect(x > 0 && x < screen[0] && y > 0 && y < screen[1], `${what} is in the picture`).toBe(true);
      }
      for (const [other, others] of Object.entries(seen)) {
        if (what < other) expect(overlap(points, others), `${what} and ${other} overlap`).toBe(false);
      }
    }
  });
}

test.each([[1280, 800], [393, 852]])('hands go round the table clockwise, look at its middle, and have their players behind them, at %i by %i', (width, height) => {
  for (const [players] of GAMES) {
    const { table, frame } = start(width, height);
    table.show(players);
    frame();
    const [yours, ...others] = table.layout.hands;
    expect(yours!.z).toBeGreaterThan(0);
    // From your left, over the far side, to your right.
    const across = others.map(({ x }) => x);
    expect(across).toEqual(across.toSorted((a, b) => a - b));
    others.forEach(({ x, z, turn }, i) => {
      const ahead = new Vector3(Math.sin(turn), 0, Math.cos(turn));
      expect(ahead.dot(new Vector3(-x, 0, -z).normalize())).toBeGreaterThan(0.7);
      const player = table.layout.players[i + 1]!;
      expect(new Vector3(x - player.x, 0, z - player.z).normalize().dot(ahead)).toBeCloseTo(1);
    });
  }
});

test('the pile and the bomb are on the table', () => {
  for (const [width, height] of [[1280, 800], [393, 852]] as const) {
    for (const [players] of GAMES) {
      const { table, frame } = start(width, height);
      table.show(players);
      frame();
      const { table: half, card, pile, bomb } = table.layout;
      const rim = (x: number, z: number) => (x / half.x) ** 2 + (z / half.z) ** 2;
      expect(rim(Math.abs(pile.x) + (CARD.width * card) / 2, Math.abs(pile.z))).toBeLessThan(1);
      expect(rim(bomb.x + bomb.size, bomb.z)).toBeLessThan(1);
    }
  }
});

test('refuses to lay the table for a number of players that there is no table for', () => {
  const { table, frame } = start(1280, 800);
  const before = table.layout;
  for (const players of [1, 6, NaN]) expect(() => table.show(players)).toThrow(RangeError);
  frame();
  expect(table.layout.hands).toHaveLength(before.hands.length);
});

test('the layout is another object only when the screen or the number of players changes', () => {
  const { table, arranged, resize, frame } = start(1280, 800);
  frame();
  const wide = table.layout;
  frame(1);
  expect(table.layout).toBe(wide);
  expect(arranged).toHaveLength(1);

  // The same table, for a new size, new panels or a new `sky`.
  resize(1200, 800);
  frame();
  table.show(4);
  frame();
  expect(table.layout).toBe(wide);
  expect(arranged).toHaveLength(3);

  resize(393, 852);
  frame();
  const narrow = table.layout;
  expect(narrow).not.toBe(wide);
  table.show(5, { panels: [{ left: 0, right: 9, top: 0, bottom: 9 }] });
  expect(table.layout.hands).toHaveLength(5);
  frame();
  expect(table.layout).not.toBe(narrow);
  const { table: size, pile, bomb } = table.layout;
  expect(arranged.at(-1)).toEqual({ table: size, lying: [expect.objectContaining(pile), { x: bomb.x, z: bomb.z, across: bomb.size, deep: bomb.size }], viewport: { width: 393, height: 852, pixelRatio: 1 }, panels: [{ left: 0, right: 9, top: 0, bottom: 9 }] });
});

test('a computer looks down on the table from higher up than a phone on its side or the lobby', () => {
  const steepness = (width: number, height: number, floating?: Arrangement['floating']) => {
    const { table, frame } = start(width, height);
    table.show(4, { floating });
    frame(0, true);
    const { camera: { y, z }, lean } = table.layout;
    return { down: Math.atan((y - TABLE_TOP) / z), lean };
  };
  const [computer, phone, lobby] = [steepness(1280, 800), steepness(852, 393), steepness(1280, 800, [{ left: 0, right: 90, top: 470, bottom: 500 }])];
  expect(lobby).toEqual(phone);
  expect(phone.lean).toBe(0);
  // Cards in hands lean back by as much, so they look as tall as before.
  expect(computer.down - phone.down).toBeCloseTo(computer.lean, 2);
  setViewingAngle('low');
  expect(steepness(1280, 800)).toEqual(phone);
  setViewingAngle('high');
  expect(steepness(1280, 800)).toEqual(computer);
});

test('on a narrow screen, there is room for something above the lake', () => {
  const { camera, table, frame } = start(393, 852);
  const tableTop = () => new Vector3(0, TABLE_TOP, 0).project(camera).y;
  frame();
  const usual = tableTop();
  table.show(4, { sky: 4.2 });
  frame();
  expect(tableTop()).toBeLessThan(usual - 0.2);

  const wide = start(1280, 800);
  wide.table.show(4, { sky: 4.2 });
  wide.frame(0, true);
  wide.table.show(4);
  wide.frame(0, true);
  expect(wide.views[0]).toEqual(wide.views[1]);
});

test('the far edge of the table comes where the lobby needs it, in windows of any shape', () => {
  for (const [width, height, edge] of [[1440, 900, 566], [1024, 768, 470], [768, 1024, 520], [390, 844, 250], [320, 568, 216], [852, 393, 170], [667, 320, 165]] as const) {
    const { camera, table, frame } = start(width, height);
    table.show(4, { sky: 4.2, floating: [{ left: 0, right: 90, top: edge - 30, bottom: edge }] });
    frame(0, true);
    const { y: at } = new Vector3(0, TABLE_TOP, -table.layout.table.z).project(camera);
    expect(((1 - at) / 2) * height, `${width} by ${height}`).toBeCloseTo(edge);
    // As usual again once the game starts.
    table.show(4);
    frame(0, true);
    const { y, z, aim } = table.layout.camera;
    expect(camera.getWorldDirection(new Vector3()).angleTo(new Vector3(0, aim - y, -4 - z))).toBeCloseTo(0);
  }
});

test('the camera drifts a little around where it rests, and not with reduced motion', () => {
  const { camera, table, frame } = start(1280, 800);
  const places = Array.from({ length: 600 }, (_, seconds) => {
    frame(seconds);
    return camera.position.clone();
  });
  const { y, z } = table.layout.camera;
  const rest = new Vector3(0, y, z);
  const across = places.map(({ x }) => x);
  const up = places.map((place) => place.y - y);
  for (const [values, reach] of [[across, 0.22], [up, 0.07]] as const) {
    expect(Math.min(...values)).toBeCloseTo(-reach, 2);
    expect(Math.max(...values)).toBeCloseTo(reach, 2);
  }
  frame(9, true);
  expect(camera.position).toEqual(rest);
});

test('the moon is placed for the camera at rest, whenever that is', () => {
  const at = (seconds: number, still = false) => {
    const { views, frame } = start(1280, 800);
    frame(seconds, still);
    return views;
  };
  const [still] = at(0, true);
  for (const seconds of [0, 14, 20, 43]) expect(at(seconds)).toEqual([still]);
});

/** Where a point of the scene is on the page. */
function onPage(camera: PerspectiveCamera, place: Vector3, [width, height]: readonly [number, number]) {
  const { x, y } = place.clone().project(camera);
  return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
}

for (const [name, screen] of Object.entries(SCREENS)) {
  test.each(GAMES)(`${name}: with %i players, whatever is between two fingers stays there`, (players, cards) => {
    const { camera, table, frame } = start(...screen);
    table.show(players);
    frame(0, true);
    const { card, hands } = table.layout;
    for (const hand of hands) {
      for (const end of [-1, 0, 1]) {
        const place = standing(hand).position.add(new Vector3(((end * (cards - 1) * 0.9 * card) / 2), 0.6 * card, 0).applyAxisAngle(new Vector3(0, 1, 0), hand.turn));
        const at = onPage(camera, place, screen);
        for (const zoom of [1.3, 2, 4]) {
          table.look(zoom / table.zoom, at, at);
          frame(0, true);
          expect(table.zoom).toBeCloseTo(zoom);
          const now = onPage(camera, place, screen);
          expect(Math.hypot(now.x - at.x, now.y - at.y)).toBeLessThan(0.01);
        }
        table.look(0, at, at);
        frame(0, true);
      }
    }
  });

  test(`${name}: zoomed in, the picture follows a finger, but never leaves the table`, () => {
    const { camera, table, frame } = start(...screen);
    const [width, height] = screen;
    table.show(5);
    frame(0, true);
    const middle = { x: width / 2, y: height / 2 };
    const place = new Vector3(0, TABLE_TOP, 0);
    table.look(3, onPage(camera, place, screen), middle);
    frame(0, true);
    expect(onPage(camera, place, screen).x).toBeCloseTo(middle.x);
    table.look(1, middle, { x: middle.x + 20, y: middle.y - 10 });
    frame(0, true);
    expect(onPage(camera, place, screen).x).toBeCloseTo(middle.x + 20);
    // The tabletop, and the middle of each card.
    const { table: half, hands, card } = table.layout;
    const things = Array.from({ length: 400 }, (_, i) => new Vector3(Math.sin(i) * half.x, 0, Math.cos(i) * half.z).multiplyScalar(Math.sqrt(i / 400)).setY(TABLE_TOP));
    for (const hand of hands) {
      for (const i of [-1.5, -0.5, 0.5, 1.5]) things.push(new Vector3(i * 0.9 * card, 0.6 * card, 0).applyAxisAngle(new Vector3(0, 1, 0), hand.turn).add(standing(hand).position));
    }
    for (const right of [-1, 0, 1]) {
      for (const down of [-1, 0, 1]) {
        table.look(100, middle, middle);
        for (let i = 0; i < 9; i++) table.look(1, middle, { x: middle.x + right * width, y: middle.y + down * height });
        frame(0, true);
        expect(table.zoom).toBe(4);
        const seen = things.map((thing) => onPage(camera, thing, screen)).filter(({ x, y }) => x > 0 && x < width && y > 0 && y < height);
        expect(seen.length, `moved ${right} right and ${down} down`).toBeGreaterThan(0);
        table.look(0, middle, middle);
      }
    }
  });
}

test('zooming changes neither the layout nor the setting, and leaves nothing behind', () => {
  const { camera, table, arranged, views, resize, frame } = start(393, 852);
  const middle = { x: 196, y: 500 };
  table.show(5);
  frame(3);
  const { layout } = table;
  const [place, whole] = [camera.position.clone(), camera.projectionMatrix.clone()];
  table.look(2, middle, middle);
  frame(3);
  expect(table.layout).toBe(layout);
  expect(arranged).toHaveLength(1);
  // It drifts half as far, which looks the same from twice as close.
  expect(camera.position.x).toBeCloseTo(place.x / 2);

  // Safari's bars change the height, but the moon is placed for the whole picture.
  resize(393, 700);
  frame();
  expect(table.zoom).toBe(2);
  const fresh = start(393, 700);
  fresh.table.show(5);
  fresh.frame();
  expect(views.at(-1)).toEqual(fresh.views[0]);

  resize(393, 852);
  frame();
  table.look(0.1, middle, middle);
  frame(3);
  expect(table.zoom).toBe(1);
  expect(camera.projectionMatrix).toEqual(whole);

  table.look(3, middle, middle);
  resize(852, 393);
  frame();
  expect(table.zoom).toBe(1);
});

test('another setting is arranged for the same picture', () => {
  const { setting, arranged, frame } = start(393, 852);
  frame();
  setting.group = new Group();
  frame();
  frame();
  expect(arranged).toHaveLength(2);
  expect(arranged[1]).toEqual(arranged[0]);
});
