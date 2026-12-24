import { WebGPURenderer } from 'three/webgpu';
import { compileInBackground } from './shaders';

export interface RendererOptions {
  /** Skips WebGPU, to check the WebGL 2 fallback in a browser that has both. */
  forceWebGL?: boolean;
}

/**
 * Starts Three.js on WebGPU, or on WebGL 2 where WebGPU is missing (Three.js falls back itself).
 * Resolves to null if neither can start.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  options: RendererOptions = {},
): Promise<WebGPURenderer | null> {
  const renderer = new WebGPURenderer({ canvas, antialias: true, ...options });
  try {
    await renderer.init();
    compileInBackground(renderer);
    return renderer;
  } catch (error) {
    console.error('Neither WebGPU nor WebGL 2 could start.', error);
    return null;
  }
}
