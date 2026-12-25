import { AdditiveBlending, Color, Group, MathUtils, Mesh, MeshBasicNodeMaterial, PlaneGeometry, PointLight, Sprite, SpriteNodeMaterial, Vector3 } from 'three/webgpu';
import { exp, positionGeometry, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import { makeQuiet } from '../../shaders';
import { type Frame, type Setting, TABLE_TOP } from '../setting';
import { flash, seededRandom, time, UNREFLECTED } from '../shared';
import { makeBody } from './body';
import { type Around, makeExplosion } from './explosion';
import { makeFountain, makePuffs } from './particles';

/** How much of the fuse is left after 0, 1, 2 and 3 wrong cards. The last bit is inside the collar. */
const FUSE = [1, 0.4, 0.15, 0.04] as const;
/** This many wrong cards end the game. */
export const STRIKES = 3;
/** Seconds for the fuse to burn to its next length, and for the bomb to swell before it goes off. */
const BURN = 1;
const BEAT = 0.75;
/** Seconds after which nothing moves or glows any more. */
const LONG_AGO = 99;
/** Seconds after a wrong card until the smoke is gone, and until the wreck of the third one lies still. */
const CALM = { smoke: 3, wreck: 12 };
/** Frames without a new shader before the pieces are made. More than the progress bar and the lobby's rehearsal wait for, so that both come first. */
const IDLE = 10;
/** The color of the blast's flash, at its brightest. */
const BLAST = new Color(0.7, 0.3, 0.08);
const SPARKS = 34;
const PUFFS = 9;

/** Says on its side how many more wrong cards it takes: 3, then 2, 1, and 0 as it goes off. */
export interface Bomb {
  group: Group;
  readonly strikes: number;
  /** Set while nobody may know how many cards were wrong: until the first strike, it says "?" in place of the lives left. */
  secret: boolean;
  /** The fuse is burning down after a wrong card. */
  readonly burning: boolean;
  /** True from the moment that the table breaks. */
  readonly exploded: boolean;
  /** How far the blast shakes the camera at the moment. */
  readonly shake: Vector3;
  /** Stands it on the table. Call it before the first frame, and once after the table or this spot has changed. `size` is its radius. The fuse reaches 2.4 times as far to the right. */
  place(spot: { x: number; z: number; size: number }): void;
  /**
   * Plays a wrong card: the fuse burns down to its next length. After the third, the bomb blows up the table. Call it once all cards have come
   * to rest, as everything flies from where it lies then.
   */
  strike(): void;
  /**
   * Shows a number of wrong cards at once, as after a reconnect. 0 starts again. Nothing happens if it is
   * the number already, so it may be called as often as you like.
   */
  show(strikes: number): void;
  /** Called every frame, after `place` and after the fireworks' step, which sets anew the flash that this adds to. Answers whether more than the fuse's flame moves. */
  update(frame: Frame): boolean;
}

/** A dark sheet over the whole picture. */
function makeVeil() {
  const dark = uniform(0);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false });
  material.vertexNode = vec4(positionGeometry.xy, 0, 1);
  material.colorNode = vec4(vec3(0.002, 0.003, 0.009), dark);
  const veil = new Mesh(new PlaneGeometry(2, 2), material);
  veil.renderOrder = 100;
  veil.frustumCulled = false;
  veil.layers.set(UNREFLECTED);
  veil.userData = { dark };
  return { veil, dark };
}

export function makeBomb(setting: Pick<Setting, 'table' | 'landing' | 'metalTable'>, around: Around): Bomb {
  const { body, collar, heat, paint, cut, fuseEnd } = makeBody();
  let { table } = setting;
  let explosion = makeExplosion(setting, around);
  /** One for the table of each setting used so far. */
  const explosions = new Map([[table, explosion]]);
  const { veil, dark } = makeVeil();

  // At the tip: a fountain of small sparks for as long as the fuse burns, and its glow.
  const tip = uniform(new Vector3());
  const sputter = uniform(1);
  const fountain = makeFountain(SPARKS, time.mul(1.7), tip, sputter);
  const spray = seededRandom(3);
  for (let i = 0; i < SPARKS; i++) {
    const angle = spray() * 6.28;
    const speed = 0.5 + spray() * 0.9;
    fountain.set(i, [0, 0, 0, i / SPARKS], [Math.cos(angle) * speed, 0.4 + spray() * 1.1, Math.sin(angle) * speed, 0.16 + spray() * 0.26], [1, 0.62, 0.2, 0.008]);
  }
  const glowMaterial = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const reach = uv().sub(0.5).length().mul(2);
  glowMaterial.colorNode = vec3(1, 0.5, 0.14).mul(exp(reach.mul(-6)).sub(Math.exp(-6)).max(0)).mul(2.4).add(vec3(1.4, 1.1, 0.6).mul(smoothstep(0.16, 0.05, reach)));
  const glow = new Sprite(glowMaterial);
  glow.layers.set(UNREFLECTED);
  // Only ever dimmed, as hiding a light recompiles every material.
  const light = new PointLight('#ff9d4a', 0);

  /** Seconds since the last wrong card. */
  const sinceStrike = uniform(LONG_AGO);
  // Always drawn, too small to see until there is some, so that its shader is ready for the first wrong card.
  const smoke = makePuffs(PUFFS, sinceStrike);

  const group = new Group();
  group.add(body, fountain.mesh, glow, light, smoke.mesh, explosion.group, veil);

  const shake = new Vector3();
  let size = 1;
  let strikes = 0;
  let exploded = false;
  /** The pieces are ready to fly. */
  let prepared = false;
  /** The wreck should show, but isn't ready. */
  let waiting = false;
  /** Set while the pieces still have to be made and drawn, so that the blast doesn't have to wait for that. It tells when to. */
  let cold: (() => boolean) | undefined = makeQuiet(IDLE);
  /** Set while they are drawn for that. It tells when their shaders are ready. */
  let warm: (() => boolean) | undefined;
  /** The share of the fuse that was left at the last wrong card. */
  let before = 1;
  const burnt = (): number => Math.min(1, sinceStrike.value / BURN);
  const lengthNow = (): number => before + (FUSE[strikes]! - before) * MathUtils.smoothstep(burnt(), 0, 1);
  return {
    group,
    get strikes() {
      return strikes;
    },
    secret: false,
    get burning() {
      return sinceStrike.value < BURN;
    },
    get exploded() {
      return exploded;
    },
    shake,
    place(spot) {
      size = spot.size;
      body.position.set(spot.x, TABLE_TOP, spot.z);
      body.scale.setScalar(size);
      // Everything else may have moved too, so the pieces have to be worked out again.
      if (!exploded) prepared = false;
      if (warm) explosion.clear();
      warm = undefined;
      cold = makeQuiet(IDLE);
    },
    strike() {
      if (strikes === STRIKES) return;
      before = lengthNow();
      strikes++;
      sinceStrike.value = 0;
      // Smoke rises from where the fuse was, behind the running flame.
      const random = seededRandom(strikes);
      const at = new Vector3();
      for (let i = 0; i < PUFFS; i++) {
        fuseEnd(before + (FUSE[strikes]! - before) * (i / (PUFFS - 1)), at);
        smoke.set(i, [at.x, at.y + size * 0.15, at.z, i * 0.11], [random() - 0.5, 0.5 + random() * 0.6, 0, 0.9 + random() * 0.7], [size * (0.38 + random() * 0.3), 0, 1.2, random()]);
      }
    },
    show(next) {
      // Nothing here may fail, as that would stop the whole picture.
      const count = MathUtils.clamp(Math.trunc(next) || 0, 0, STRIKES);
      if (count === strikes) return;
      strikes = count;
      prepared = false;
      explosion.clear();
      sinceStrike.value = LONG_AGO;
    },
    update({ seconds, delta, still, quality }) {
      if (setting.table !== table) {
        explosion.clear();
        explosion.group.removeFromParent();
        table = setting.table;
        explosion = explosions.get(table) ?? makeExplosion(setting, around);
        explosions.set(table, explosion);
        group.add(explosion.group);
        prepared = false;
        cold = makeQuiet(IDLE);
      }
      if (strikes < STRIKES) {
        if (cold?.()) {
          explosion.prepare(collar, body.position, quality);
          explosion.warmUp();
          warm = makeQuiet(2);
          cold = undefined;
        } else if (warm && !explosion.warmNext() && warm()) {
          explosion.clear();
          warm = undefined;
        }
      } else warm = undefined;
      sinceStrike.value += delta;
      /** Seconds since the blast, negative before it. */
      const age = strikes < STRIKES ? -LONG_AGO : sinceStrike.value - BURN - BEAT;
      if (strikes === STRIKES) {
        if (!prepared) explosion.prepare(collar, body.position, quality);
        prepared = true;
        explosion.workAhead(waiting ? 25 : 5);
      }
      exploded = age >= 0;
      body.visible = !exploded;
      // After a reconnect, the table is gone at once, and the wreck follows when it's ready.
      const jump = still || sinceStrike.value >= LONG_AGO;
      waiting = exploded && jump && !explosion.ready;
      if (waiting) explosion.vanish();
      else if (exploded) explosion.show(jump ? LONG_AGO : age);
      // With reduced motion, the picture fades to dark before the blast, and back once the wreck is ready.
      if (!exploded) dark.value = still ? Math.max(0, 1 + age / BEAT) : 0;
      else if (!waiting) dark.value = Math.max(0, dark.value - delta / BEAT);
      veil.visible = dark.value > 0;
      const jolt = still || !exploded ? 0 : 0.13 * Math.exp(-age * 4.5);
      shake.set(Math.sin(age * 47) * jolt, Math.sin(age * 61 + 1) * jolt, 0);

      // The tense moment: it ducks, then swells and trembles, glowing from within.
      const tense = still ? 0 : MathUtils.clamp(1 + age / BEAT, 0, 1);
      const swell = tense * tense * 0.3 - Math.sin(Math.min(1, tense * 2.5) * Math.PI) * 0.1;
      heat.value = tense ** 3;
      body.rotation.z = Math.sin(tense * 41) * 0.05 * tense;
      body.scale.set(size * (1 + swell * 0.8), size * (1 + swell), size * (1 + swell * 0.8));

      const burn = burnt();
      // The new number jumps out after a wrong card.
      paint(this.secret && !strikes ? undefined : STRIKES - strikes, still ? 1 : 1 + Math.sin(burn * Math.PI) * 0.3);
      const length = lengthNow();
      cut(length);
      fuseEnd(length, tip.value);
      // The flame leaps up while the fuse burns down.
      const leap = still ? 0 : Math.sin(burn * Math.PI);
      const flicker = 1 + Math.sin(seconds * 11) * 0.06 + Math.sin(seconds * 17.3) * 0.05;
      const lit = strikes < STRIKES || burn < 1;
      fountain.mesh.visible = glow.visible = lit;
      smoke.mesh.visible = !still;
      sputter.value = size * 2.6 * (1 + leap * 1.3);
      glow.scale.setScalar(size * (2.1 + leap * 1.4) * flicker);
      glow.position.copy(tip.value);
      if (exploded) {
        // One flash that only fades, which the lake and the mist catch too.
        const fading = still ? 0 : Math.exp(-age * 3.2);
        light.position.set(body.position.x * 0.45, 2.2, body.position.z);
        light.intensity = still ? 0 : 60 * fading + 7 * Math.exp(-age * 0.9);
        if (fading > flash.color.value.r) flash.position.value.copy(light.position);
        flash.color.value.add(BLAST.clone().multiplyScalar(fading));
      } else {
        light.position.copy(tip.value).y += size * 0.5;
        light.intensity = lit ? size * size * (3 + leap * 3) * flicker : 0;
      }
      return !!warm || waiting || sinceStrike.value < (strikes === STRIKES ? CALM.wreck : CALM.smoke);
    },
  };
}
