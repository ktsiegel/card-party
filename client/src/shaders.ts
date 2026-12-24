// Has the browser compile shaders in the background, several at a time. Three.js would otherwise have it compile them
// one after another while the page stands still, which took six seconds on a laptop.

import type { WebGPURenderer } from 'three/webgpu';

interface Backend {
  createRenderPipeline(object: { pipeline: object }, promises: Promise<unknown>[] | null): void;
  destroyPipeline(pipeline: object): void;
}

/** What is being compiled now. */
const waiting = new Set<Promise<unknown>>();
let [started, finished] = [0, 0];

/** How much there has been to compile so far, and how much of that is ready to draw with. */
export const shaders = (): { started: number; finished: number } => ({ started, finished });

/** Call the result in every frame. It answers whether nothing was left to compile in the last few. */
export function makeQuiet(frames: number): () => boolean {
  let quiet = 0;
  return () => (quiet = started === finished ? quiet + 1 : 0) >= frames;
}

function wait(promise: Promise<unknown>): void {
  started++;
  waiting.add(promise);
  void promise.catch(console.error).then(() => {
    waiting.delete(promise);
    finished++;
  });
}

/**
 * Call this before the first frame. Three.js compiles in the background if it is given a list to put its promises in,
 * but only does so itself in `compileAsync`, which misses the shadows, reflections and glow of a whole frame. Until
 * its shader is ready, Three.js leaves an object out of the picture.
 */
export function compileInBackground({ backend }: WebGPURenderer): void {
  const target = backend as unknown as Backend;
  const compile = target.createRenderPipeline.bind(target);
  const destroy = target.destroyPipeline.bind(target);
  const compiling = new Map<object, Promise<unknown>>();
  target.createRenderPipeline = (object, promises) => {
    const own: Promise<unknown>[] = [];
    compile(object, own);
    own.forEach(wait);
    promises?.push(...own);
    const { pipeline } = object;
    if (own.length) compiling.set(pipeline, Promise.allSettled(own).then(() => compiling.delete(pipeline)));
  };
  // With WebGL, Three.js would wait forever for one that it destroyed too soon.
  target.destroyPipeline = (pipeline) => {
    const ready = compiling.get(pipeline);
    if (ready) void ready.then(() => destroy(pipeline));
    else destroy(pipeline);
  };
}

/** For something that is drawn only once: draws it, and again when the shaders are ready that it needed. */
export async function drawOnce(draw: () => void): Promise<void> {
  const before = new Set(waiting);
  draw();
  const needed = [...waiting].filter((each) => !before.has(each));
  if (!needed.length) return;
  const drawn = Promise.all(needed).then(draw);
  wait(drawn);
  await drawn;
}
