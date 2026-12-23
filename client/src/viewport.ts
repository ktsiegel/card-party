/** How sharp the picture may be. */
export interface Limits {
  /** The most device pixels for each CSS pixel, across and down. Phones report 3 or more; past 2 the rest hardly show. */
  pixelRatio: number;
  /** The most device pixels in all. A large window gets a lower ratio, or its buffers would fill the memory. */
  pixels: number;
}

/** A 16-inch laptop's whole screen fits in this at full sharpness. */
export const SHARPEST: Limits = { pixelRatio: 2, pixels: 8e6 };

export interface Viewport {
  width: number;
  height: number;
  pixelRatio: number;
}

/** Sizes the renderer for a canvas, in CSS pixels. Never returns zero, so aspect ratios stay finite. */
export function fitViewport(cssWidth: number, cssHeight: number, devicePixelRatio: number, limits = SHARPEST): Viewport {
  const width = Math.max(1, cssWidth);
  const height = Math.max(1, cssHeight);
  return { width, height, pixelRatio: Math.min(devicePixelRatio, limits.pixelRatio, Math.sqrt(limits.pixels / (width * height))) };
}

export function sameViewport(a: Viewport, b: Viewport): boolean {
  return a.width === b.width && a.height === b.height && a.pixelRatio === b.pixelRatio;
}
