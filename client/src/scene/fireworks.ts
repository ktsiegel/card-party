import type { Variant } from '@hanabi-live/game';
import {
  AdditiveBlending,
  Color,
  DirectionalLight,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MathUtils,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  type PerspectiveCamera,
  PlaneGeometry,
  Sprite,
  SpriteNodeMaterial,
  Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, exp, float, Fn, mix, normalize, positionGeometry, smoothstep, uniform, uniformArray, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { suitLook } from '../suits';
import type { Viewport } from '../viewport';
import { standIn } from './animal-light';
import type { GameScene } from './scene';
import type { Panel, Setting } from './setting';
import { flash, type Float, noise, ON_TABLE, seededRandom, type Vec3 } from './shared';

/** Fireworks that can be in the air at once. Another takes the place of the oldest. */
export const MOST = 5;
/** Seconds from launch to burst, and from launch until the last ember is out. */
export const RISE = 1.35;
export const LIFETIME = 7;
/** Seconds between launches, at least. More than three flashes a second can set off seizures. */
export const GAP = 0.4;
/** How old a firework must be before another takes its place, so that none is cut off while it is bright. */
export const SPENT = RISE + 2;
/** The moment that is shown, standing still, to someone who prefers reduced motion. */
const STILL_AGE = RISE + 1;
/** How far a burst of size 1 reaches. */
const REACH = 8;
/** Particles of one firework at the highest quality: those of the burst, and those shed on the way up. */
const SPARKS = 1000;
const EMBERS = 320;
/** The most light that all of them throw together, just over that of the brightest one. */
export const BRIGHTEST = 2.5;
/** How sharply the rising shell slows: 1 would be a steady climb. */
const CLIMB = 1.55;
const TRAIL_SEGMENTS = 9;
/** How many places across a window are tried for a burst. */
const SPOTS = 41;
const PALMS = 17;
const GLITTER_TAIL = 0.09;

interface Style {
  /** The shares of the sparks in the bright main shell and in its heart. The rest are glitter. */
  shell: number;
  heart: number;
  /** How far the shell reaches, and how much its sparks differ in that. */
  reach: number;
  spread: number;
  life: number;
  /** Seconds of flight that each trail covers. */
  tail: number;
  width: number;
  brightness: number;
  twinkle: number;
  shape: 'ball' | 'ring' | 'palm';
}

/** One for each suit of a variant, in order, so that they can be told apart without color. */
const STYLES: readonly Style[] = [
  { shell: 0.56, heart: 0.2, reach: 8.2, spread: 0.1, life: 2.7, tail: 0.95, width: 0.07, brightness: 0.8, twinkle: 0.25, shape: 'ball' },
  { shell: 0.42, heart: 0.12, reach: 6.9, spread: 0.35, life: 2.5, tail: 0.6, width: 0.066, brightness: 1, twinkle: 0.9, shape: 'ball' },
  { shell: 0.3, heart: 0.24, reach: 8, spread: 0.16, life: 3.1, tail: 1.3, width: 0.1, brightness: 0.72, twinkle: 0.15, shape: 'palm' },
  { shell: 0.5, heart: 0.26, reach: 8, spread: 0.05, life: 2.8, tail: 0.34, width: 0.08, brightness: 1.35, twinkle: 0.2, shape: 'ring' },
  { shell: 0.72, heart: 0.08, reach: 7, spread: 0.24, life: 4.3, tail: 1.25, width: 0.05, brightness: 0.55, twinkle: 0.5, shape: 'ball' },
  { shell: 0.6, heart: 0.1, reach: 8, spread: 0.6, life: 3, tail: GLITTER_TAIL, width: 0.14, brightness: 2.2, twinkle: 0.3, shape: 'ball' },
];

/** Works out the speed, timing and look of every spark of a style. The GPU does the rest. */
function makeSparks(style: Style, trail: PlaneGeometry): InstancedBufferGeometry {
  const random = seededRandom(100 + STYLES.indexOf(style));
  const count = SPARKS + EMBERS;
  const perSpark = () => new InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const [velocity, timing, look] = [perSpark(), perSpark(), perSpark()];
  const direction = new Vector3();
  const stray = new Vector3();
  const palms = Array.from({ length: PALMS }, (_, i) => {
    // Evenly spread over the sphere, so no side of the burst is left bare.
    const y = 1 - ((i + 0.5) / PALMS) * 2;
    const angle = i * 2.4;
    return new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(Math.sqrt(1 - y * y)).setY(y);
  });
  const tilt = new Vector3(0.35, 1, 0.45).normalize();

  for (let place = 0; place < count; place++) {
    // Mixes all kinds of sparks evenly, as lower qualities draw only the first ones.
    const i = (place * 817) % count;
    const part = i / SPARKS;
    let drag = 1.7 + random() * 0.25;
    let birth = RISE;
    let [reach, life, tail, width, heat, twinkle, brightness]: number[] = [];
    onSphere(direction, random);
    if (i >= SPARKS) {
      // Shed by the rising shell.
      birth = ((i - SPARKS) / EMBERS) * RISE;
      [reach, life, tail, width, heat, twinkle, brightness] = [0.16 + random() * 0.3, 0.3 + random() ** 2 * 1.3, 0.16, 0.075, 1, 0.5, 2.4];
    } else if (part < style.shell) {
      const inRing = style.shape === 'ring' && i % 5 < 2;
      if (style.shape === 'palm') direction.copy(palms[i % PALMS]!).addScaledVector(onSphere(stray, random), 0.09).normalize();
      if (inRing) direction.addScaledVector(tilt, -direction.dot(tilt)).normalize().multiplyScalar(1.22);
      reach = style.reach * (1 - random() * style.spread) * (style.shape === 'ring' && !inRing ? 0.72 : 1);
      life = style.life * (0.75 + random() * 0.35);
      [tail, width, heat, twinkle, brightness] = [style.tail, style.width, random() * 0.12, style.twinkle, style.brightness];
    } else if (part < style.shell + style.heart) {
      reach = style.reach * (0.26 + random() * 0.12);
      life = style.life * (0.5 + random() * 0.2);
      [tail, width, heat, twinkle, brightness] = [0.3, 0.055, 1, 0.3, 0.9];
    } else {
      // Glitter that hangs in the air and crackles after the shell has faded.
      reach = style.reach * (0.3 + random() ** 0.5 * 0.75);
      drag = 2.6;
      life = style.life * (1 + random() * 0.55);
      [tail, width, heat, twinkle, brightness] = [GLITTER_TAIL, 0.075, 0.35 + random() * 0.65, 1, 2.1];
    }
    // All are out before their firework is taken down.
    life = Math.min(life!, LIFETIME - birth);
    direction.multiplyScalar(reach! * drag);
    velocity.setXYZW(place, direction.x, direction.y, direction.z, drag);
    timing.setXYZW(place, birth, life, tail!, random());
    look.setXYZW(place, width!, heat!, twinkle!, brightness!);
  }

  const geometry = new InstancedBufferGeometry();
  geometry.index = trail.index;
  geometry.setAttribute('position', trail.getAttribute('position'));
  geometry.setAttribute('aVelocity', velocity);
  geometry.setAttribute('aTiming', timing);
  geometry.setAttribute('aLook', look);
  return geometry;
}

function onSphere(target: Vector3, random: () => number): Vector3 {
  const y = random() * 2 - 1;
  const angle = random() * Math.PI * 2;
  const ring = Math.sqrt(1 - y * y);
  return target.set(Math.cos(angle) * ring, y, Math.sin(angle) * ring);
}

/** The colors of the look test's fireworks, by the suit's color: of the sparks, and of the hot heart. */
const TUNED: Record<string, readonly [spark: string, heart: string]> = {
  '#ff2a1c': ['#ff3200', '#ffa21c'],
  '#ffe01a': ['#ffa310', '#fff0b8'],
  '#1ff03a': ['#1cf07a', '#e6ff9a'],
  '#3585ff': ['#1f6dff', '#b8f0ff'],
  '#ab4dff': ['#8a24ff', '#eec2ff'],
};
const WHITE = new Color(1, 1, 1);

/** Sets the colors of light for a suit's color. Dark ones glow more dimly, but even black can be seen. */
export function setSparkColors(color: string, spark: Color, heart: Color): void {
  const tuned = TUNED[color];
  if (tuned) {
    spark.set(tuned[0]);
    heart.set(tuned[1]);
    return;
  }
  spark.set(color);
  const strongest = Math.max(spark.r, spark.g, spark.b);
  const strength = 0.3 + 0.7 * Math.sqrt(strongest);
  spark.addScalar(0.002).multiplyScalar(1 / (strongest + 0.002));
  if (spark.r > 0.99 && spark.g >= spark.b && spark.b < 0.9) {
    // From red to yellow, bright light looks yellower than its color, and any blue in it looks pink.
    spark.g *= 0.5;
    spark.b *= 0.3;
    heart.setRGB(1, 0.31 + spark.g * 1.5, spark.g * 1.3);
  } else {
    spark.setRGB(spark.r ** 1.4, spark.g ** 1.4, spark.b ** 1.4);
    heart.lerpColors(spark, WHITE, 0.5);
  }
  spark.multiplyScalar(strength);
  heart.multiplyScalar(strength);
}

/** Omni has the most. */
const MOST_COLORS = 7;
/** Every firework's spark colors, then its heart colors. */
export const palette = Array.from({ length: MOST * MOST_COLORS * 2 }, () => new Color(0, 0, 0));
const paletteNode = uniformArray(palette, 'color');

/** One firework in the air. */
interface Shot {
  /** Seconds since launch, which goes on when `age` stands still for reduced motion. */
  time: number;
  age: number;
  /** From 0 to 1. It only changes for reduced motion. */
  fade: number;
  from: Vector3;
  to: Vector3;
  size: number;
  /** Its place in the palette, and how many colors it has. */
  first: number;
  colors: number;
  /** The averages of its colors, for the glow and for the light that it throws. */
  spark: Color;
  heart: Color;
}

/** Uniforms read from whichever firework is being drawn, so that all of them share the same materials. */
const shotOf = (frame: { object: { userData: Record<string, unknown> } | null }): Shot => frame.object!.userData.shot as Shot;
const age = uniform(0).onObjectUpdate((frame) => shotOf(frame).age);
const fade = uniform(0).onObjectUpdate((frame) => shotOf(frame).fade);
const from = uniform(new Vector3()).onObjectUpdate((frame) => shotOf(frame).from);
const to = uniform(new Vector3()).onObjectUpdate((frame) => shotOf(frame).to);
const size = uniform(1).onObjectUpdate((frame) => shotOf(frame).size);
const first = uniform(0).onObjectUpdate((frame) => shotOf(frame).first);
const colors = uniform(1).onObjectUpdate((frame) => shotOf(frame).colors);
const sparkColor = uniform(new Color()).onObjectUpdate((frame) => shotOf(frame).spark);
const heartColor = uniform(new Color()).onObjectUpdate((frame) => shotOf(frame).heart);

/** Height of one pixel at distance 1. Sparks are never drawn thinner than this, or they would flicker. */
const pixelAngle = uniform(0.001);

function makeSparkMaterial(): MeshBasicNodeMaterial {
  const velocity = attribute('aVelocity', 'vec4');
  const timing = attribute('aTiming', 'vec4');
  const look = attribute('aLook', 'vec4');
  const [birth, life, tail, seed] = [timing.x, timing.y, timing.z, timing.w];
  const drag = velocity.w;

  // Everything follows from the spark's age, so nothing is simulated or stored between frames.
  const climb = birth.div(RISE).clamp(0, 1);
  const origin = mix(from, to, climb.oneMinus().pow(CLIMB).oneMinus()).add(vec3(birth.mul(9).sin().mul(0.05), 0, 0));
  const pathAt = (t: Float): Vec3 => {
    const travel = exp(t.mul(drag).negate()).oneMinus().div(drag);
    const fall = t.sub(travel).div(drag).mul(-3.1);
    return origin.add(velocity.xyz.mul(travel).add(vec3(t.sub(travel).mul(0.32), fall, 0)).mul(size));
  };

  const elapsed = age.sub(birth);
  const back = positionGeometry.x; // 0 at the head of the trail, 1 at its end
  const at = elapsed.sub(back.mul(tail)).max(0).min(life);
  const spent = elapsed.div(life).clamp(0, 1);
  const alive = elapsed.greaterThan(0).select(float(1), float(0)).mul(smoothstep(1, 0.72, spent));

  const here = pathAt(at);
  const heading = pathAt(at.add(0.03)).sub(here);
  const toCamera = cameraPosition.sub(here);
  const side = normalize(heading.cross(toCamera).add(vec3(0.00001, 0, 0)));
  // Long trails taper to a point behind a bright head. Glitter barely moves, so it is drawn as a dot.
  const taper = smoothstep(-0.02, 0.12, back).mul(back.mul(0.75).oneMinus());
  const dot = back.mul(back.oneMinus()).mul(4).max(0).sqrt();
  const wanted = look.x.mul(size).mul(tail.lessThan(GLITTER_TAIL + 0.01).select(dot, taper)).mul(mix(1, 0.55, spent));
  const thinnest = toCamera.length().mul(pixelAngle).mul(0.8);
  const width = wanted.max(thinnest).mul(alive.greaterThan(0).select(float(1), float(0)));

  // Each of a suit's colors takes one slice of the burst, as mixed ones would add up to white.
  const slice = velocity.y.atan(velocity.x).div(Math.PI * 2).add(0.5).mul(colors).floor().min(colors.sub(1));
  const spark = paletteNode.element(first.add(slice).toInt()) as unknown as Node<'vec3'>;
  const heart = paletteNode.element(first.add(slice).add(MOST_COLORS).toInt()) as unknown as Node<'vec3'>;
  const flicker = age.mul(seed.mul(9).add(13)).add(seed.mul(90)).sin().mul(0.5).add(0.5).pow(3).mul(2.6);
  const twinkling = mix(1, flicker, look.z.mul(smoothstep(0.25, 0.6, spent)));
  const heat = exp(elapsed.mul(-7));
  const cooled = mix(spark, heart, look.y);
  // White-hot at the burst, then the suit's color, then a dull ember.
  const hue = mix(mix(cooled, heart.mul(1.3), heat.mul(0.8)), cooled.mul(vec3(0.9, 0.5, 0.3)), smoothstep(0.62, 1, spent).mul(0.6));
  const brightness = alive
    .mul(back.oneMinus().pow(1.6))
    .mul(twinkling)
    .mul(look.w)
    .mul(wanted.div(wanted.max(thinnest)))
    .mul(heat.mul(1.5).add(1.05).add(spent.mul(0.7)))
    .mul(fade);

  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  material.positionNode = here.add(side.mul(width).mul(positionGeometry.y));
  const across = varying(positionGeometry.y);
  material.colorNode = varying(hue.mul(brightness)).mul(across.abs().oneMinus().pow(1.3).mul(2));
  return material;
}

/** The glowing head of the rising shell, which becomes the flash and lit smoke of the burst. */
function makeGlowMaterial(): SpriteNodeMaterial {
  const material = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  material.colorNode = Fn(() => {
    const reach = uv().sub(0.5).length().mul(2);
    const since = age.sub(RISE);
    const risen = since.lessThan(0);
    // Smoke hangs where the shell burst, still lit by the falling sparks.
    const smoke = smoothstep(0.38, 0.66, noise(uv().mul(0.3).add(vec2(since.mul(0.008), since.mul(0.004)))).a);
    const burst = exp(since.max(0).mul(-9)).mul(1.5).add(exp(since.max(0).mul(-0.9)).mul(smoke.mul(0.3).add(0.05)));
    const strength = risen.select(smoothstep(0, 0.12, age).mul(1.6), burst).mul(fade);
    const soft = exp(reach.mul(-4.5)).sub(Math.exp(-4.5)).max(0);
    return vec4(mix(sparkColor, heartColor, risen.select(float(1), exp(since.max(0).mul(-6)))).mul(soft.mul(strength)), 1);
  })();
  return material;
}

type Size = Pick<Viewport, 'width' | 'height'>;

export interface Fireworks {
  /**
   * Only for a completed stack, or for the show once the game is won. In variants that hide the result, never launch one during
   * the game, as it would give that away. Nothing happens before the scene's first frame, or when launches
   * come faster than people play, as when a hidden tab catches up. That also keeps the flashes within the
   * limit of three a second, which the bomb's flash counts towards too.
   */
  launch(variant: Variant, suitIndex: number): void;
  /** What new fireworks should burst clear of. Call it whenever the page's panels change. */
  arrange(panels: readonly Panel[]): void;
}

export function makeFireworks({ camera, setting, effects, onFrame }: GameScene): Fireworks {
  // Trails run from x = 0 at the head to 1 at the tail, and y from -1 to 1 across.
  const trail = new PlaneGeometry(1, 2, TRAIL_SEGMENTS, 1).translate(0.5, 0, 0);
  const geometries = STYLES.map((style) => makeSparks(style, trail));
  const [sparkMaterial, glowMaterial] = [makeSparkMaterial(), makeGlowMaterial()];
  // The first frame draws all of them, black, so that the first launch doesn't wait for shaders to compile.
  const slots = Array.from({ length: MOST }, (_, i) => {
    const shot: Shot = {
      time: LIFETIME,
      age: LIFETIME,
      fade: 0,
      from: new Vector3(),
      to: new Vector3(),
      size: 1,
      first: i * MOST_COLORS * 2,
      colors: 1,
      spark: new Color(),
      heart: new Color(),
    };
    const [sparks, glow] = [new Mesh(geometries[i], sparkMaterial), new Sprite(glowMaterial)];
    sparks.frustumCulled = false;
    for (const object of [sparks, glow]) {
      object.layers.enable(ON_TABLE);
      object.userData.shot = shot;
    }
    effects.add(sparks, glow);
    return { shot, sparks, glow };
  });
  /** Lights the table and the cards. The animals' own material already has this light. */
  const light = standIn(new DirectionalLight('#ffffff', 1.1));
  // The same objects, so that the light also follows what later steps, such as the bomb's, do to the flash.
  light.color = flash.color.value;
  flash.position.value = light.position;
  effects.add(light);

  let viewport: Viewport | undefined;
  let panels: readonly Panel[] = [];
  let launches = 0;
  let sinceLaunch = GAP;

  /** The middle of a burst in the window, where the panels cover it least, in CSS pixels. */
  function aimAtWindow({ width, height }: Size, radius: number, { top, bottom }: NonNullable<Setting['window']>, camera: PerspectiveCamera): { x: number; y: number } {
    const heightOf = (edge: Vector3) => ((1 - edge.clone().project(camera).y) / 2) * height;
    const lowest = heightOf(bottom) - radius * 0.8;
    // The edges of a burst are faint, so they may be cut off a little.
    const highest = Math.min(Math.max(heightOf(top) + radius, radius * 0.9), lowest);
    const [from, to] = [setting.bursts[0]!, setting.bursts.at(-1)!];
    const places = Array.from({ length: SPOTS }, (_, i) => {
      const x = width * MathUtils.lerp(from, to, i / (SPOTS - 1));
      const over = panels.filter(({ left, right, top }) => left < x + radius * 0.9 && right > x - radius * 0.9 && top < height / 2);
      const clear = Math.max(highest, ...over.map(({ bottom }) => bottom + radius * 0.65));
      // It never leaves the window, even if it is then partly behind a panel.
      return { x, y: Math.min(clear, lowest), hidden: Math.max(0, clear - lowest) };
    });
    const least = Math.min(...places.map(({ hidden }) => hidden));
    const open = places.filter(({ hidden }) => hidden <= least + radius * 0.1);
    // Far from the one before, and never in a pattern.
    return open[Math.floor(((launches * 0.618 + 0.5) % 1) * open.length)]!;
  }

  /** Finds a place below the panels and above the water, and answers with the size there of a burst that fills it. */
  function aim({ width, height }: Viewport, target: Vector3, camera: PerspectiveCamera): number {
    const radius = Math.min(height * 0.125, width * 0.17);
    const places = setting.bursts.map((column) => {
      const x = width * column;
      const above = panels.filter(({ left, right, top }) => left < x + radius && right > x - radius && top < height / 2);
      return { x, y: Math.max(height * 0.17, ...above.map(({ bottom }) => bottom + radius * 0.65)) };
    });
    const highest = Math.min(...places.map(({ y }) => y));
    const open = places.filter(({ y }) => y === highest);
    // Level with the camera is the horizon. A burst that is all below it would be beside the table.
    const horizon = ((1 - camera.getWorldDirection(target).setY(0).add(camera.position).project(camera).y) / 2) * height;
    let { x, y } = open[launches % open.length]!;
    // If the panels reach that far down, part of it is behind the ones that reach least far.
    if (y > horizon + radius && !setting.valley) y = horizon;
    if (setting.window) ({ x, y } = aimAtWindow({ width, height }, radius, setting.window, camera));
    target.set((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    // As far off as a burst of that size on screen can be with its lowest sparks at the water.
    const spread = (radius * 2 * Math.tan(MathUtils.degToRad(camera.fov / 2))) / height;
    const distance = Math.min(setting.farthest, (camera.position.y - setting.landing.water) / Math.max(0.05, spread * 0.95 - target.y));
    target.multiplyScalar(distance).add(camera.position);
    return (spread * distance) / REACH;
  }

  function launch(variant: Variant, suitIndex: number): void {
    const { colors } = suitLook(variant, suitIndex);
    if (setting.celebrate) return setting.celebrate(colors);
    const { shot, sparks, glow } = slots[launches % MOST]!;
    if (!viewport || sinceLaunch < GAP || shot.time < SPENT) return;
    sinceLaunch = 0;
    shot.time = 0;
    // In the same place while someone is zoomed in.
    const whole = camera.clone();
    whole.clearViewOffset();
    shot.size = aim(viewport, shot.to, whole);
    shot.from.set(shot.to.x * 0.8, setting.landing.water, shot.to.z);
    shot.colors = colors.length;
    shot.spark.setRGB(0, 0, 0);
    shot.heart.setRGB(0, 0, 0);
    colors.forEach((color, i) => {
      const [spark, heart] = [palette[shot.first + i]!, palette[shot.first + MOST_COLORS + i]!];
      setSparkColors(color, spark, heart);
      shot.spark.add(spark);
      shot.heart.add(heart);
    });
    shot.spark.multiplyScalar(1 / colors.length);
    shot.heart.multiplyScalar(1 / colors.length);
    sparks.geometry = geometries[suitIndex]!;
    sparks.visible = glow.visible = true;
    launches++;
  }

  const thrown = new Color();
  let started = false;
  onFrame((frame) => {
    viewport = frame.viewport;
    sinceLaunch += frame.delta;
    pixelAngle.value = (2 * Math.tan(MathUtils.degToRad(camera.fov / 2))) / viewport.height;
    for (const geometry of geometries) geometry.instanceCount = Math.round((SPARKS + EMBERS) * frame.quality.particles);
    // Whatever else flashes adds to this in a later step.
    flash.color.value.setRGB(0, 0, 0);
    let strongest = 0;
    let burning = false;
    for (const { shot, sparks, glow } of slots) {
      shot.time += frame.delta;
      if (shot.time >= LIFETIME) {
        sparks.visible = glow.visible = !started;
        continue;
      }
      burning = true;
      shot.age = frame.still ? STILL_AGE : shot.time;
      shot.fade = frame.still ? MathUtils.smoothstep(shot.time, 0, 2) * (1 - MathUtils.smoothstep(shot.time, 3, LIFETIME)) : 1;
      const since = shot.age - RISE;
      const climb = 1 - (1 - Math.min(1, shot.age / RISE)) ** CLIMB;
      glow.position.lerpVectors(shot.from, shot.to, climb);
      glow.scale.setScalar(shot.size * (since < 0 ? 2.6 : 20 + 12 * (1 - Math.exp(-since * 2))));
      const level = shot.fade * (since < 0 ? 0.035 * Math.min(1, shot.age * 6) : 1.5 * Math.exp(-since * 5) + 0.95 * Math.exp(-since * 0.95));
      thrown.lerpColors(shot.spark, shot.heart, since < 0 ? 1 : 0.4 + 0.3 * Math.exp(-since * 4));
      flash.color.value.add(thrown.multiplyScalar(level * Math.min(1, 0.35 + shot.size * 0.65)));
      if (level > strongest) {
        strongest = level;
        flash.position.value.copy(glow.position);
      }
    }
    // Many bursts at once would turn the whole night grey.
    const { r, g, b } = flash.color.value;
    flash.color.value.multiplyScalar(BRIGHTEST / Math.max(BRIGHTEST, r, g, b));
    started = true;
    return burning;
  });

  return {
    launch,
    arrange(next) {
      panels = next;
    },
  };
}
