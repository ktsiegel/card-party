import { AmbientLight, Box3, Group, PerspectiveCamera, PointLight, Scene, SkinnedMesh, Sprite, Vector3 } from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { avatarSchema } from '../../messages';
import { BODIES, ONLOOKERS, standIn } from '../animal-light';
import { CARD } from '../cards';
import { cardPlace } from '../hands';
import { layoutFor } from '../layout';
import type { GameScene } from '../scene';
import { type Frame, type Setting, TABLE_TOP } from '../setting';
import { makeTubes } from '../river/tubes';
import { makeTableView } from '../table-view';
import { felt } from './material';
import { makeSeats } from './seats';

const ALL = avatarSchema.options.map((avatar) => ({ avatar, name: `The ${avatar}` }));

/** What was written, with its color and the most room it may take, in pixels of the picture. */
let written: { text: string; color: string; room: number }[];
beforeEach(() => {
  written = [];
  const context = {
    fillStyle: '',
    clearRect() {},
    strokeText() {},
    // As wide as there is room for.
    measureText: () => ({ width: Infinity }),
    setTransform() {},
    stroke() {},
    fill() {},
    fillText: (text: string, _x: number, _y: number, room: number) => void written.push({ text, color: context.fillStyle, room }),
  };
  vi.stubGlobal('Path2D', class {});
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
});
afterEach(() => void vi.unstubAllGlobals());

function start() {
  const animals = new Group();
  const own = new PointLight();
  new Scene().add(animals, standIn(new AmbientLight()), own);
  const table = { layout: layoutFor(1.6, 4) };
  let step: (frame: Frame) => void;
  const setting: Partial<Setting> = {};
  const seats = makeSeats({ animals, setting, camera: new PerspectiveCamera(), onFrame: (added: typeof step) => (step = added) } as unknown as GameScene, table);
  const frame = () => step({ seconds: 20, delta: 0, still: true, viewport: { width: 1280, height: 800, pixelRatio: 1 } } as Frame);
  const bodies = () => animals.children.filter((child) => child instanceof SkinnedMesh);
  return { animals, bodies, own, table, seats, setting, frame };
}

test('those who watch stand at the table too, with names, and leave again', () => {
  const { bodies, table, seats, frame } = start();
  seats.show(ALL.slice(0, 4));
  seats.watch(ALL.slice(4, 6));
  for (const watching of [false, true]) {
    table.layout = layoutFor(1.6, 4, false, watching);
    frame();
    expect(bodies()).toHaveLength(6);
    table.layout.watchers.slice(0, 2).forEach(({ x, z, turn }, i) => {
      expect(bodies()[4 + i]!.position.toArray()).toEqual([x, 0, z]);
      expect(bodies()[4 + i]!.rotation.y).toBe(turn);
      expect(ONLOOKERS[i]).toMatchObject({ x, y: z });
      expect(seats.solids()[4 + i]).toMatchObject({ x, z });
    });
  }
  expect(written.map(({ text }) => text)).toEqual(expect.arrayContaining([ALL[4]!.name, ALL[5]!.name]));
  // One goes, and the other is dealt a hand.
  seats.show([...ALL.slice(0, 3), ALL[5]!]);
  seats.watch([]);
  frame();
  expect(bodies()).toHaveLength(4);
  expect(ONLOOKERS[0]!.y).toBeGreaterThan(50); // Far from anything it could shade.
});

test.each([0.5, 1, 1.6, 2.2])('those who watch stand clear of the table and of the players, at an aspect of %s', (aspect) => {
  for (const players of [2, 3, 4, 5]) for (const low of [false, true]) for (const watching of [false, true]) {
    const layout = layoutFor(aspect, players, low, watching);
    expect(layout.watchers).toHaveLength(5);
    for (const [i, { x, z }] of layout.watchers.entries()) {
      expect((x / layout.table.x) ** 2 + (z / layout.table.z) ** 2).toBeGreaterThan(1.1);
      for (const other of [...layout.players, ...layout.watchers.slice(0, i)]) expect(Math.hypot(other.x - x, other.z - z)).toBeGreaterThan(1);
    }
  }
});

test.each([[0.5, 'a phone'], [1.6, 'a computer']])('animals stand in their places at every table, at an aspect of %s (%s)', (aspect) => {
  const { animals, bodies, table, seats, frame } = start();
  for (const players of [2, 5, 3, 4]) {
    table.layout = layoutFor(aspect, players);
    seats.show(ALL.slice(0, players));
    frame();
    animals.updateMatrixWorld(true);
    expect(bodies()).toHaveLength(players);
    table.layout.players.forEach(({ x, z, turn, size, below = Infinity, mirrored = false }, i) => {
      const body = bodies()[i]!;
      expect(body.position.toArray()).toEqual([x, 0, z]);
      expect(body.rotation.y).toBe(turn);
      expect(body.scale.x < 0).toBe(mirrored);
      expect(body.scale.y).toBeLessThanOrEqual(size);
      body.computeBoundingBox(); // The one kept is from when it was first measured, right or wrong.
      const { max } = new Box3().setFromObject(body);
      expect(max.y).toBeLessThan(below);
      expect(seats.solids()[i]).toMatchObject({ x, z, top: expect.closeTo(max.y, 1) });
      expect(BODIES[i]).toMatchObject({ x, y: z });
      // What comes from ahead, and from its left, which is its right in a mirror.
      const from = (round: number): number => seats.bearing(i, new Vector3(x + 9 * Math.sin(turn + round), 1, z + 9 * Math.cos(turn + round)));
      expect(from(0)).toBeCloseTo(0);
      expect(from(1)).toBeCloseTo(mirrored ? -1 : 1);
      expect(Math.abs(from(3))).toBeCloseTo(3);
    });
    // Those who left cast no shade.
    expect(BODIES.filter(({ w }) => w > 0)).toHaveLength(players);
  }
});

test('with a new game, everyone walks from their old place to their new one with their name, and then stands still', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const { bodies, seats, animals, frame, table, setting } = start();
  Object.assign(setting, { landing: { water: -1, posts: [] } });
  const [you, a, b, c] = ALL as [typeof ALL[0], typeof ALL[0], typeof ALL[0], typeof ALL[0]];
  expect(seats.show([you, a, b, c], true)).toBe(0); // There is no old place yet.
  frame();
  const stood = bodies().map(({ position }) => position.clone());
  const names = (): number[] => animals.children.filter((child) => child instanceof Sprite && child.visible).slice(0, 4).map(({ position }) => position.x);
  const named = names();
  const seconds = seats.show([you, c, a, b], true);
  expect(seconds).toBeGreaterThan(1);
  frame();
  // In the order that they sit in now.
  expect(bodies().map(({ position: { x, z } }) => [x, z])).toEqual([0, 3, 1, 2].map((i) => [stood[i]!.x, stood[i]!.z]));
  expect(names()[2]).toBeCloseTo(named[1]!);
  now.mockReturnValue(seconds * 500);
  frame();
  expect(bodies()[1]!.position.distanceTo(stood[3]!)).toBeGreaterThan(1);
  expect(bodies()[1]!.position.distanceTo(stood[1]!)).toBeGreaterThan(1);
  expect(BODIES[1]).toMatchObject({ x: bodies()[1]!.position.x, y: bodies()[1]!.position.z });
  now.mockReturnValue(seconds * 1000 + 1);
  frame();
  table.layout.players.forEach(({ x, z, turn, mirrored = false }, i) => {
    const body = bodies()[i]!;
    expect(body.position.toArray()).toEqual([x, 0, z]);
    expect(body.rotation.y).toBeCloseTo(turn);
    expect(body.scale.x < 0).toBe(mirrored);
  });
  expect(names()).toEqual(named);
  expect(seats.show([you, c, a, b], true)).toBe(0);
  // Without a walk they are there at once.
  expect(seats.show([you, a, b, c])).toBe(0);
  frame();
  expect(bodies().map(({ position }) => position.x)).toEqual(stood.map(({ x }) => x));
  now.mockRestore();
});

test('animals leave their tubes behind, and stand upright, in a setting without water to sit in', () => {
  const { bodies, seats, setting, frame } = start();
  const tubes = makeTubes(5);
  const tubesOf = () => bodies().map((body) => body.skeleton.bones[0]!.children.filter((child) => 'isMesh' in child).length);
  setting.sit = tubes.sit;
  seats.show(ALL.slice(0, 4));
  frame();
  tubes.update(20, () => {});
  expect(tubesOf()).toEqual([1, 1, 1, 1]);
  setting.sit = undefined;
  seats.show(ALL.slice(0, 4));
  frame();
  expect(tubesOf()).toEqual([0, 0, 0, 0]);
  for (const { position, rotation } of bodies()) expect([position.y, rotation.x, rotation.z]).toEqual([0, 0, 0]);
});

test('nobody shows until the table is laid for as many, and an animal that comes back is the same one', () => {
  const { animals, bodies, table, seats, frame } = start();
  seats.show(ALL.slice(0, 3));
  frame();
  expect(animals.visible).toBe(false);
  table.layout = layoutFor(1.6, 3);
  frame();
  expect(animals.visible).toBe(true);
  const [first] = bodies();
  seats.show(ALL.slice(3, 6));
  expect(bodies()).not.toContain(first);
  seats.show(ALL.slice(0, 3));
  expect(bodies()[0]).toBe(first);
});

test('the felt leaves out the lights that it works out for itself', () => {
  const { own, frame } = start();
  frame();
  expect((felt.lightsNode as unknown as { getLights(): unknown[] }).getLights()).toEqual([own]);
});

test("the name of the player whose turn it is glows, and only what changed is written again", () => {
  const { seats } = start();
  seats.show([{ avatar: 'fox', name: 'Ana' }, { avatar: 'dog', name: 'Ben' }, { avatar: 'bear', name: 'Cleo' }]);
  const [ana, ben, cleo] = written;
  expect([ana!.text, ben!.text, cleo!.text]).toEqual(['Ana', 'Ben', 'Cleo']);
  // Your own name is no different.
  expect([ana!.color, cleo!.color]).toEqual([ben!.color, ben!.color]);
  written = [];
  seats.setTurn(0);
  expect(written).toMatchObject([{ text: 'Ana' }]);
  ana!.color = written[0]!.color;
  expect(ana!.color).not.toBe(ben!.color);
  written = [];
  seats.setTurn(1);
  expect(written).toMatchObject([{ text: 'Ana', color: ben!.color }, { text: 'Ben', color: ana!.color }]);
});

test('an arrow points down at the player whose turn it is, until the game is over', () => {
  const { animals, seats, frame } = start();
  const arrow = animals.children.filter((child) => child instanceof Sprite).at(-1)!;
  seats.show(ALL.slice(0, 4));
  frame();
  expect(arrow.visible).toBe(false);
  seats.setTurn(2);
  frame();
  expect(arrow.visible).toBe(true);
  seats.setTurn(undefined);
  frame();
  expect(arrow.visible).toBe(false);
});

test.each([[320, 568], [360, 640], [393, 852], [393, 659], [852, 393], [852, 343], [734, 343], [667, 375], [667, 331], [568, 320], [1024, 600], [1024, 620], [1280, 720], [1280, 800], [1440, 900], [1920, 1080]])('names stay on screen and off the cards and each other, at %i by %i', (width, height) => {
  const camera = new PerspectiveCamera(50, width / height);
  const animals = new Group();
  new Scene().add(animals);
  const steps: ((frame: Frame) => void)[] = [];
  const view = { camera, animals, setting: { arrange() {} }, onFrame: (step: (frame: Frame) => void) => steps.push(step) } as unknown as GameScene;
  const table = makeTableView(view);
  const seats = makeSeats(view, table);
  /** Where the panels in the corners of a large window end. */
  const corners = 16 + Math.max(160, 0.28 * height, Math.min(0.31 * height, 0.44 * height - 96));
  const pixels = (point: Vector3) => point.project(camera).multiply(new Vector3(width / 2, -height / 2, 1)).add(new Vector3(width / 2, height / 2, 0));
  for (const players of [2, 3, 4, 5]) {
    table.show(players);
    // Each animal gets each place.
    for (let first = 0; first < ALL.length; first++) {
      seats.show(Array.from({ length: players }, (_, i) => ALL[(first + i) % ALL.length]!));
      for (const step of steps) step({ seconds: 0, still: true, viewport: { width, height, pixelRatio: 1 } } as Frame);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const { layout } = table;
      const sprites = animals.children.filter((child) => child instanceof Sprite);
      const arrow = sprites.pop()!;
      const labels = sprites.filter(({ visible }) => visible);
      const names = labels.map(({ position, scale, material }) => {
        expect(material.sizeAttenuation).toBe(false);
        // Its picture is 640 by 160 pixels, with capitals of 72. Below them are the tails of letters.
        const pixel = (scale.y / 160) * (height / 2) * camera.projectionMatrix.elements[5]!;
        expect(pixel * 72).toBeGreaterThan(10);
        const { x, y } = pixels(position.clone());
        const across = (written[0]!.room / 2) * pixel;
        return { left: x - across, right: x + across, top: y - 45 * pixel, bottom: y + 64 * pixel };
      });
      expect(names).toHaveLength(players);
      expect(arrow.visible, 'no arrow between games').toBe(false);
      names.forEach((name, i) => {
        seats.setTurn(i);
        for (const step of steps) step({ seconds: 0, still: true, viewport: { width, height, pixelRatio: 1 } } as Frame);
        const { x, y } = pixels(arrow.position.clone());
        const half = (arrow.scale.y / 4) * height * camera.projectionMatrix.elements[5]!;
        const place = `${players} players, arrow at place ${i}`;
        expect(half, place).toBeGreaterThan(8);
        expect(x - half > 0 && x + half < width && y - half > 0, `${place}: on screen`).toBe(true);
        // Its tip is narrower than the picture of it.
        const [left, right] = [x - half * 0.8, x + half * 0.8];
        for (const [j, other] of names.entries()) {
          expect(right < other.left || other.right < left || y + half < other.top || other.bottom < y - half, `${place}: off the name at ${j}`).toBe(true);
        }
        if (height > 500 && width > height && i && (left < 316 || right > width - 316)) {
          expect(y - half, `${place}: below the panels`).toBeGreaterThan(corners);
        }
        // The bell, as large as in style.css.
        if (i) {
          const bell = seats.beside(i, 30)!;
          const [across, down] = [Math.abs(bell.x - x), Math.abs(bell.y - y)];
          expect(bell.x - 15 >= 0 && bell.x + 15 <= width, `${place}: bell on screen`).toBe(true);
          expect(across > 15 + half * 0.8 || down > 15 + half, `${place}: bell off the arrow`).toBe(true);
          for (const [j, other] of names.entries()) {
            expect(bell.x + 15 < other.left || bell.x - 15 > other.right || bell.y + 15 < other.top || bell.y - 15 > other.bottom - 12, `${place}: bell off the name at ${j}`).toBe(true);
          }
        }
        // Small windows have no room for it above a name, nor do those at the sides of five players.
        if (width >= 1280 && !(players === 5 && (i === 1 || i === 4))) expect(y + half, `${place}: above the name`).toBeLessThan(name.top + 2);
      });
      seats.setTurn(undefined);
      names.forEach((name, i) => {
        expect(name.left > 0 && name.right < width && name.top > 0, `${players} players, place ${i}: on screen`).toBe(true);
        // At the sides, the turns and the clue history end at 28 to 31% of the window's height, and at least at 11rem. Between
        // them, giving a clue ends at 148 pixels.
        if (height > 500 && width > height && i) {
          const atSide = name.left < 316 || name.right > width - 316;
          expect(name.top, `${players} players, place ${i}: below the panels`).toBeGreaterThan(atSide ? corners : 148);
          expect(labels[i]!.position.x, 'above their animal').toBe(layout.players[i]!.x);
        }
        // On a phone held sideways, 8 pixels from the top, the sides end after 7.5rem and giving a clue, 394 pixels wide, after 99.
        if (height < 500 && width > 600 && i) {
          const middle = name.left < width / 2 + 197 && name.right > width / 2 - 197;
          const atSide = name.left < width / 2 - 207 || name.right > width / 2 + 207;
          expect(name.top, `${players} players, place ${i}: below the panels`).toBeGreaterThan(atSide ? 128 : middle ? 107 : 0);
        }
        if (!i) {
          // The number on the draw pile: two digits, 0.4 cards high.
          const { pile, card } = layout;
          const [from, to] = [[-0.38, 0.3], [0.38, -0.2]].map(([x, up]) => pixels(new Vector3(pile.x + x! * card, TABLE_TOP + (0.5 + up!) * card, pile.z)));
          expect(name.left < to!.x && name.right > from!.x && name.top < to!.y && name.bottom - 12 > from!.y, `${players} players: off the draw pile's number`).toBe(false);
        }
        for (const other of names.slice(i + 1)) {
          expect(name.right < other.left || other.right < name.left || name.bottom < other.top || other.bottom < name.top, `${players} players, place ${i}: off the other names`).toBe(true);
        }
        const cards = players < 4 ? 5 : 4;
        for (let card = 0; card < players * cards; card++) {
          const place = cardPlace(layout, Math.floor(card / cards), card % cards, cards, card);
          for (let edge = 0; edge <= 10; edge++) {
            const [top, bottom] = [0.5, -0.5].map((up) => pixels(new Vector3((edge / 10 - 0.5) * CARD.width, up * CARD.height, 0).applyMatrix4(place)));
            expect(top!.x > name.left && top!.x < name.right && top!.y < name.bottom && bottom!.y > name.top, `${players} players, place ${i}: off the cards`).toBe(false);
          }
        }
      });
    }
  }
});

test('a time shows right under the name of one player', () => {
  const { animals, seats, frame } = start();
  seats.show(ALL.slice(0, 4));
  const sprites = animals.children.filter((child) => child instanceof Sprite);
  frame();
  const shown = sprites.filter(({ visible }) => visible);
  written = [];
  seats.setTime({ seat: 2, time: '4:07' });
  frame();
  frame();
  expect(written).toMatchObject([{ text: '4:07' }]);
  const [time, ...others] = sprites.filter((sprite) => sprite.visible && !shown.includes(sprite));
  expect(others).toEqual([]);
  expect(time!.position.x).toBeCloseTo(sprites[2]!.position.x);
  expect(time!.position.y).toBeLessThan(sprites[2]!.position.y);
  seats.setTime(undefined);
  frame();
  expect(time!.visible).toBe(false);
});

test('finds the animal at a point of the page, by its body or its name, and nobody beside them', () => {
  const [width, height] = [1280, 800];
  const camera = new PerspectiveCamera(50, width / height);
  const animals = new Group();
  new Scene().add(animals);
  const steps: ((frame: Frame) => void)[] = [];
  const view = { camera, animals, setting: { arrange() {} }, onFrame: (step: (frame: Frame) => void) => steps.push(step) } as unknown as GameScene;
  const table = makeTableView(view);
  const seats = makeSeats(view, table);
  expect(seats.at(width / 2, height / 2, 24)).toBeUndefined();
  table.show(5);
  seats.show(ALL.slice(0, 5));
  for (const step of steps) step({ seconds: 0, delta: 0, still: true, viewport: { width, height, pixelRatio: 1 } } as Frame);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  animals.updateMatrixWorld(true);
  const onPage = (point: Vector3) => {
    const { x, y } = point.project(camera);
    return [((x + 1) / 2) * width, ((1 - y) / 2) * height] as const;
  };
  const labels = animals.children.filter((child) => child instanceof Sprite);
  seats.solids().forEach(({ x, z, top }, i) => {
    expect(seats.at(...onPage(new Vector3(x, top * 0.7, z)))).toBe(i); // The head.
    const [across, down] = onPage(labels[i]!.position.clone());
    expect(seats.at(across, down)).toBe(i);
  });
  // Only a finger may miss a name.
  const [across, down] = onPage(labels[2]!.position.clone());
  expect(seats.at(across, down - 25)).toBeUndefined();
  expect(seats.at(across, down - 25, 24)).toBe(2);
  expect(seats.at(5, 5, 24)).toBeUndefined();
});

test('a picked name is written in blue, and also shows whose turn it is', () => {
  const { seats } = start();
  seats.show([{ avatar: 'fox', name: 'Ana' }, { avatar: 'dog', name: 'Ben' }]);
  const plain = written[0]!.color;
  const colorAfter = (change: () => void) => {
    written = [];
    change();
    expect(written).toMatchObject([{ text: 'Ana' }]);
    return written[0]!.color;
  };
  const blue = colorAfter(() => seats.setPicked(0));
  const both = colorAfter(() => seats.setTurn(0));
  const gold = colorAfter(() => seats.setPicked(undefined));
  expect(new Set([plain, blue, gold]).size).toBe(3);
  expect(both).toBe(gold);
});

test('everyone cries only while all of their tears overlap', () => {
  const { table, seats, frame } = start();
  table.layout = layoutFor(1.6, 3);
  expect(seats.allCry()).toBe(false);
  seats.show(ALL.slice(0, 3));
  frame();
  seats.play(0, 'sob');
  seats.play(1, 'sob');
  expect(seats.allCry()).toBe(false);
  seats.play(2, 'sob');
  expect(seats.allCry()).toBe(true);
  seats.play(1, 'yay');
  expect(seats.allCry()).toBe(false);
  seats.play(1, 'sob', true);
  expect(seats.allCry()).toBe(true);
  seats.rest();
  expect(seats.allCry()).toBe(false);
});
