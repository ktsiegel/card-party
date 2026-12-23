import { WebGPURenderer } from 'three/webgpu';

/**
 * Starts Three.js on WebGPU, or on WebGL 2 where WebGPU is missing (Three.js falls back itself).
 * Resolves to null if neither can start.
 */
export async function createRenderer(canvas: HTMLCanvasElement): Promise<WebGPURenderer | null> {
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  try {
    await renderer.init();
    return renderer;
  } catch (error) {
    console.error('Neither WebGPU nor WebGL 2 could start.', error);
    return null;
  }
}
