/** Phones report ratios of 3 or more; past 2 the extra pixels cost far more than they show. */
export const MAX_PIXEL_RATIO = 2;

export interface Viewport {
  width: number;
  height: number;
  pixelRatio: number;
}

/** Sizes the renderer for a canvas, in CSS pixels. Never returns zero, so aspect ratios stay finite. */
export function fitViewport(cssWidth: number, cssHeight: number, devicePixelRatio: number, maxPixelRatio = MAX_PIXEL_RATIO): Viewport {
  return {
    width: Math.max(1, cssWidth),
    height: Math.max(1, cssHeight),
    pixelRatio: Math.min(devicePixelRatio, maxPixelRatio),
  };
}

export function sameViewport(a: Viewport, b: Viewport): boolean {
  return a.width === b.width && a.height === b.height && a.pixelRatio === b.pixelRatio;
}
