import { type Color, Group, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, RenderPipeline, Scene, type Vector3 } from 'three/webgpu';
import { interleavedGradientNoise, pass, renderOutput, screenCoordinate, screenUV, smoothstep, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Stage } from '../stage';
import { LAMPS } from './animal-light';
import { CALM_SHADOWS, firstLevel, LEVELS, PACE, type Quality, TRIAL, watchFrames } from './quality';
import type { Frame, MakeSetting, Setting } from './setting';
import { time, UNREFLECTED } from './shared';

type Step = (frame: Frame) => boolean | void;

export interface GameScene {
  /** Always the one in use, so read its parts when they are needed instead of keeping them. */
  setting: Setting;
  /**
   * Swaps the surroundings and the table. The table's view and the bomb follow by themselves in the next frame. The rails
   * of the hands keep their old wood until the next game, so do it only between games.
   */
  useSetting(makeSetting: MakeSetting): void;
  /** Its owner places it and sets its `fov` in a step. The scene does the rest. */
  camera: PerspectiveCamera;
  /** Where the other parts of the game add what they draw. */
  cards: Group;
  animals: Group;
  effects: Group;
  /**
   * Runs a step in every frame, before the setting's own. Steps run in the order they were added. One answers `true` while
   * it moves something that should look smooth. When none does, frames come at half the rate, and shadows trail behind.
   */
  onFrame(step: Step): void;
  /** Fixes the quality. Without it, the scene picks a level for the device and lowers it if frames are slow. */
  setQuality(quality: Quality): void;
}

/** Where the clock starts. For someone who prefers reduced motion, the scene always shows this moment. */
const START = 20;

/** Seconds at the full rate after a step last asked for it. */
const TAIL = 0.1;

/** Bloom, a darker rim, tone mapping and dithering, over the finished picture. */
function makePipeline(renderer: Stage['renderer'], scene: Scene, camera: PerspectiveCamera): RenderPipeline {
  const seen = pass(scene, camera).getTextureNode('output');
  const lit = seen.rgb.add(bloom(seen, 0.36, 0.66, 0.9).rgb);
  // Bright red leans to orange and bright blue to cyan as they overexpose, as on film. Without this
  // the tone mapping fades them towards white, and red fireworks come out pink.
  const spill = lit.r.sub(lit.b.max(0.75)).max(0).mul(0.3).add(lit.b.sub(lit.r.max(0.75)).max(0).mul(0.28));
  const corner = screenUV.sub(0.5).length();
  const graded = lit.add(vec3(0, spill, 0)).mul(smoothstep(0.35, 0.95, corner).mul(0.55).oneMinus());
  // Noise finer than one step of screen color, so the dark sky doesn't show bands.
  const dither = interleavedGradientNoise(screenCoordinate.xy).sub(0.5).div(255);
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = vec4(renderOutput(vec4(graded, 1)).rgb.add(vec3(dither)), 1);
  return pipeline;
}

/**
 * Sets up the scene and runs the game's only animation loop. Call it once per page: nothing it makes is
 * ever freed. A setting is kept for when it is used again.
 */
export function startScene(stage: Stage, makeSetting: MakeSetting): GameScene {
  const { renderer } = stage;
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const camera = new PerspectiveCamera(60, 1, 0.3, 700);
  camera.layers.enable(UNREFLECTED);
  const [cards, animals, effects] = [new Group(), new Group(), new Group()];
  const scene = new Scene();
  scene.add(cards, animals, effects);
  const pipeline = makePipeline(renderer, scene, camera);

  /** Those used so far, and how each lights the animals. */
  const made = new Map<MakeSetting, { setting: Setting; lamps: { position: Vector3; color: Color }[] }>();
  function change(make: MakeSetting): Setting {
    let next = made.get(make);
    if (!next) {
      const setting = make(camera, renderer);
      const lamps = LAMPS.map(({ position, color }) => ({ position: position.value.clone(), color: color.value.clone() }));
      made.set(make, (next = { setting, lamps }));
    }
    next.lamps.forEach(({ position, color }, i) => {
      LAMPS[i]!.position.value.copy(position);
      LAMPS[i]!.color.value.copy(color);
    });
    scene.add(next.setting.group);
    return next.setting;
  }
  let current = change(makeSetting);
  // Three.js would do this for the picture, each reflection and the shadows. Once a frame is enough.
  scene.matrixWorldAutoUpdate = false;
  const setting = { ...current };

  let quality: Quality;
  /** Seconds that frames still come at the full rate. */
  let busy = 0;
  /** Frames since the shadows were drawn. */
  let age = 0;
  function setQuality(next: Quality): void {
    quality = next;
    setting.setQuality(next);
    busy = TRIAL;
  }
  const level = firstLevel();
  let watch: ReturnType<typeof watchFrames> | undefined = watchFrames(level);
  setQuality(LEVELS[level]);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const steps: Step[] = [];
  let seconds = START;
  let previous: number | undefined;
  void renderer.setAnimationLoop((now) => {
    if (previous !== undefined) {
      const passed = now - previous;
      if (passed < (busy > 0 ? PACE.busy : PACE.calm)) return;
      // Calm frames are slow on purpose.
      const lower = busy > 0 ? watch?.(passed) : null;
      if (lower) setQuality(LEVELS[lower]);
    }
    const viewport = stage.resize(quality);
    camera.aspect = viewport.width / viewport.height;
    const delta = Math.min(now - (previous ?? now), 100) / 1000;
    previous = now;
    const still = calm.matches;
    if (!still) seconds += delta;
    time.value = seconds;
    const frame = { seconds, delta, still, viewport, quality };
    busy = Math.max(0, busy - delta);
    for (const step of steps) if (step(frame)) busy = Math.max(busy, TAIL);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // While something moves in every frame, or it would fall into the shadow that it cast in the last one.
    const shadows = busy > 0 || ++age >= CALM_SHADOWS;
    if (shadows) age = 0;
    setting.update(frame, shadows);
    scene.updateMatrixWorld();
    pipeline.render();
  });

  return {
    setting,
    useSetting(make) {
      const old = current;
      current = change(make);
      if (current === old) return;
      scene.remove(old.group);
      // Not every setting has these, and without this the old one's would stay.
      Object.assign(setting, { sit: undefined, dry: undefined, snowballs: undefined, weights: undefined, valley: undefined, window: undefined, groove: undefined, celebrate: undefined, listen: undefined, wreck: undefined, attached: undefined }, current);
      setQuality(quality);
    },
    camera,
    cards,
    animals,
    effects,
    onFrame: (step) => void steps.push(step),
    setQuality(fixed) {
      watch = undefined;
      setQuality(fixed);
    },
  };
}
