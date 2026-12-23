import {
  AdditiveBlending,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Sprite,
  SpriteNodeMaterial,
  Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, exp, float, Fn, mix, normalize, positionGeometry, smoothstep, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { flash, type Float, noise, ON_TABLE, seededRandom, UNREFLECTED, type Vec3, WATER_LEVEL } from './shared';
import { type SuitName, SUIT_NAMES, SUITS } from './suits';

/** Seconds from launch to burst, and from launch until the last ember is out. */
const RISE = 1.35;
const LIFETIME = 7;
/** Fireworks that can be in the air at once. Launching another reuses the oldest. */
const SLOTS = 6;
const SPARKS = 1000;
const EMBERS = 320;
/** How sharply the rising shell slows: 1 would be a steady climb. */
const CLIMB = 1.55;
const TRAIL_SEGMENTS = 9;
const PALMS = 17;
const GLITTER_TAIL = 0.09;

interface Style {
  /** Fraction of the sparks in the bright main shell; the rest are heart and glitter. */
  shell: number;
  heart: number;
  /** How far the shell reaches, and how much sparks differ from one another. */
  reach: number;
  spread: number;
  life: number;
  /** Seconds of flight each trail covers. */
  tail: number;
  width: number;
  brightness: number;
  twinkle: number;
  shape: 'ball' | 'ring' | 'palm';
}

/** A different firework for each suit, so they can be told apart without color. */
const STYLES: Record<SuitName, Style> = {
  red: { shell: 0.56, heart: 0.2, reach: 8.2, spread: 0.1, life: 2.7, tail: 0.95, width: 0.07, brightness: 0.8, twinkle: 0.25, shape: 'ball' },
  yellow: { shell: 0.42, heart: 0.12, reach: 6.9, spread: 0.35, life: 2.5, tail: 0.6, width: 0.066, brightness: 1, twinkle: 0.9, shape: 'ball' },
  green: { shell: 0.3, heart: 0.24, reach: 8, spread: 0.16, life: 3.1, tail: 1.3, width: 0.1, brightness: 0.72, twinkle: 0.15, shape: 'palm' },
  blue: { shell: 0.5, heart: 0.26, reach: 8, spread: 0.05, life: 2.8, tail: 0.34, width: 0.08, brightness: 1.35, twinkle: 0.2, shape: 'ring' },
  purple: { shell: 0.72, heart: 0.08, reach: 7, spread: 0.24, life: 4.3, tail: 1.25, width: 0.05, brightness: 0.55, twinkle: 0.5, shape: 'ball' },
};

interface SparkData {
  velocity: Float32Array;
  timing: Float32Array;
  look: Float32Array;
}

/** Works out every spark's launch speed, timing and look for one style. The GPU does the rest. */
function makeSparks(style: Style, seed: number): SparkData {
  const random = seededRandom(seed);
  const count = SPARKS + EMBERS;
  const data = { velocity: new Float32Array(count * 4), timing: new Float32Array(count * 4), look: new Float32Array(count * 4) };
  const direction = new Vector3();
  const palms = Array.from({ length: PALMS }, (_, i) => {
    // Evenly spread over the sphere, so no side of the burst is left bare.
    const y = 1 - ((i + 0.5) / PALMS) * 2;
    const angle = i * 2.4;
    return new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(Math.sqrt(1 - y * y)).setY(y);
  });
  const tilt = new Vector3(0.35, 1, 0.45).normalize();

  for (let i = 0; i < count; i++) {
    const ember = i >= SPARKS;
    const part = i / SPARKS;
    let drag = 1.7 + random() * 0.25;
    let reach: number;
    let birth = RISE;
    let life: number;
    let tail: number;
    let width: number;
    let hue: number;
    let twinkle: number;
    let brightness: number;
    onSphere(direction, random);
    if (ember) {
      // Shed by the rising shell on its way up.
      birth = ((i - SPARKS) / EMBERS) * RISE;
      [reach, life, tail, width, hue, twinkle, brightness] = [0.16 + random() * 0.3, 0.3 + random() ** 2 * 1.3, 0.16, 0.075, 1, 0.5, 2.4];
    } else if (part < style.shell) {
      if (style.shape === 'palm') direction.copy(palms[i % palms.length]!).addScaledVector(onSphere(new Vector3(), random), 0.09).normalize();
      if (style.shape === 'ring' && i % 5 < 2) {
        direction.addScaledVector(tilt, -direction.dot(tilt)).normalize();
        direction.multiplyScalar(1.22);
      }
      reach = style.reach * (1 - random() * style.spread) * (style.shape === 'ring' && i % 5 >= 2 ? 0.72 : 1);
      life = style.life * (0.75 + random() * 0.35);
      [tail, width, hue, twinkle, brightness] = [style.tail, style.width, random() * 0.12, style.twinkle, style.brightness];
    } else if (part < style.shell + style.heart) {
      reach = style.reach * (0.26 + random() * 0.12);
      life = style.life * (0.5 + random() * 0.2);
      [tail, width, hue, twinkle, brightness] = [0.3, 0.055, 1, 0.3, 0.9];
    } else {
      // Glitter that hangs in the air and crackles after the shell has faded.
      reach = style.reach * (0.3 + random() ** 0.5 * 0.75);
      drag = 2.6;
      life = style.life * (1 + random() * 0.55);
      [tail, width, hue, twinkle, brightness] = [GLITTER_TAIL, 0.075, 0.35 + random() * 0.65, 1, 2.1];
    }
    data.velocity.set([direction.x * reach * drag, direction.y * reach * drag, direction.z * reach * drag, drag], i * 4);
    data.timing.set([birth, life, tail, random()], i * 4);
    data.look.set([width, hue, twinkle, brightness], i * 4);
  }
  return data;
}

function onSphere(target: Vector3, random: () => number): Vector3 {
  const y = random() * 2 - 1;
  const angle = random() * Math.PI * 2;
  const ring = Math.sqrt(1 - y * y);
  return target.set(Math.cos(angle) * ring, y, Math.sin(angle) * ring);
}

const riseEase = (progress: number): number => 1 - (1 - progress) ** CLIMB;

/** Uniforms read from whichever firework is being drawn, so all of them share one material. */
interface Shot {
  age: number;
  from: Vector3;
  to: Vector3;
  spark: Vector3;
  heart: Vector3;
  /** 1 for full size. */
  size: number;
}

const NOWHERE: Shot = { age: LIFETIME, from: new Vector3(), to: new Vector3(), spark: new Vector3(), heart: new Vector3(), size: 1 };
const shotOf = (object: { userData: Record<string, unknown> } | null): Shot => (object?.userData.shot as Shot | undefined) ?? NOWHERE;

const age = uniform(0).onObjectUpdate(({ object }) => shotOf(object).age);
const size = uniform(1).onObjectUpdate(({ object }) => shotOf(object).size);
const from = uniform(new Vector3()).onObjectUpdate(({ object }) => shotOf(object).from);
const to = uniform(new Vector3()).onObjectUpdate(({ object }) => shotOf(object).to);
const sparkColor = uniform(new Vector3()).onObjectUpdate(({ object }) => shotOf(object).spark);
const heartColor = uniform(new Vector3()).onObjectUpdate(({ object }) => shotOf(object).heart);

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
  const distance = toCamera.length();
  const side = normalize(heading.cross(toCamera).add(vec3(0.00001, 0, 0)));
  // Long trails taper to a point behind a bright head. Glitter barely moves, so it is drawn as a dot.
  const taper = smoothstep(-0.02, 0.12, back).mul(back.mul(0.75).oneMinus());
  const dot = back.mul(back.oneMinus()).mul(4).max(0).sqrt();
  const wanted = look.x.mul(size).mul(tail.lessThan(GLITTER_TAIL + 0.01).select(dot, taper)).mul(mix(1, 0.55, spent));
  const thinnest = distance.mul(pixelAngle).mul(0.8);
  const width = wanted.max(thinnest).mul(alive.greaterThan(0).select(float(1), float(0)));

  const flicker = age.mul(seed.mul(9).add(13)).add(seed.mul(90)).sin().mul(0.5).add(0.5).pow(3).mul(2.6);
  const twinkling = mix(1, flicker, look.z.mul(smoothstep(0.25, 0.6, spent)));
  const heat = exp(elapsed.mul(-7));
  const cooled = mix(sparkColor, heartColor, look.y);
  // White-hot at the burst, then the suit's color, then a dull ember.
  const hue = mix(mix(cooled, heartColor.mul(1.3), heat.mul(0.8)), cooled.mul(vec3(0.9, 0.5, 0.3)), smoothstep(0.62, 1, spent).mul(0.6));
  const brightness = alive
    .mul(back.oneMinus().pow(1.6))
    .mul(twinkling)
    .mul(look.w)
    .mul(wanted.div(wanted.max(thinnest)))
    .mul(heat.mul(1.5).add(1.05).add(spent.mul(0.7)));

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
    const strength = risen.select(smoothstep(0, 0.12, age).mul(1.6), burst);
    const soft = exp(reach.mul(-4.5)).sub(Math.exp(-4.5)).max(0);
    return vec4(mix(sparkColor, heartColor, risen.select(float(1), exp(since.max(0).mul(-6)))).mul(soft.mul(strength)), 1);
  })();
  return material;
}

export interface Fireworks {
  group: Group;
  /** `size` is 1 for a burst that reaches about 8 units. */
  launch(suit: SuitName, target: Vector3, size?: number): void;
  update(delta: number, pixel: number): void;
  /** Draws every slot, unlit and invisible, so the first launch doesn't wait for shaders to compile. */
  warmUp(on: boolean): void;
}

export function makeFireworks(): Fireworks {
  const group = new Group();
  const recipes = Object.fromEntries(SUIT_NAMES.map((suit, i) => [suit, makeSparks(STYLES[suit], 100 + i)])) as Record<SuitName, SparkData>;
  const sparkMaterial = makeSparkMaterial();
  const glowMaterial = makeGlowMaterial();
  const count = SPARKS + EMBERS;

  // Trails run from x = 0 at the head to 1 at the tail, and y from -1 to 1 across.
  const trail = new PlaneGeometry(1, 2, TRAIL_SEGMENTS, 1);
  trail.translate(0.5, 0, 0);

  const slots = Array.from({ length: SLOTS }, () => {
    const shot: Shot = { age: LIFETIME, from: new Vector3(), to: new Vector3(), spark: new Vector3(), heart: new Vector3(), size: 1 };
    const geometry = new InstancedBufferGeometry();
    geometry.index = trail.index;
    geometry.setAttribute('position', trail.getAttribute('position'));
    const velocity = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    const timing = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    const look = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    geometry.setAttribute('aVelocity', velocity);
    geometry.setAttribute('aTiming', timing);
    geometry.setAttribute('aLook', look);
    geometry.instanceCount = count;
    const sparks = new Mesh(geometry, sparkMaterial);
    sparks.frustumCulled = false;
    const glow = new Sprite(glowMaterial);
    glow.layers.enable(UNREFLECTED);
    for (const object of [sparks, glow]) {
      object.layers.enable(ON_TABLE);
      object.userData.shot = shot;
      object.visible = false;
      group.add(object);
    }
    return { shot, sparks, glow, velocity, timing, look };
  });

  const light = new Color();
  const hue = new Vector3();
  return {
    group,
    launch(suit, target, size = 1) {
      const slot = slots.reduce((oldest, next) => (next.shot.age > oldest.shot.age ? next : oldest));
      const { shot } = slot;
      shot.age = 0;
      shot.size = size;
      shot.to.copy(target);
      shot.from.set(target.x * 0.8, WATER_LEVEL, target.z);
      shot.spark.setFromColor(light.set(SUITS[suit].spark));
      shot.heart.setFromColor(light.set(SUITS[suit].heart));
      const recipe = recipes[suit];
      for (const part of ['velocity', 'timing', 'look'] as const) {
        slot[part].array.set(recipe[part]);
        slot[part].needsUpdate = true;
      }
      slot.sparks.visible = slot.glow.visible = true;
    },
    update(delta, pixel) {
      pixelAngle.value = pixel;
      flash.color.value.setRGB(0, 0, 0);
      let strongest = 0;
      for (const { shot, sparks, glow } of slots) {
        if (!sparks.visible) continue;
        shot.age += delta;
        if (shot.age >= LIFETIME) {
          sparks.visible = glow.visible = false;
          continue;
        }
        const since = shot.age - RISE;
        glow.position.lerpVectors(shot.from, shot.to, riseEase(Math.min(1, shot.age / RISE)));
        glow.scale.setScalar(shot.size * (since < 0 ? 2.6 : 20 + 12 * (1 - Math.exp(-since * 2))));
        const level = since < 0 ? 0.035 * Math.min(1, shot.age * 6) : 1.5 * Math.exp(-since * 5) + 0.95 * Math.exp(-since * 0.95);
        light.setFromVector3(hue.lerpVectors(shot.spark, shot.heart, since < 0 ? 1 : 0.4 + 0.3 * Math.exp(-since * 4)));
        flash.color.value.add(light.multiplyScalar(level * Math.min(1, 0.35 + shot.size * 0.65)));
        if (level > strongest) {
          strongest = level;
          flash.position.value.copy(glow.position);
        }
      }
    },
    warmUp(on) {
      for (const { sparks, glow } of slots) sparks.visible = glow.visible = on;
    },
  };
}
