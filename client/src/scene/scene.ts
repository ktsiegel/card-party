import { Group, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, RenderPipeline, Scene } from 'three/webgpu';
import { interleavedGradientNoise, pass, renderOutput, screenCoordinate, screenUV, smoothstep, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Stage } from '../stage';
import type { Viewport } from '../viewport';
import { firstLevel, LEVELS, type Quality, watchFrames } from './quality';
import type { Frame, MakeSetting, Setting } from './setting';
import { time, UNREFLECTED } from './shared';

export interface GameScene {
  setting: Setting;
  /** Its owner places it and sets its `fov`. The scene keeps its `aspect` right. */
  camera: PerspectiveCamera;
  /** Where the other parts of the game add what they draw. */
  cards: Group;
  animals: Group;
  effects: Group;
  /** Runs a step in every frame, before the setting's own. Steps run in the order they were added. */
  onFrame(step: (frame: Frame) => void): void;
  /** Fixes the quality. Without it, the scene picks a level for the device and lowers it if frames are slow. */
  setQuality(quality: Quality): void;
}

/** Where the clock starts. For someone who prefers reduced motion, the scene always shows this moment. */
const START = 20;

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

/** Sets up the scene and runs the game's only animation loop. */
export function startScene(stage: Stage, makeSetting: MakeSetting): GameScene {
  const { renderer } = stage;
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const camera = new PerspectiveCamera(60, 1, 0.3, 700);
  camera.layers.enable(UNREFLECTED);
  const setting = makeSetting(camera, renderer);
  const [cards, animals, effects] = [new Group(), new Group(), new Group()];
  const scene = new Scene();
  scene.add(setting.group, cards, animals, effects);
  const pipeline = makePipeline(renderer, scene, camera);

  let pixelRatio: number;
  function setQuality(quality: Quality): void {
    pixelRatio = quality.pixelRatio;
    setting.setQuality(quality);
  }
  const level = firstLevel();
  let watch: ReturnType<typeof watchFrames> | undefined = watchFrames(level);
  setQuality(LEVELS[level]);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const steps: ((frame: Frame) => void)[] = [];
  let viewport: Viewport | null = null;
  let seconds = START;
  let previous: number | undefined;
  void renderer.setAnimationLoop((now) => {
    if (previous !== undefined) {
      const lower = watch?.(now - previous);
      if (lower) setQuality(LEVELS[lower]);
    }
    const resized = stage.resize(pixelRatio);
    if (resized) {
      camera.aspect = resized.width / resized.height;
      camera.updateProjectionMatrix();
    }
    viewport = resized ?? viewport;
    if (!viewport) return;
    const delta = Math.min(now - (previous ?? now), 100) / 1000;
    previous = now;
    const still = calm.matches;
    if (!still) seconds += delta;
    time.value = seconds;
    const frame = { seconds, delta, still, viewport };
    for (const step of steps) step(frame);
    camera.updateMatrixWorld();
    setting.update(frame);
    pipeline.render();
  });

  return {
    setting,
    camera,
    cards,
    animals,
    effects,
    onFrame: (step) => void steps.push(step),
    setQuality(quality) {
      watch = undefined;
      setQuality(quality);
    },
  };
}
