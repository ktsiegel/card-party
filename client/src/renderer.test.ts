import { expect, test, vi } from 'vitest';
import { createRenderer } from './renderer';

// Runs the real Three.js fallback, so an upgrade that changes how it fails is caught here.
test('resolves to null when neither WebGPU nor WebGL 2 is available', async () => {
  vi.stubGlobal('navigator', {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const getContext = vi.fn(() => null);
  const canvas = { getContext, addEventListener() {}, style: {}, width: 300, height: 150 };

  await expect(createRenderer(canvas as unknown as HTMLCanvasElement)).resolves.toBeNull();

  expect(getContext).toHaveBeenCalledWith('webgl2', expect.anything());
  expect(logged).toHaveBeenCalledOnce();
});
