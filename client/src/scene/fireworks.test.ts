import { getVariantByRecipe, START_CARD_RANK } from '@hanabi-live/game';
import { Color, DirectionalLight, Group, type InstancedBufferGeometry, Mesh, type Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test } from 'vitest';
import curated from '../../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json';
import '../../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import { suitLook } from '../suits';
import { BRIGHTEST, type Fireworks, GAP, makeFireworks, MOST, palette, setSparkColors, SPENT } from './fireworks';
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
  run(1);
  fireworks.launch(PLAIN, 0, rank);
  return latest().size;
};

test('a higher card makes a bigger firework, and a START card makes one like a 1', () => {
  // Every fourth one bursts in the same place.
  const upOrDown = getVariantByRecipe('r-y-g-b-p-t_updown')!;
  const sizes = [1, 2, 3, 4, 5, START_CARD_RANK].map((rank) => {
    run(1);
    fireworks.launch(upOrDown, 0, rank);
    const { size } = latest();
    for (let i = 0; i < 3; i++) launched(1);
    return size;
  });
  expect(sizes.slice(0, 5)).toEqual([...new Set(sizes.slice(0, 5))].sort((a, b) => a - b));
  expect(sizes[5]).toBe(sizes[0]);
});

test('a neutral firework is the same whatever was launched before it', () => {
  const after = (suit: number, rank: number) => {
    // The fourth bursts in the same place each time.
    for (let i = 0; i < 3; i++) {
      run(1);
      fireworks.launch(PLAIN, suit, rank);
    }
    run(1);
    fireworks.launchNeutral();
    return latest();
  };
  expect(after(0, 1)).toEqual(after(4, 5));
});

test('a card that is not one of the variant launches the neutral firework', () => {
  fireworks.launchNeutral();
  const { to, ...neutral } = latest();
  for (const [suit, rank] of [[0, NaN], [0, 1.5], [0, 6], [0, START_CARD_RANK], [NaN, 1], [5, 1], [-1, 1]] as const) {
    run(1);
    fireworks.launch(PLAIN, suit, rank);
    expect(latest(), `${suit}, ${rank}`).toMatchObject(neutral);
  }
});

test('fast launches never flash more than three times a second or cut off a fresh burst', () => {
  const starts: number[] = [];
  let now = 0;
  const times = new Map<Mesh, number>();
  for (let i = 0; i < 400; i++) {
    fireworks.launch(PLAIN, i % 5, 5);
    fireworks.launchNeutral();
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
    fireworks.launch(variant, suit, 5);
    shapes.add(latest().geometry);
    run(0.7);
  }
  expect(shapes.size).toBe(6);
  // The sixth took the first one's place.
  const inAir = bursting().sort((a, b) => b.userData.shot.time - a.userData.shot.time);
  const colors = inAir.map((mesh) => palette[mesh.userData.shot.first]!.getHexString());
  expect(colors.slice(0, 4)).toEqual(['ffa310', '1cf07a', '1f6dff', '8a24ff']);
  fireworks.launchNeutral();
  expect(shapes).not.toContain(latest().geometry);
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
      run(1);
      fireworks.launch(PLAIN, 0, 5);
      const { to } = latest();
      const seen = to.clone().project(camera);
      const [x, y] = [((seen.x + 1) / 2) * viewport.width, ((1 - seen.y) / 2) * viewport.height];
      expect(x > 60 && x < viewport.width - 60 && y > 60 && y < viewport.height * 0.4, `${x}, ${y}`).toBe(true);
      expect(panels.some(({ left, right, bottom }) => x > left - 40 && x < right + 40 && y < bottom + 40)).toBe(false);
      expect(to.y).toBeGreaterThan(-0.6);
    }
  }
  // The list of moves can reach further down than the sky does on a phone.
  fireworks.arrange([{ left: 20, top: 16, right: 316, bottom: 337 }]);
  run(1);
  fireworks.launch(PLAIN, 0, 5);
  const { to } = latest();
  expect(to.y).toBeCloseTo(camera.position.y);
  expect(to.clone().project(camera).x).toBeGreaterThan(0.6);
});

test('it bursts in the same place while someone is zoomed in', () => {
  launched(5);
  const { to } = latest();
  const place = to.clone();
  for (let i = 0; i < 3; i++) launched(5); // Every fourth one bursts in the same place.
  camera.setViewOffset(1280, 800, 100, 500, 320, 200);
  launched(5);
  expect(latest().to.distanceTo(place)).toBeLessThan(0.001);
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
  flash.position.value.set(1, 2, 3); // As a later step may.
  expect(light.position.toArray()).toEqual([1, 2, 3]);
});
