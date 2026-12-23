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
  /** The right hand, turned towards you. The left one mirrors it. */
  side: { x: number; z: number; turn: number };
  /** `aim` is the height it looks at, above the far side of the table. */
  camera: { y: number; z: number; aim: number };
  /** The view's least slope from its middle: up to its top edge, and across to its sides. */
  view: { up: number; across: number };
}

/** All three teammates' hands in a row across the table. */
const WIDE: Layout = {
  table: { x: 6.53, z: 2.4 },
  yours: 2.11,
  stacks: -0.92,
  far: -2.11,
  side: { x: 4.38, z: -1.2, turn: 0.4 },
  camera: { y: 5.6, z: 7.1, aim: 1.12 },
  view: { up: 0.594, across: 0.95 },
};

/** Seen from higher up, so that the side hands can stand in front of the far one. */
const NARROW: Layout = {
  table: { x: 4.65, z: 2.8 },
  yours: 2.33,
  stacks: 0.45,
  far: -2.33,
  side: { x: 2.44, z: -0.5, turn: 0.03 },
  camera: { y: 9.8, z: 7.65, aim: 4.18 },
  view: { up: 0.8, across: 0.56 },
};

export const layoutFor = (aspect: number): Layout => (aspect < 1.1 ? NARROW : WIDE);
