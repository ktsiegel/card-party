/**
 * Where things go for one shape of window. Distances are from the middle of the table, x to the right
 * and z towards you.
 */
export interface Layout {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  yours: number;
  stacks: number;
  far: number;
  /** The draw pile. */
  pile: { x: number; z: number };
  /** The right hand, turned in towards the middle but not all the way to you. The left one mirrors it. */
  side: { x: number; z: number; turn: number };
  /** `aim` is the height it looks at, above the far side of the table. */
  camera: { y: number; z: number; aim: number };
  /** The view's least slope from its middle: up to its top edge, and across to its sides. */
  view: { up: number; across: number };
}

const WIDE: Layout = {
  table: { x: 6.1, z: 2.5 },
  yours: 2.22,
  stacks: -1.21,
  far: -2.22,
  pile: { x: -2.75, z: 1.2 },
  side: { x: 4.38, z: -0.7, turn: 0.745 },
  camera: { y: 6.6, z: 10.46, aim: 2.05 },
  view: { up: 0.46, across: 0.735 },
};

/** Seen from higher up, so that the side hands can come further in without covering the far one. */
const NARROW: Layout = {
  table: { x: 5.1, z: 2.83 },
  yours: 2.46,
  stacks: 0.43,
  far: -2.46,
  pile: { x: -3.35, z: 1.25 },
  side: { x: 3.36, z: -0.42, turn: 0.71 },
  camera: { y: 8.52, z: 8.8, aim: 3.1 },
  view: { up: 0.72, across: 0.5 },
};

export const layoutFor = (aspect: number): Layout => (aspect < 1.1 ? NARROW : WIDE);
