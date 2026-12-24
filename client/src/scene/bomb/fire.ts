import { AdditiveBlending, Color, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4 } from 'three/webgpu';
import { exp, positionGeometry, positionWorld, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl';
import type { Landing } from '../setting';
import { type Float, noise, seededRandom, type Solid, UNREFLECTED } from '../shared';
import type { Hit } from './debris';
import { type From, makePuffs, makeRipples, makeSpray, type Move } from './particles';

/** The most of each: fireballs, black smoke, dust where heavy pieces land, and sparks. */
const [FLAMES, SMOKES, DUSTS, SPARKS] = [25, 16, 12, 340];
/** Drops in each splash. */
const DROPS = 16;
/** Seconds until the last ember is out. */
const OUT = 9;
/** How many animals the smoke thins out round. */
const ANIMALS = 5;
/** The five suits of a plain game, as it is a game of fireworks. */
const SPARK_COLORS = ['#ff3200', '#ffa310', '#1cf07a', '#1f6dff', '#8a24ff'].map((color) => new Color(color));
const EMBER = new Color('#ff8a2a');

export interface Fire {
  group: Group;
  /** Lays everything out for a blast. `table` is half its width and depth, and `share` how many of the particles to draw. */
  start(blast: Vector3, table: { x: number; z: number }, animals: Solid[], share: number): void;
  /** Shows the fire at an age in seconds, with dust and splashes for all that has landed so far. */
  show(age: number, thuds: Hit[], splashes: Hit[]): void;
}

/** Fire, smoke, sparks, splashes and burnt boards. */
export function makeFire({ water, deck }: Landing): Fire {
  // Without a deck, everything falls in the water.
  const mostSplashes = deck ? 14 : 44;
  const clock = uniform(-1);
  const core = uniform(new Vector3());
  const bodies = Array.from({ length: ANIMALS }, () => uniform(new Vector4()));
  const ground = deck ? 0 : water;
  let clear: Float = smoothstep(ground - 0.05, ground + 0.55, positionWorld.y);
  for (const body of bodies) clear = clear.mul(smoothstep(-0.1, 0.55, positionWorld.xz.sub(body.xy).length().sub(body.z).max(positionWorld.y.sub(body.w))));
  const puffs = makePuffs(FLAMES + SMOKES + DUSTS, clock, { core, glow: exp(clock.max(0).mul(-1.7)).mul(1.5), clear });
  const sparks = makeSpray(SPARKS, clock, deck);
  const drops = makeSpray(mostSplashes * DROPS, clock);
  const ripples = makeRipples(mostSplashes * 2, clock);

  const flat = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const waveMaterial = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const edge = positionGeometry.xz.length();
  waveMaterial.colorNode = vec3(1, 0.62, 0.32).mul(smoothstep(0.84, 0.95, edge).mul(smoothstep(1, 0.96, edge))).mul(clock.div(0.7).clamp(0, 1).oneMinus().pow(2)).mul(0.6);
  /** The shock wave, rushing out over the table. */
  const wave = new Mesh(flat, waveMaterial);
  wave.layers.set(UNREFLECTED);

  const scorchMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const at = positionGeometry.xz;
  const soot = noise(at.mul(0.55).add(0.3));
  // In rays, as the blast swept outwards.
  const rays = noise(vec2(at.y.atan(at.x).mul(0.48), edge.mul(0.06))).r.sub(0.5);
  const burnt = smoothstep(1, 0.2, edge.add(soot.r.sub(0.5).mul(1.1)).add(rays.mul(1.2))).mul(smoothstep(1, 0.7, edge));
  const embers = smoothstep(0.56, 0.7, soot.a).mul(exp(clock.mul(-0.45))).mul(smoothstep(0.75, 0.2, edge));
  scorchMaterial.colorNode = vec4(vec3(0.004, 0.003, 0.003).add(vec3(1.3, 0.22, 0.02).mul(embers)), burnt.mul(0.93));
  const scorch = new Mesh(flat, scorchMaterial);
  scorch.layers.set(UNREFLECTED);
  // Under all the other see-through things.
  scorch.renderOrder = -1;
  scorch.visible = !!deck;

  const burning = new Group().add(ripples.mesh, drops.mesh, puffs.mesh, sparks.mesh, wave);
  const group = new Group().add(burning, scorch);
  let [dusted, splashed] = [0, 0];
  /** How many of the hits have been dealt with. */
  let seen = { thuds: 0, splashes: 0 };
  return {
    group,
    start(blast, table, animals, share) {
      const random = seededRandom(31);
      bodies.forEach(({ value }, i) => {
        const { x, z, radius, top } = animals[i] ?? { x: 0, z: 0, radius: 0, top: -99 };
        value.set(x, z, radius * 0.85, top);
      });
      core.value.set(blast.x * 0.6, 1, blast.z * 0.6);
      const middle = blast.x * 0.45;

      const flames = Math.ceil(FLAMES * share);
      const clouds = Array.from({ length: flames + Math.ceil(SMOKES * share) }, (_, i): [From, Move, look: [number, number, number, number]] => {
        const angle = random() * 6.28;
        const [cos, sin, out, push] = [Math.cos(angle), Math.sin(angle), Math.sqrt(random()), 3 + random() * 7];
        if (i >= flames) {
          const low = i % 2;
          return [
            [middle + cos * out * table.x * 0.5, low ? 0.35 : 1.2, sin * out * table.z * 0.7 - 0.3, 0.12 + random() * 0.9],
            [cos * push * 0.6, low ? 0.6 : 3 + random() * 4, sin * push * 0.35, 2.4 + random() * 1.3],
            [0.95 + random() * 0.75, 0.12, 0.25 + random() * 0.3, random()],
          ];
        }
        return [
          // The first few hide the bomb as it vanishes.
          i < 6
            ? [blast.x + cos * 0.25, blast.y + 0.35, blast.z + sin * 0.25, -0.05]
            : [middle + cos * out * table.x * 0.32, 0.8 + random() * 0.5, blast.z * 0.5 + sin * out * 0.8, random() * 0.14],
          [cos * push * 1.35, 1.5 + random() * 9, sin * push * 0.7, 1.2 + random() * 1.3],
          [1 + random() * 0.95, 0.75 + random() * 0.35, 0, random()],
        ];
      });
      // Nearer ones are drawn over those behind them. The dust is low, so it goes first.
      puffs.reset(DUSTS + clouds.length);
      clouds.sort(([a], [b]) => a[2] - b[2]).forEach((cloud, i) => puffs.set(DUSTS + i, ...cloud));

      sparks.reset(Math.ceil(SPARKS * share));
      for (let i = 0; i < SPARKS; i++) {
        const angle = random() * 6.28;
        const lift = random() * 1.5;
        const speed = 4 + random() * 9;
        const ember = i % 5 < 2;
        const { r, g, b } = ember ? EMBER : SPARK_COLORS[i % SPARK_COLORS.length]!;
        sparks.set(
          i,
          [middle, 1.1, blast.z * 0.5, random() * 0.08],
          [Math.cos(angle) * Math.cos(lift) * speed, Math.sin(lift) * speed * 1.25 + 1.5, Math.sin(angle) * Math.cos(lift) * speed, ember ? 2 + random() * 2.6 : 0.8 + random() * 1.4],
          [r, g, b, 0.022],
        );
      }
      drops.reset(mostSplashes * DROPS);
      ripples.reset(mostSplashes * 2);
      [dusted, splashed] = [0, 0];
      seen = { thuds: 0, splashes: 0 };

      wave.position.set(blast.x, 0.95, blast.z);
      scorch.position.set(middle, 0.006, blast.z * 0.3);
      scorch.scale.set(table.x * 0.72, 1, table.z * 1.15);
    },
    show(age, thuds, splashes) {
      clock.value = age;
      burning.visible = age < OUT;
      if (!burning.visible) return;
      wave.scale.setScalar(age < 0 ? 0 : 0.5 + 8 * (1 - Math.exp(-age * 4)));
      for (const { time, x, z, weight } of thuds.slice(seen.thuds)) {
        if (dusted === DUSTS || weight < 0.3) continue;
        const random = seededRandom(dusted + 40);
        puffs.set(dusted++, [x, 0.25, z, time], [(random() - 0.5) * 1.6, 0.5, random() - 0.5, 1 + random() * 0.6], [0.45 + weight * 0.45, 0, 1.1, random()]);
      }
      for (const { time, x, z, weight } of splashes.slice(seen.splashes, mostSplashes)) {
        const random = seededRandom(splashed + 5);
        for (let i = 0; i < DROPS; i++) {
          const angle = random() * 6.28;
          const speed = 0.4 + random() * 1.2;
          drops.set(
            splashed * DROPS + i,
            [x + Math.cos(angle) * 0.3, water, z + Math.sin(angle) * 0.2, time],
            [Math.cos(angle) * speed, (2 + random() * 3.5) * (0.6 + weight * (deck ? 0.5 : 0.9)), Math.sin(angle) * speed, 0.6 + random() * 0.5],
            [0.32, 0.44, 0.58, deck ? 0.03 : 0.05],
          );
        }
        for (const second of [0, 1]) ripples.set(splashed * 2 + second, [x, water + 0.02 + splashed * 0.001, z, time + second * 0.35], [1.1 + weight * 1.3, (second ? 0.6 : 1) * (deck ? 1 : 0.35), 0, 2.2], []);
        splashed++;
      }
      seen = { thuds: thuds.length, splashes: splashes.length };
    },
  };
}
