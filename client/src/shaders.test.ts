import type { WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { showLoading } from './loading.ts';
import type { Frame } from './scene/setting.ts';
import { compileInBackground, drawOnce } from './shaders.ts';

/** Finishes what is being compiled, in order. */
const ready: (() => void)[] = [];
const compiled: string[] = [];
const destroyed: object[] = [];
const backend = {
  createRenderPipeline({ pipeline }: { pipeline: { name: string } }, promises: Promise<void>[] | null) {
    compiled.push(pipeline.name);
    promises!.push(new Promise((resolve) => ready.push(resolve)));
  },
  destroyPipeline: (pipeline: object) => void destroyed.push(pipeline),
};
compileInBackground({ backend } as unknown as WebGPURenderer);
/** Three.js gives no list outside `compileAsync`. */
const compile = (name: string): object => {
  const pipeline = { name };
  backend.createRenderPipeline({ pipeline }, null);
  return pipeline;
};
const settle = () => new Promise((resolve) => setTimeout(resolve));

test('the bar fills as shaders get ready, and the scene shows once a few frames find nothing new', async () => {
  const bar = { style: { animation: '', width: '' } };
  const loading = { hidden: false, querySelector: () => bar, setAttribute() {} };
  let step = () => {};
  const again = showLoading({ onFrame: (each) => (step = () => each({} as Frame)) }, loading as unknown as HTMLElement);

  ['sky', 'water'].forEach(compile);
  step();
  expect(bar.style.width).toBe('30%');
  ready.shift()!();
  await settle();
  step();
  expect(bar.style.width).toBe('65%');
  ready.shift()!();
  await settle();
  step();
  step();
  expect(loading.hidden).toBe(false);
  step();
  expect(loading.hidden).toBe(true);

  // Other scenery counts from 0, with what was still being compiled.
  compile('lantern');
  again();
  compile('river');
  step();
  expect(bar.style.width).toBe('0%');
  expect(loading.hidden).toBe(false);
  for (const width of ['50%', '100%']) {
    ready.shift()!();
    await settle();
    step();
    expect(bar.style.width).toBe(width);
  }
});

test('what is drawn once is drawn again when its own shaders are ready', async () => {
  compile('other');
  const draw = vi.fn(() => {
    if (!compiled.includes('wood')) compile('wood');
  });
  const drawn = drawOnce(draw);
  expect(draw).toHaveBeenCalledTimes(1);
  ready.pop()!();
  await drawn;
  expect(draw).toHaveBeenCalledTimes(2);
  await drawOnce(draw);
  expect(draw).toHaveBeenCalledTimes(3);
});

test('a pipeline that is dropped while it compiles is destroyed only after that', async () => {
  const pipeline = compile('wreck');
  backend.destroyPipeline(pipeline);
  await settle();
  expect(destroyed).toEqual([]);
  ready.pop()!();
  await settle();
  expect(destroyed).toEqual([pipeline]);
  backend.destroyPipeline(pipeline);
  expect(destroyed).toEqual([pipeline, pipeline]);
});
