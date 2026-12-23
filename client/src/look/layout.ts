interface Stand {
  x: number;
  z: number;
  turn: number;
  size: number;
  /** The height that nothing may pass, even in a jump, so that you can see over it. Shrinks animals with tall ears. */
  below?: number;
  /** Swaps its left and right, so that it swings a golf club facing you and not away. */
  mirrored?: true;
  /** Where its name goes. Above raised arms, but no higher than `y`. */
  name?: { x: number; y?: number };
}

/**
 * Where things go for one shape of window. Distances are from the middle of the table, x to the right
 * and z towards you.
 */
export interface Layout {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  yours: { x: number; z: number };
  stacks: number;
  far: number;
  /** The draw pile. */
  pile: { x: number; z: number };
  /** Clear of the cards, as seen from the camera. `size` is its radius. */
  bomb: { x: number; z: number; size: number };
  /** The right hand, turned in towards the middle but not all the way to you. The left one mirrors it. */
  side: { x: number; z: number; turn: number };
  /** The players, clockwise from you, each right behind their hand and facing the same way as its cards. */
  players: Stand[];
  /** The height of the letters of their names, in pixels. */
  letters: number;
  /** `aim` is the height it looks at, above the far side of the table. */
  camera: { y: number; z: number; aim: number };
  /** The view's least slope from its middle: up to its top edge, and across to its sides. */
  view: { up: number; across: number };
}

const WIDE: Layout = {
  table: { x: 6.1, z: 2.5 },
  yours: { x: 1.15, z: 2.05 },
  stacks: -1.21,
  far: -2.22,
  pile: { x: -4.35, z: 0.98 },
  bomb: { x: 3.55, z: 1.5, size: 0.36 },
  side: { x: 4.38, z: -0.7, turn: 0.745 },
  players: [
    { x: -1.95, z: 4.15, turn: Math.PI, size: 1.1, below: 3 },
    { x: -6.31, z: -2.79, turn: 0.745, size: 1.41, mirrored: true },
    { x: 0, z: -5.15, turn: 0, size: 1.64 },
    { x: 6.31, z: -2.79, turn: -0.745, size: 1.41, below: 4.16, name: { x: 1.9, y: 3.3 } },
  ],
  letters: 14,
  camera: { y: 6.6, z: 10.46, aim: 2.05 },
  view: { up: 0.46, across: 0.735 },
};

/** Seen from higher up, so that the side hands can come further in without covering the far one. */
const NARROW: Layout = {
  table: { x: 5.1, z: 2.83 },
  yours: { x: 0.8, z: 2.3 },
  stacks: 0.22,
  far: -2.46,
  pile: { x: -3.93, z: 1.05 },
  bomb: { x: 3.33, z: 1.57, size: 0.36 },
  side: { x: 3.36, z: -0.42, turn: 0.71 },
  players: [
    { x: -2.22, z: 3.65, turn: Math.PI, size: 1.02, below: 2.85 },
    { x: -4.93, z: -2.24, turn: 0.71, size: 1.2, mirrored: true, name: { x: 0.65 } },
    { x: 0, z: -5.15, turn: 0, size: 1.5 },
    { x: 4.93, z: -2.24, turn: -0.71, size: 1.2, name: { x: -0.65 } },
  ],
  letters: 12,
  camera: { y: 8.52, z: 8.8, aim: 3.1 },
  view: { up: 0.72, across: 0.5 },
};

export const layoutFor = (aspect: number): Layout => (aspect < 1.1 ? NARROW : WIDE);
