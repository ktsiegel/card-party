import { getVariantByRecipe, START_CARD_RANK } from '@hanabi-live/game';
import { Color, DirectionalLight, Group, type InstancedBufferGeometry, Mesh, type Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test } from 'vitest';
import curated from '../../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { suitLook } from '../suits';
import { BRIGHTEST, type Fireworks, makeFireworks, MOST, setSparkColors } from './fireworks';
import { LEVELS } from './quality';
import type { GameScene } from './scene';
import type { Frame } from './setting';
import { flash } from './shared';

const PLAIN = getVariantByRecipe('r-y-g-b-p')!;
const LAPTOP = { width: 1280, height: 800, pixelRatio: 2 };
const PHONE = { width: 390, height: 844, pixelRatio: 2 };

let fireworks: Fireworks;
let effects: Group;
let camera: PerspectiveCamera;
let step: (frame: Frame) => void;
let frame: Frame;

/** Runs frames of 0.05 seconds. */
function run(seconds: number, each = () => {}): void {
  for (let i = 0; i < Math.round(seconds * 20); i++) {
    step(frame);
    each();
  }
}

/** Points the camera as scene.html does. */
function show(viewport: typeof LAPTOP): void {
  const phone = viewport === PHONE;
  camera.position.set(0, phone ? 8.52 : 6.6, phone ? 8.8 : 10.46);
  camera.lookAt(0, phone ? 3.1 : 2.05, -4);
  camera.aspect = viewport.width / viewport.height;
  camera.fov = (Math.atan(phone ? 0.5 / camera.aspect : 0.46) * 360) / Math.PI;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  frame = { ...frame, viewport };
  step(frame);
}

beforeEach(() => {
  effects = new Group();
  camera = new PerspectiveCamera();
  const setting = { bursts: [0.38, 0.62, 0.45, 0.55], landing: { water: -0.6, posts: [] } };
  const onFrame = (added: typeof step): void => void (step = added);
  fireworks = makeFireworks({ camera, effects, setting, onFrame } as unknown as GameScene);
  frame = { seconds: 0, delta: 0.05, still: false, viewport: LAPTOP, quality: LEVELS.high };
  show(LAPTOP);
  step(frame);
});

const bursting = (): Mesh[] => effects.children.filter((child): child is Mesh => child instanceof Mesh && child.visible);
/** All that sets the look of the firework launched last. */
function latest() {
  const mesh = bursting().sort((a, b) => a.userData.shot.time - b.userData.shot.time)[0]!;
  const { size, spark, heart, colors, to } = mesh.userData.shot;
  return { geometry: mesh.geometry.uuid, size: +size.toFixed(3), spark: spark.getHex(), heart: heart.getHex(), colors, to: to as Vector3 };
}
const launched = (rank: number) => {
  run(0.05);
  fireworks.launch(PLAIN, 0, rank);
  return latest().size;
};

test('a higher card makes a bigger firework, and a START card makes one like a 1', () => {
  // Every fourth one bursts in the same place.
  const sizes = [1, 2, 3, 4, 5, START_CARD_RANK].map((rank) => {
    const size = launched(rank);
    for (let i = 0; i < 3; i++) launched(1);
    return size;
  });
  expect(sizes.slice(0, 5)).toEqual([...new Set(sizes.slice(0, 5))].sort((a, b) => a - b));
  expect(sizes[5]).toBe(sizes[0]);
});

test('a neutral firework is the same whatever was launched before it', () => {
  const after = (suit: number, rank: number) => {
    for (let i = 0; i < 3; i++) fireworks.launch(PLAIN, suit, rank);
    run(1);
    fireworks.launchNeutral();
    return latest();
  };
  expect(after(0, 1)).toEqual(after(4, 5));
});

test('no more than five are in the air, and the newest takes the place of the oldest', () => {
  for (let i = 0; i < 9; i++) {
    launched(5);
    run(0.05);
  }
  expect(bursting()).toHaveLength(MOST);
  expect(Math.max(...bursting().map((mesh) => mesh.userData.shot.time))).toBeCloseTo(0.45);
  run(1.5, () => expect(Math.max(...flash.color.value.toArray())).toBeLessThanOrEqual(BRIGHTEST));
  run(7);
  expect(bursting()).toHaveLength(0);
  expect(flash.color.value.getHex()).toBe(0);
});

test('lower qualities draw fewer sparks', () => {
  const counts = Object.values(LEVELS).map((quality) => {
    frame = { ...frame, quality };
    launched(5);
    step(frame);
    return (bursting()[0]!.geometry as InstancedBufferGeometry).instanceCount;
  });
  expect(counts).toEqual([1320, 792, 462]);
});

test('bursts stay in the picture and clear of the panels', () => {
  const cases = [
    { viewport: LAPTOP, panels: [{ left: 20, top: 16, right: 452, bottom: 150 }, { left: 20, top: 158, right: 316, bottom: 340 }] },
    { viewport: PHONE, panels: [{ left: 20, top: 16, right: 298, bottom: 240 }, { left: 20, top: 248, right: 130, bottom: 280 }] },
  ];
  for (const { viewport, panels } of cases) {
    show(viewport);
    fireworks.arrange([...panels, { left: 0, top: viewport.height - 60, right: viewport.width, bottom: viewport.height }]);
    for (let i = 0; i < 4; i++) {
      fireworks.launch(PLAIN, 0, 5);
      const { to } = latest();
      const seen = to.clone().project(camera);
      const [x, y] = [((seen.x + 1) / 2) * viewport.width, ((1 - seen.y) / 2) * viewport.height];
      expect(x > 60 && x < viewport.width - 60 && y > 60 && y < viewport.height * 0.4, `${x}, ${y}`).toBe(true);
      expect(panels.some(({ left, right, bottom }) => x > left - 40 && x < right + 40 && y < bottom + 40)).toBe(false);
      expect(to.y).toBeGreaterThan(-0.6);
      step(frame);
    }
  }
});

test('with reduced motion, nothing moves, and the light comes and goes slowly', () => {
  frame = { ...frame, still: true };
  launched(5);
  const glow = effects.children.find((child: Object3D) => 'isSprite' in child && child.visible)!;
  let [before, brightest] = [0, 0];
  const places = new Set<number>();
  run(7.5, () => {
    const now = Math.max(...flash.color.value.toArray());
    expect(Math.abs(now - before)).toBeLessThan(0.02);
    [before, brightest] = [now, Math.max(brightest, now)];
    places.add(glow.position.y);
  });
  expect(brightest).toBeGreaterThan(0.1);
  expect(places.size).toBe(1);
  expect(before).toBe(0);
});

test('every suit gives off light, in its own hue', () => {
  const [spark, heart] = [new Color(), new Color()];
  for (const recipe of curated.flatMap((group) => group.recipes)) {
    const variant = getVariantByRecipe(recipe)!;
    expect(variant.suits.length).toBeLessThanOrEqual(6);
    variant.suits.forEach(({ name }, i) => {
      const { colors } = suitLook(variant, i);
      expect(colors.length).toBeLessThanOrEqual(7);
      for (const color of colors) {
        setSparkColors(color, spark, heart);
        for (const light of [spark, heart]) {
          expect(Math.max(...light.toArray()), name).toBeGreaterThan(0.25);
          if (/^(Red|Tomato|Mahogany)$/.test(name)) expect(light.r > light.g * 2 && light.b < light.r * 0.03, name).toBe(true);
          if (/Pink$/.test(name)) expect(light.r > light.g && light.b > light.g, name).toBe(true);
          if (/^(Yellow|Gold)$/.test(name)) expect(light.g > light.r * 0.3 && light.b < light.r * 0.7, name).toBe(true);
        }
      }
    });
  }
});

test('its light on the table follows the flash', () => {
  launched(5);
  run(1.5);
  const light = effects.children.find((child) => child instanceof DirectionalLight)!;
  expect(light.color.getHex()).toBe(flash.color.value.getHex());
  expect(light.color.r).toBeGreaterThan(0.5);
  expect(light.position).toEqual(flash.position.value);
});
