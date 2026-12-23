import type { WebGPURenderer } from 'three/webgpu';
import { createRenderer, type RendererOptions } from './renderer';
import { fitViewport, sameViewport, type Viewport } from './viewport';

export interface Stage {
  renderer: WebGPURenderer;
  /**
   * Call every frame. Resizes the drawing buffer, and returns the new viewport only when it changed.
   * `maxPixelRatio` lowers the usual limit, for slower devices.
   */
  resize(maxPixelRatio?: number): Viewport | null;
}

/**
 * Starts the renderer on a page's canvas. If graphics can't start, or are lost later, the canvas is
 * replaced by a message. Resolves to null if they can't start.
 */
export async function startStage(
  canvas: HTMLCanvasElement,
  message: HTMLElement,
  options?: RendererOptions,
): Promise<Stage | null> {
  function showMessage(text: string): void {
    canvas.hidden = true;
    message.textContent = text;
    message.hidden = false;
  }

  const renderer = await createRenderer(canvas, options);
  if (!renderer) {
    showMessage(
      'Hanabi needs WebGPU or WebGL 2 to draw its table, and this browser could not start either. ' +
        'Try updating your browser, or turning on hardware acceleration in its settings.',
    );
    return null;
  }

  // Assigning replaces Three.js's own handler, which logs the cause and blocks further rendering.
  // Three.js doesn't report a loss for an intentional dispose().
  const defaultDeviceLost = renderer.onDeviceLost;
  renderer.onDeviceLost = (info) => {
    defaultDeviceLost.call(renderer, info);
    void renderer.setAnimationLoop(null);
    showMessage('The graphics were interrupted. Reload the page.');
  };

  let current: Viewport | undefined;
  return {
    renderer,
    resize(maxPixelRatio) {
      // Checked every frame because no single event covers resizing, zooming and changing monitors.
      const next = fitViewport(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio, maxPixelRatio);
      if (current && sameViewport(current, next)) return null;
      current = next;
      renderer.setDrawingBufferSize(next.width, next.height, next.pixelRatio);
      return next;
    },
  };
}
