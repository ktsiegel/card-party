// Draws the lobby's animals as they act, just like their pictures there: animals.webp, and animals-in-tubes.webp for the river.

import { DirectionalLight, HalfFloatType, HemisphereLight, MathUtils, Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, RenderPipeline, RenderTarget, Scene, Vector3, WebGLCoordinateSystem, type WebGPURenderer } from 'three/webgpu';
import { renderOutput, texture, vec4 } from 'three/tsl';
import type { Avatar, AvatarAction, Hat } from '../../messages';
import { LAMPS } from '../animal-light';
import { RIVER } from '../river/course';
import { LOBBY_TUBES } from '../river/lobby-tubes';
import { makeTubes, type Tubes } from '../river/tubes';
import type { Frame, Groove } from '../setting';
import { type Animal, makeAnimal } from './act';
import { ANIMALS } from './animals';
import { makeFelt } from './material';
import type { Parts } from './rig';

/** Room round a picture for whatever an action swings or throws up, as shares of the picture's height. */
export const ROOM = { side: 0.25, top: 0.2, bottom: 0.04 };
/** How far the animals are turned in their pictures. */
const TURN = 0.22;
const FOV = 18;
/** How big an animal in a tube is and how far back it floats, which both change its light, and how much water there is around it. */
const [SIZE, BACK, WATER] = [1.41, -2.66, 1.72];

/** Where the pictures were taken. */
interface Studio {
  scene: Scene;
  camera: PerspectiveCamera;
  /** A picture's width as a share of its height, as `--shape` in style.css. */
  shape: number;
  lamps: { position: Vector3; color: [number, number, number] }[];
}

/** `tall` is how much of the world a picture shows from top to bottom, and `place` where the camera is from its middle, for how far off it has to be. */
function makeStudio(shape: number, tall: number, middle: Vector3, place: (far: number) => Vector3, sun: DirectionalLight, sky: HemisphereLight, lamps: Studio['lamps']): Studio {
  const scene = new Scene();
  sun.position.set(-2, 3, 4);
  scene.add(sun, sky);
  const camera = new PerspectiveCamera(FOV, shape, 1, 80);
  camera.layers.enableAll();
  camera.position.copy(middle).add(place(tall / 2 / Math.tan(MathUtils.degToRad(FOV / 2))));
  camera.lookAt(middle);
  return { scene, camera, shape, lamps };
}

const onDock = (): Studio =>
  makeStudio(2 / 3, 3.3, new Vector3(0, 1.5, 0), (far) => new Vector3(0, far * 0.12, far), new DirectionalLight('#ffe2c0', 1.6), new HemisphereLight('#cfdcff', '#806050', 1.2), [
    { position: new Vector3(-3.4, 3.6, 3.4), color: [2.25, 1.425, 0.825] },
    { position: new Vector3(3.6, 3.2, -1.6), color: [1.82, 1.12, 0.7] },
  ]);

function onRiver(): Studio {
  const down = MathUtils.degToRad(20);
  const studio = makeStudio(3 / 4, 3.36 * SIZE, new Vector3(0, 1.33 * SIZE, BACK), (far) => new Vector3(0, Math.sin(down) * far, Math.cos(down) * far), new DirectionalLight('#ffd2a0', 1.5), new HemisphereLight('#d8d4e8', '#806050', 1.25), [
    { position: new Vector3(-4.8, 5, 4.8), color: [3.36, 1.995, 1.05] },
    { position: new Vector3(5, 4.5, -2.2), color: [2.6, 1.5, 0.84] },
  ]);
  // Hides what is under water, and doesn't show itself.
  const material = new MeshBasicNodeMaterial();
  material.colorWrite = false;
  const water = new Mesh(new PlaneGeometry(60, 60), material);
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, RIVER, BACK);
  water.renderOrder = -1;
  studio.scene.add(water);
  return studio;
}

export interface Portraits {
  /** Starts an action the next time that the animal is drawn. */
  play(avatar: Avatar, action: AvatarAction): void;
  /**
   * Draws an animal in its hat, or `still` as in its picture, `width` by `height` device pixels with `ROOM` round it. With a `groove`,
   * it moves to the music while it isn't acting. Its shaders may not be ready the first few times.
   */
  draw(avatar: Avatar, hat: Hat | undefined, floating: boolean, frame: Pick<Frame, 'seconds' | 'delta' | 'still'> | 'still', width: number, height: number, groove?: Groove): void;
  /** The animal that was just drawn. Ask before anything else is drawn, though the answer comes a little later. */
  take(): Promise<ImageData>;
}

/**
 * These are other animals than those in the game, which stay as they are at the table. They are never drawn on the
 * renderer's own canvas: Safari counts each copy of a WebGPU canvas as a new frame of it, so that the animals would mix
 * with each other and with the scene.
 */
export function makePortraits(renderer: WebGPURenderer): Portraits {
  const kept = new Map<Avatar, Animal & { parts: Parts; tube?: Tubes }>();
  let studios: { dock: Studio; river: Studio } | undefined;
  // The game's own felt only sees the lights of its scene.
  const felt = makeFelt();

  const target = new RenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const seen = texture(target.texture);
  // Tone mapping is for the color itself, not for one that is mixed with nothing at the animal's edge. ImageData wants it like that too.
  pipeline.outputNode = vec4(renderOutput(vec4(seen.rgb.div(seen.a.max(0.001)), 1)).rgb, seen.a);
  const finished = new RenderTarget(1, 1, { depthBuffer: false });

  /** Those that may not stand as in their pictures now. */
  const moved = new Set<Avatar>();
  const keep = (avatar: Avatar) => {
    let animal = kept.get(avatar);
    if (!animal) {
      const parts = ANIMALS[avatar]();
      // The same as at the table, so that not all of them sway to the same side at once.
      animal = { ...makeAnimal(parts, Object.keys(ANIMALS).indexOf(avatar) * 7.3), parts };
      animal.body.traverse((part) => part instanceof Mesh && (part.material = felt));
      animal.body.rotation.y = TURN;
      kept.set(avatar, animal);
    }
    return animal;
  };

  return {
    play: (avatar, action) => keep(avatar).play(action),
    draw(avatar, hat, floating, frame, width, height, groove) {
      studios ??= { dock: onDock(), river: onRiver() };
      const { scene, camera, shape, lamps } = floating ? studios.river : studios.dock;
      const animal = keep(avatar);
      const { body, parts } = animal;
      scene.add(body);
      animal.wear(hat);
      if (frame === 'still') {
        // Lets it finish what it was doing.
        for (let i = moved.has(avatar) ? 45 : 0; i >= 0; i--) animal.update({ seconds: 0, delta: i && 0.1, still: true });
        moved.delete(avatar);
      } else {
        animal.update(frame, groove);
        moved.add(avatar);
      }
      body.position.set(0, 0, floating ? BACK : 0);
      body.scale.setScalar(floating ? SIZE : 1);
      if (floating) {
        if (!animal.tube) {
          animal.tube = makeTubes(1, [LOBBY_TUBES[avatar]], () => WATER);
          animal.tube.sit(0, body, parts);
        }
        animal.tube.update(0, () => {});
        // The picture itself rocks on the water (style.css).
        body.position.y = 0;
        body.rotation.set(0, TURN, 0);
      }
      const root = body.skeleton.bones[0]!;
      for (const part of root.children) if (part instanceof Mesh) part.visible = floating;

      const tall = height / (1 + ROOM.top + ROOM.bottom);
      const wide = tall * shape;
      camera.setViewOffset(wide, tall, (wide - width) / 2, -tall * ROOM.top, width, height);

      const before = LAMPS.map(({ position, color }) => [position.value.clone(), color.value.clone()] as const);
      const output = renderer.getRenderTarget();
      try {
        LAMPS.forEach(({ position, color }, i) => {
          position.value.copy(lamps[i]!.position);
          color.value.setRGB(...lamps[i]!.color);
        });
        target.setSize(width, height);
        finished.setSize(width, height);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(finished);
        pipeline.render();
      } finally {
        renderer.setRenderTarget(output);
        LAMPS.forEach(({ position, color }, i) => {
          position.value.copy(before[i]![0]);
          color.value.copy(before[i]![1]);
        });
        scene.remove(body);
      }
    },
    async take() {
      const { width, height } = finished;
      const pixels = await renderer.readRenderTargetPixelsAsync(finished, 0, 0, width, height);
      const image = new ImageData(width, height);
      const row = width * 4;
      // WebGL starts at the bottom.
      const upside = renderer.coordinateSystem === WebGLCoordinateSystem;
      for (let y = 0; y < height; y++) image.data.set(pixels.subarray(y * row, (y + 1) * row), (upside ? height - 1 - y : y) * row);
      return image;
    },
  };
}
