import type { WebGPURenderer } from 'three/webgpu';
import { createRenderer, type RendererOptions } from './renderer';
import { fitViewport, sameViewport, type Limits, type Viewport } from './viewport';

/**
 * How long a new size must last before it is applied, in milliseconds. While someone drags the window's edge
 * the picture is stretched. New buffers for every step would fill the memory faster than it is freed.
 */
const SETTLED = 200;

export interface Stage {
  renderer: WebGPURenderer;
  /**
   * Call every frame. Keeps the drawing buffer the size of the canvas, within limits, once a new size has
   * settled. Returns the same object until then.
   */
  resize(limits?: Limits): Viewport;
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
      'This game needs WebGPU or WebGL 2 to draw its table, and this browser could not start either. ' +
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
  /** The size that the canvas has now, and when it got it. */
  let pending: Viewport | undefined;
  let since = 0;
  return {
    renderer,
    resize(limits) {
      // Checked every frame because no single event covers resizing, zooming and changing monitors.
      const next = fitViewport(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio, limits);
      if (current) {
        if (!pending || !sameViewport(pending, next)) {
          pending = next;
          since = performance.now();
        }
        if (sameViewport(current, next) || performance.now() - since < SETTLED) return current;
      }
      current = next;
      renderer.setDrawingBufferSize(next.width, next.height, next.pixelRatio);
      return next;
    },
  };
}
