/** How much work goes into the picture. The scene can change it while the game runs. */
export interface Quality {
  /** The width and height of the reflections, as a share of the picture's. */
  reflections: number;
}

/** The look test's own quality. */
export const FULL: Quality = { reflections: 0.5 };
