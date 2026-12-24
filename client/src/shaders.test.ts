import type { WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { showLoading } from './loading.ts';
import type { Frame } from './scene/setting.ts';
import { compileInBackground, drawOnce } from './shaders.ts';

/** Finishes what is being compiled, in order. */
const ready: (() => void)[] = [];
const compiled: string[] = [];
const backend = {
  createRenderPipeline(object: string, promises: Promise<void>[] | null) {
    compiled.push(object);
    promises!.push(new Promise((resolve) => ready.push(resolve)));
  },
};
compileInBackground({ backend } as unknown as WebGPURenderer);
const settle = () => new Promise((resolve) => setTimeout(resolve));

test('the bar fills as shaders get ready, and the scene shows once a few frames find nothing new', async () => {
  const bar = { style: { animation: '', width: '' } };
  const loading = { hidden: false, querySelector: () => bar, setAttribute() {} };
  let step = () => {};
  const again = showLoading({ onFrame: (each) => (step = () => each({} as Frame)) }, loading as unknown as HTMLElement);

  // Three.js gives no list outside `compileAsync`.
  for (const each of ['sky', 'water']) backend.createRenderPipeline(each, null);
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

  // Other scenery counts from 0.
  again();
  backend.createRenderPipeline('river', null);
  step();
  expect(bar.style.width).toBe('30%');
  expect(loading.hidden).toBe(false);
  ready.shift()!();
  await settle();
});

test('what is drawn once is drawn again when its own shaders are ready', async () => {
  backend.createRenderPipeline('other', null);
  const draw = vi.fn(() => {
    if (!compiled.includes('wood')) backend.createRenderPipeline('wood', null);
  });
  const drawn = drawOnce(draw);
  expect(draw).toHaveBeenCalledTimes(1);
  ready.pop()!();
  await drawn;
  expect(draw).toHaveBeenCalledTimes(2);
  await drawOnce(draw);
  expect(draw).toHaveBeenCalledTimes(3);
});
