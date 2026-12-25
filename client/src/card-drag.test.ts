import { getVariantByRecipe } from '@hanabi-live/game';
import { Mesh, Object3D, PerspectiveCamera, Vector3, type Matrix4 } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import type { CardMoves } from './card-actions.ts';
import { showCardDrag } from './card-drag.ts';
import { cardPlace } from './scene/hands.ts';
import { layoutFor } from './scene/layout.ts';
import { TABLE_TOP, type Frame } from './scene/setting.ts';
import { stacksReach } from './scene/table-pieces.ts';
import { CARD as SIZE } from './scene/cards.ts';
import { playArea } from './scene/drop-mark.ts';

vi.mock('./card-face', () => ({ WIDTH: 286, HEIGHT: 406 }));

const variant = getVariantByRecipe('r-y-g-b-p');
/** Your middle card. */
const CARD = 7;

class FakeElement extends EventTarget {
  readonly classes = new Set<string>();
  readonly style = { cursor: '' };
  readonly classList = {
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
  };
  clientWidth = 0;
  clientHeight = 0;
  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture = () => true;
  getBoundingClientRect = () => ({ left: 16, top: 16, right: 300, bottom: 150 });
}

let [canvas, discards] = [] as unknown as [FakeElement, FakeElement];
/** What the line around the stacks shows. */
let mark: { over: boolean } | undefined;
let page: EventTarget;
let camera: PerspectiveCamera;
let mesh: Mesh;
let home: Vector3;
let steps: ((frame: Frame) => void)[];
let moves: { -readonly [Key in keyof CardMoves]: CardMoves[Key] };
let sent: unknown[][];
let mine: boolean;
/** What gets past the drag, to the parts that listen after it. */
let passed: string[];

function make(width: number, height: number, players = 4): void {
  [canvas, discards] = [new FakeElement(), new FakeElement()];
  mark = undefined;
  Object.assign(canvas, { clientWidth: width, clientHeight: height });
  page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('document', { documentElement: new EventTarget() });
  vi.stubGlobal('PointerEvent', Event);
  const layout = layoutFor(width / height, players, height <= 600);
  const { y, z, aim, up, across } = layout.camera;
  camera = new PerspectiveCamera((Math.atan(Math.max(up, (across * height) / width)) * 360) / Math.PI, width / height);
  camera.position.set(0, y, z);
  camera.lookAt(0, aim, -4);
  camera.updateMatrixWorld();
  mesh = new Mesh();
  const rest = () => {
    cardPlace(layout, 0, 1, 4, CARD).decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.updateMatrixWorld();
  };
  rest();
  home = mesh.position.clone();
  const hands = {
    find: (order: number) => (order === CARD ? mesh : undefined),
    carry(_: number, place?: Matrix4) {
      if (!place) return rest();
      place.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.updateMatrixWorld();
    },
  };
  [sent, mine, passed, steps] = [[], true, [], []];
  moves = {
    at: vi.fn(() => (mine ? (CARD as never) : undefined)),
    can: () => mine,
    sending: false,
    refusal: '',
    close: vi.fn(),
    send(...move) {
      sent.push(move);
      moves.sending = true;
      return true;
    },
  };
  const scene = { camera, onFrame: (step: (frame: Frame) => void) => void steps.push(step) };
  const connection = { view: () => ({ status: 'connected', game: { variant } }) };
  showCardDrag(connection as never, scene, hands, { layout }, canvas as never, moves, discards as never, { show: (place) => (mark = place) });
  for (const type of ['pointermove', 'click']) canvas.addEventListener(type, () => passed.push(type));
}
const frame = () => steps.forEach((step) => step({ delta: 1 / 60, still: true } as Frame));

const onPage = (point: Object3D | Vector3) => {
  const { x, y } = (point instanceof Vector3 ? point.clone() : point.getWorldPosition(new Vector3())).project(camera);
  return { x: ((x + 1) / 2) * canvas.clientWidth, y: ((1 - y) / 2) * canvas.clientHeight };
};
type Place = { x: number; y: number };
function pointer(type: string, { x, y }: Place, more: object = {}): void {
  const event = new Event(type);
  const about = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: x, clientY: y, ...more };
  for (const [name, value] of Object.entries(about)) Object.defineProperty(event, name, { value });
  canvas.dispatchEvent(event);
}
/** Presses the card and moves there, without letting go. */
function dragTo(to: Place, more?: object): void {
  const from = onPage(mesh);
  pointer('pointerdown', from, more);
  pointer('pointermove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, more);
  pointer('pointermove', to, more);
  frame();
}
const drop = (at: Place, more?: object) => {
  pointer('pointerup', at, more);
  pointer('click', at, more);
};
const stacks = (): Place => {
  const corners = playArea(layoutFor(canvas.clientWidth / canvas.clientHeight, 4), variant);
  return onPage(corners.reduce((sum, corner) => sum.add(corner), new Vector3()).divideScalar(corners.length));
};
const DISCARDS = { x: 100, y: 80 };
const TOUCH = { pointerType: 'touch' };

beforeEach(() => make(1440, 900));

test('a card dropped on the stacks is played, and one dropped on the discards is discarded', () => {
  dragTo(stacks());
  expect(mark).toMatchObject({ over: true, variant });
  expect([...discards.classes]).toEqual(['drop']);
  expect(onPage(mesh).x).toBeCloseTo(stacks().x);
  expect(onPage(mesh).y).toBeCloseTo(stacks().y);
  expect(sent).toEqual([]);
  drop(stacks());
  expect(sent).toEqual([['play', CARD]]);
  expect([mark, discards.classes.size]).toEqual([undefined, 0]);

  make(1440, 900);
  dragTo(DISCARDS);
  expect([...discards.classes, mark?.over]).toEqual(['drop', 'over', false]);
  drop(DISCARDS);
  expect(sent).toEqual([['discard', CARD]]);
  expect(discards.classes.size).toBe(0);
});

test('a drag is no click, and the rest of the page doesn’t see it, but a click still gets through', () => {
  const at = onPage(mesh);
  pointer('pointerdown', at);
  pointer('pointermove', { x: at.x + 3, y: at.y });
  drop(at);
  expect(passed).toEqual(['pointermove', 'click']);
  expect(moves.close).not.toHaveBeenCalled();
  passed = [];
  dragTo({ x: 1000, y: 200 });
  drop({ x: 1000, y: 200 });
  expect([passed, sent]).toEqual([[], []]);
  expect(moves.close).toHaveBeenCalledOnce();
  pointer('pointerdown', at);
  drop(at);
  expect(passed).toEqual(['click']);
});

test('dropped anywhere else, a card goes back to your hand', () => {
  for (const at of [{ x: 1000, y: 200 }, { x: onPage(mesh).x + 150, y: onPage(mesh).y + 20 }]) {
    dragTo(at);
    expect(mesh.position.distanceTo(home)).toBeGreaterThan(0.5);
    drop(at);
    expect(mesh.position.distanceTo(home)).toBe(0);
  }
  expect(sent).toEqual([]);
});

test.each([['Escape', () => page.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))],
  ['a second finger', () => pointer('pointerdown', { x: 9, y: 9 }, { pointerId: 2, isPrimary: false })],
  ['a drag that the browser takes over', () => pointer('pointercancel', stacks())],
  ['the end of your turn', () => { mine = false; frame(); }],
])('%s puts the card back, and letting go then sends nothing', (_, stop) => {
  dragTo(stacks());
  stop();
  expect([mesh.position.distanceTo(home), mark]).toEqual([0, undefined]);
  drop(stacks());
  expect(sent).toEqual([]);
});

test('any part of the card on the stacks or the discards is enough', () => {
  const corners = playArea(layoutFor(1.6, 4), variant).map(onPage);
  const [right, bottom] = [Math.max(...corners.map(({ x }) => x)), Math.max(...corners.map(({ y }) => y))];
  // A held card is about 95 by 135 pixels here.
  for (const [to, move] of [
    [{ x: right + 40, y: bottom + 40 }, 'play'], [{ x: right + 60, y: bottom + 40 }, undefined], [{ x: right + 40, y: bottom + 80 }, undefined],
    [{ x: 340, y: 200 }, 'discard'], [{ x: 360, y: 200 }, undefined], [{ x: 340, y: 230 }, undefined],
  ] as const) {
    sent = [];
    dragTo(to);
    drop(to);
    expect([to, sent]).toEqual([to, move ? [[move, CARD]] : []]);
    moves.sending = false;
    frame();
  }
});

test.each([[390, 844], [820, 1180]])('at %i by %i, a card dropped on the bare table behind the stacks is played', (width, height) => {
  make(width, height);
  const layout = layoutFor(width / height, 4);
  const { deep } = stacksReach(layout, variant);
  const behind = onPage(new Vector3(0, TABLE_TOP, layout.stacks - deep));
  // Its lower edge is above the cards on the page.
  const at = { x: behind.x, y: behind.y - (width > 600 ? 62 : 32) };
  dragTo(at);
  expect(onPage(mesh.localToWorld(new Vector3(0, -SIZE.height / 2, 0))).y).toBeLessThan(behind.y);
  expect(mark!.over).toBe(true);
  drop(at);
  expect(sent).toEqual([['play', CARD]]);
});

test.each([[1440, 900], [844, 390], [390, 844]].flatMap(([w, h]) => [2, 3, 4, 5].map((n) => [w!, h!, n] as const)))(
  'at %i by %i with %i players, the area ends about halfway between the stacks and the top of your cards', (width, height, players) => {
    make(width, height, players);
    const layout = layoutFor(width / height, players, height <= 600);
    const stacksEnd = onPage(new Vector3(0, TABLE_TOP, layout.stacks + stacksReach(layout, variant).deep)).y;
    const cards = onPage(mesh.localToWorld(new Vector3(0, SIZE.height / 2, 0))).y;
    // The line is a little further out than the area.
    const line = onPage(new Vector3(0, TABLE_TOP, Math.max(...playArea(layout, variant).map(({ z }) => z)) + 0.09 * layout.card)).y;
    expect(Math.abs((line - stacksEnd) / (cards - stacksEnd) - 0.5) * (cards - stacksEnd)).toBeLessThan(3);
  },
);

test('a card dropped beside the area on a phone, where a teammate’s hand stands, isn’t played', () => {
  make(390, 844);
  const corners = playArea(layoutFor(390 / 844, 4), variant).map(onPage);
  // Off the slanted side, but within the area's width and height on the page.
  const at = { x: Math.max(...corners.map(({ x }) => x)) + 8, y: Math.min(...corners.map(({ y }) => y)) - 8 };
  dragTo(at);
  expect(mark!.over).toBe(false);
  drop(at);
  expect(sent).toEqual([]);
});

test('dims the line around the discards when you can’t discard, and sends nothing then', () => {
  moves.refusal = 'Clues are full';
  dragTo(DISCARDS);
  expect(discards.classes.has('refused')).toBe(true);
  drop(DISCARDS);
  expect([sent, mesh.position.distanceTo(home)]).toEqual([[], 0]);
});

test('a dropped card waits for the server where it is, and comes back if the move was refused', () => {
  dragTo(stacks());
  drop(stacks());
  frame();
  expect(mesh.position.distanceTo(home)).toBeGreaterThan(0.5);
  moves.sending = false;
  frame();
  expect(mesh.position.distanceTo(home)).toBe(0);
});

test('other cards, other buttons and fingers on a zoomed page drag nothing', () => {
  const nothing = (more?: object) => {
    dragTo(stacks(), more);
    expect(mark).toBeUndefined();
    drop(stacks(), more);
    expect(sent).toEqual([]);
  };
  nothing({ button: 2 });
  mine = false;
  nothing();
  nothing(TOUCH);
  mine = true;
  canvas.classes.add('page-zoomed');
  nothing(TOUCH);
});

test.each([[1440, 900], [1280, 720], [844, 390], [390, 844], [820, 1180]].flatMap(([w, h]) => [2, 3, 4, 5].map((n) => [w!, h!, n] as const)))(
  'at %i by %i with %i players, a card held over your hand plays nothing, but one that touches the stacks does', (width, height, players) => {
    make(width, height, players);
    const at = onPage(mesh);
    const corners = playArea(layoutFor(width / height, players, height <= 600), variant).map(onPage);
    const middle = { x: at.x, y: corners.reduce((sum, { y }) => sum + y, 0) / corners.length };
    const slip = { x: at.x + 40, y: at.y - 5 };
    for (const how of [TOUCH, undefined]) {
      dragTo(slip, how);
      expect(mark!.over).toBe(false);
      drop(slip, how);
      expect(sent).toEqual([]);
    }
    middle.x = corners.reduce((sum, { x }) => sum + x, 0) / corners.length;
    for (const how of [TOUCH, undefined]) {
      sent = [];
      moves.sending = false;
      frame();
      dragTo(middle, how);
      // The finger doesn't hide the card.
      if (how) expect(onPage(mesh).y).toBeLessThan(middle.y - 20);
      drop(middle, how);
      expect(sent).toEqual([['play', CARD]]);
    }
  },
);
