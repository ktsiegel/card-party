import { getVariantByRecipe } from '@hanabi-live/game';
import { Color, DirectionalLight, Group, type InstancedBufferGeometry, Mesh, type Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test } from 'vitest';
import curated from '../../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { suitLook } from '../suits';
import { BRIGHTEST, type Fireworks, GAP, LIFETIME, makeFireworks, MOST, palette, setSparkColors, SPENT } from './fireworks';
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
let step: (frame: Frame) => boolean | void;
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

let setting: { bursts: number[]; farthest: number; landing: object };

beforeEach(() => {
  effects = new Group();
  camera = new PerspectiveCamera();
  setting = { bursts: [0.38, 0.62, 0.45, 0.55], farthest: 55, landing: { water: -0.6, posts: [] } };
  const onFrame = (added: typeof step): void => void (step = added);
  fireworks = makeFireworks({ camera, effects, setting, onFrame } as unknown as GameScene);
  frame = { seconds: 0, delta: 0.05, still: false, viewport: LAPTOP, quality: LEVELS.high };
  show(LAPTOP);
  step(frame);
});

const bursting = (): Mesh[] => effects.children.filter((child): child is Mesh => child instanceof Mesh && child.visible);
/** The shape and the target of the firework launched last. */
function latest() {
  const mesh = bursting().sort((a, b) => a.userData.shot.time - b.userData.shot.time)[0]!;
  return { geometry: mesh.geometry.uuid, to: mesh.userData.shot.to as Vector3 };
}
const launched = () => {
  run(1);
  fireworks.launch(PLAIN, 0);
};

test('fast launches never flash more than three times a second or cut off a fresh burst', () => {
  const starts: number[] = [];
  let now = 0;
  const times = new Map<Mesh, number>();
  for (let i = 0; i < 400; i++) {
    fireworks.launch(PLAIN, i % 5);
    for (const mesh of bursting()) {
      const { time } = mesh.userData.shot;
      if (time === 0) {
        starts.push(now);
        expect(times.get(mesh) ?? SPENT).toBeGreaterThanOrEqual(SPENT - 0.051); // As of the frame before.
      }
      times.set(mesh, time);
    }
    expect(bursting().length).toBeLessThanOrEqual(MOST);
    step(frame);
    now += frame.delta;
    expect(Math.max(...flash.color.value.toArray())).toBeLessThanOrEqual(BRIGHTEST);
  }
  expect(starts.length).toBeGreaterThan(MOST * 3);
  for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThan(GAP - 0.001);
  run(8);
  expect(bursting()).toHaveLength(0);
  expect(flash.color.value.getHex()).toBe(0);
});

test('every spark is out before its firework is taken down', () => {
  const meshes = effects.children.filter((child) => child instanceof Mesh);
  // They start out with the first five shapes. The fifth lasts longest.
  expect(new Set(meshes.map(({ geometry }) => geometry)).size).toBe(5);
  for (const { geometry } of meshes) {
    const timing = geometry.getAttribute('aTiming');
    for (let i = 0; i < timing.count; i++) expect(timing.getX(i) + timing.getY(i)).toBeLessThan(7.001);
  }
});

test('fireworks in the air together keep their own colors, and six suits have six shapes', () => {
  const variant = getVariantByRecipe('r-y-g-b-p-t_2crit')!;
  const shapes = new Set<string>();
  for (let suit = 0; suit < 6; suit++) {
    fireworks.launch(variant, suit);
    shapes.add(latest().geometry);
    run(0.7);
  }
  expect(shapes.size).toBe(6);
  // The sixth took the first one's place.
  const inAir = bursting().sort((a, b) => b.userData.shot.time - a.userData.shot.time);
  const colors = inAir.map((mesh) => palette[mesh.userData.shot.first]!.getHexString());
  expect(colors.slice(0, 4)).toEqual(['ffa310', '1cf07a', '1f6dff', '8a24ff']);
});

test('lower qualities draw fewer sparks', () => {
  const counts = Object.values(LEVELS).map((quality) => {
    frame = { ...frame, quality };
    launched();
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
      run(1);
      fireworks.launch(PLAIN, 0);
      const { to } = latest();
      const seen = to.clone().project(camera);
      const [x, y] = [((seen.x + 1) / 2) * viewport.width, ((1 - seen.y) / 2) * viewport.height];
      expect(x > 60 && x < viewport.width - 60 && y > 60 && y < viewport.height * 0.4, `${x}, ${y}`).toBe(true);
      expect(panels.some(({ left, right, bottom }) => x > left - 40 && x < right + 40 && y < bottom + 40)).toBe(false);
      expect(to.y).toBeGreaterThan(-0.6);
    }
  }
  // The panels can reach further down than the sky does on a phone, and least far in the middle.
  const lists = [{ left: 20, right: 170 }, { left: 220, right: 370 }].map((side) => ({ ...side, top: 16, bottom: 400 }));
  fireworks.arrange([...lists, { left: 170, top: 16, right: 220, bottom: 337 }]);
  run(1);
  fireworks.launch(PLAIN, 0);
  const { to } = latest();
  expect(to.y).toBeCloseTo(camera.position.y);
  expect(Math.abs(to.clone().project(camera).x)).toBeLessThan(0.3);
});

test('it bursts no farther off than the setting allows, in the same place on the screen', () => {
  const places = [55, 20].map((farthest) => {
    setting.farthest = farthest;
    for (let i = 0; i < 4; i++) launched(); // Every fourth one bursts in the same place.
    const { to } = latest();
    expect(to.distanceTo(camera.position)).toBeLessThanOrEqual(farthest + 0.001);
    return to.clone().project(camera);
  });
  expect(places[1]!.x).toBeCloseTo(places[0]!.x);
  expect(places[1]!.y).toBeCloseTo(places[0]!.y);
});

test('behind a window, bursts stay in it, between the panels', () => {
  const window = { top: new Vector3(0, 8, -13), bottom: new Vector3(0, 1.9, -12) };
  Object.assign(setting, { window, valley: true, bursts: [0.2, 0.8] });
  // As in a long game, where the panels at the sides reach further down than the window does.
  const wide = [{ left: 20, top: 16, right: 0.31 * LAPTOP.width, bottom: 340 }, { left: 0.68 * LAPTOP.width, top: 16, right: 1260, bottom: 340 }];
  const narrow = [{ left: 12, top: 8, right: 191, bottom: 125 }, { left: 199, top: 8, right: 378, bottom: 179 }];
  for (const [viewport, panels] of [[LAPTOP, wide], [PHONE, narrow]] as const) {
    show(viewport);
    fireworks.arrange(panels);
    const { width, height } = viewport;
    const radius = Math.min(height * 0.125, width * 0.17);
    const yOf = (at: Vector3) => ((1 - at.clone().project(camera).y) / 2) * height;
    const places = new Set<number>();
    for (let i = 0; i < 4; i++) {
      run(1);
      fireworks.launch(PLAIN, 0);
      const { to } = latest();
      const [x, y] = [((to.clone().project(camera).x + 1) / 2) * width, yOf(to)];
      places.add(Math.round(x));
      expect(y).toBeGreaterThan(Math.max(yOf(window.top), 0) + radius * 0.85);
      expect(y).toBeLessThan(yOf(window.bottom) - radius * 0.79);
      expect(panels.some(({ left, right, bottom }) => x > left - radius * 0.85 && x < right + radius * 0.85 && y < bottom + radius * 0.6)).toBe(false);
    }
    expect(places.size).toBeGreaterThan(2);
  }
  // Where the panels leave no room, it is still in the window.
  show(LAPTOP);
  fireworks.arrange([{ left: 0, top: 0, right: 1280, bottom: 390 }]);
  run(1);
  fireworks.launch(PLAIN, 0);
  expect(latest().to.clone().project(camera).y).toBeGreaterThan(window.bottom.clone().project(camera).y);
});

test('it bursts in the same place while someone is zoomed in', () => {
  launched();
  const { to } = latest();
  const place = to.clone();
  for (let i = 0; i < 3; i++) launched(); // Every fourth one bursts in the same place.
  camera.setViewOffset(1280, 800, 100, 500, 320, 200);
  launched();
  expect(latest().to.distanceTo(place)).toBeLessThan(0.001);
});

test('with reduced motion, nothing moves, and the light comes and goes slowly', () => {
  frame = { ...frame, still: true };
  launched();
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

test('the main suits have the colors that were chosen in the look test', () => {
  const sparks = [0, 1, 2, 3, 4].map((suit) => {
    const [spark, heart] = [new Color(), new Color()];
    setSparkColors(suitLook(PLAIN, suit).colors[0]!, spark, heart);
    return [spark.getHexString(), heart.getHexString()];
  });
  expect(sparks).toEqual([['ff3200', 'ffa21c'], ['ffa310', 'fff0b8'], ['1cf07a', 'e6ff9a'], ['1f6dff', 'b8f0ff'], ['8a24ff', 'eec2ff']]);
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
          if (/^(Red|Tomato|Mahogany)$/.test(name)) expect(light.r > light.g * 2 && light.b < light.r * 0.06, name).toBe(true);
          if (/Pink$/.test(name)) expect(light.r > light.g && light.b > light.g, name).toBe(true);
          if (/^Yellow$/.test(name)) expect(light.g > light.r * 0.3 && light.b < light.r * 0.7, name).toBe(true);
        }
      }
    });
  }
});

test('its light on the table follows the flash', () => {
  launched();
  run(1.5);
  const light = effects.children.find((child) => child instanceof DirectionalLight)!;
  expect(light.color.getHex()).toBe(flash.color.value.getHex());
  expect(light.color.r).toBeGreaterThan(0.5);
  flash.position.value.set(1, 2, 3); // As a later step may.
  expect(light.position.toArray()).toEqual([1, 2, 3]);
});

test('a firework asks for smooth frames until its last ember is out', () => {
  expect(step(frame)).toBe(false);
  fireworks.launch(PLAIN, 0);
  expect(step(frame)).toBe(true);
  run(LIFETIME - 0.2);
  expect(step(frame)).toBe(true);
  run(0.2);
  expect(step(frame)).toBe(false);
});

test('seen from high above, a firework bursts at the horizon, but over a valley in the picture', () => {
  camera.lookAt(0, -4, -4);
  camera.updateMatrixWorld();
  const height = () => {
    launched();
    return latest().to.clone().project(camera).y;
  };
  expect(height()).toBeGreaterThan(1);
  Object.assign(setting, { valley: true });
  run(LIFETIME);
  expect(height()).toBeLessThan(0.9);
});
