/** Where something stands, and how far round it is turned from facing you. */
interface Spot {
  x: number;
  z: number;
  turn: number;
}

interface Stand extends Spot {
  size: number;
  /** The height that nothing may pass, even in a jump, so that you can see over it. Shrinks animals with tall ears. */
  below?: number;
  /** Swaps its left and right, so that it swings a golf club facing you and not away. */
  mirrored?: boolean;
  /** Where its name goes. Above raised arms, but no higher than `y`. */
  name?: { x: number; y?: number };
}

/**
 * Where things go for one shape of window and number of players. Distances are from the middle of the
 * table, x to the right and z towards you.
 */
export interface Layout {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  /** The size of the cards. */
  card: number;
  /** Clockwise from yours. */
  hands: Spot[];
  stacks: number;
  /** The draw pile. */
  pile: { x: number; z: number };
  /** Clear of the cards, as seen from the camera. `size` is its radius. */
  bomb: { x: number; z: number; size: number };
  /** Clockwise from you. The others stand right behind their hands and face the same way as the cards. */
  players: Stand[];
  /** The height of the letters of their names, in pixels. */
  letters: number;
  /** `aim` is the height it looks at, above the far side of the table. */
  camera: { y: number; z: number; aim: number };
  /** The view's least slope from its middle: up to its top edge, and across to its sides. */
  view: { up: number; across: number };
}

/** Its player stands as in the plan, except for what `player` says. `highest` is for the name. */
type Side = [x: number, z: number, turn: number, player?: { back?: number; size?: number; below?: number; highest?: number }];

interface Plan extends Omit<Layout, 'hands' | 'players' | 'letters'> {
  yours: [x: number, z: number];
  you: Omit<Stand, 'turn'>;
  /** Hands on the right, nearest first. The left mirrors them. */
  sides: Side[];
  /** The hand opposite, if there is one. */
  far?: number;
  /** How far the teammates at the sides and opposite stand behind their hands, and how big they are. */
  back: [side: number, far: number];
  sizes: [side: number, far: number];
  /** Moves names inwards, to stay on screen: the more a player is turned, the further. */
  inwards?: number;
  /** The limits for the players below the discards and the clue history. */
  first?: Pick<Stand, 'below' | 'name'>;
  last?: Pick<Stand, 'below' | 'name'>;
}

function layout({ yours, you, sides, far, back, sizes, inwards = 0, first, last, ...rest }: Plan, letters: number): Layout {
  const left = sides.map(([x, z, turn, player]) => ({ x: -x, z, turn, player }));
  const right = sides.map(([x, z, turn, player]) => ({ x, z, turn: -turn, player })).reverse();
  const opposite = far === undefined ? [] : [{ x: 0, z: far, turn: 0, player: undefined }];
  const hands = [{ x: yours[0], z: yours[1], turn: 0, player: undefined }, ...left, ...opposite, ...right];
  const players = hands.map(({ x, z, turn, player }, i): Stand => {
    if (i === 0) return { ...you, turn: Math.PI };
    const which = x ? 0 : 1;
    const { back: behind = back[which], size = sizes[which], below, highest } = player ?? {};
    const [dx, dz] = [Math.sin(turn) * behind, Math.cos(turn) * behind];
    const stand = { x: x - dx, z: z - dz, turn, size, below, mirrored: x < 0, name: { x: Math.sin(turn) * inwards, y: highest } };
    return { ...stand, ...(i === 1 && first), ...(i === hands.length - 1 && last) };
  });
  return { ...rest, hands, players, letters };
}

/** For windows wider than tall. */
const FOUR_WIDE: Plan = {
  table: { x: 6.1, z: 2.5 },
  card: 1,
  yours: [1.15, 2.05],
  sides: [[4.38, -0.7, 0.745]],
  far: -2.22,
  stacks: -1.21,
  pile: { x: -4.35, z: 0.98 },
  bomb: { x: 3.55, z: 1.5, size: 0.36 },
  you: { x: -1.95, z: 4.15, size: 1.1, below: 3 },
  back: [2.84, 2.93],
  sizes: [1.41, 1.64],
  last: { below: 4.16, name: { x: 1.9, y: 3.3 } },
  camera: { y: 6.6, z: 10.46, aim: 2.05 },
  view: { up: 0.46, across: 0.735 },
};
const WIDE: Record<number, Plan> = {
  2: {
    ...FOUR_WIDE,
    sides: [],
    far: -2.1,
    last: { below: 4.27, name: { x: 0, y: 4.25 } },
    yours: [1.29, 2.05],
    stacks: -1.13,
    pile: { x: -4.75, z: 0.2 },
    bomb: { x: 5.22, z: 0.22, size: 0.36 },
    you: { ...FOUR_WIDE.you, x: -2.2 },
  },
  3: {
    ...FOUR_WIDE,
    table: { x: 6.71, z: 2.59 },
    card: 0.948,
    sides: [[4.65, -0.77, 0.693]],
    far: undefined,
    yours: [1.3, 2.12],
    stacks: -0.95,
    pile: { x: -4.85, z: 0.85 },
    bomb: { x: 4.15, z: 1.7, size: 0.36 },
    you: { ...FOUR_WIDE.you, x: -2.2 },
  },
  4: FOUR_WIDE,
  5: {
    ...FOUR_WIDE,
    table: { x: 7.29, z: 2.77 },
    sides: [[5.4, -0.8, 0.808], [1.92, -2.17, 0.161, { below: 3.45, highest: 3.4 }]],
    far: undefined,
    yours: [1.11, 2.36],
    stacks: -0.93,
    pile: { x: -4.48, z: 0.42 },
    bomb: { x: 3.72, z: 1.7, size: 0.36 },
    you: { x: -1.78, z: 4.06, size: 0.95, below: 2.59 },
    first: { name: { x: 2, y: 2.25 } },
    last: { below: 3.3, name: { x: -2, y: 2.25 } },
    camera: { y: 5.81, z: 9.67, aim: 1.34 },
    view: { up: 0.444, across: 0.71 },
  },
};

/** Seen from higher up, so that the side hands can come further in without covering the far one. */
const FOUR_NARROW: Plan = {
  table: { x: 5.1, z: 2.83 },
  card: 1,
  yours: [0.8, 2.3],
  sides: [[3.36, -0.42, 0.71]],
  far: -2.46,
  stacks: 0.22,
  pile: { x: -3.93, z: 1.05 },
  bomb: { x: 3.33, z: 1.57, size: 0.36 },
  you: { x: -2.22, z: 3.65, size: 1.02, below: 2.85 },
  back: [2.4, 2.69],
  sizes: [1.2, 1.5],
  inwards: 1,
  camera: { y: 8.52, z: 8.8, aim: 3.1 },
  view: { up: 0.72, across: 0.5 },
};
const NARROW: Record<number, Plan> = {
  2: {
    ...FOUR_NARROW,
    table: { x: 5.4, z: 2.9 },
    sides: [],
    far: -2.4,
    yours: [1.2, 2.29],
    stacks: 0.23,
    pile: { x: -3.66, z: -0.13 },
    bomb: { x: 3.17, z: 0.39, size: 0.36 },
    you: { ...FOUR_NARROW.you, x: -2.3 },
  },
  3: {
    ...FOUR_NARROW,
    table: { x: 5.8, z: 2.83 },
    sides: [[2.7, -1.3, 0.535]],
    far: undefined,
    yours: [0.68, 2.23],
    stacks: -0.21,
    pile: { x: -3.53, z: 0.52 },
    bomb: { x: 3.66, z: 1.6, size: 0.32 },
    you: { x: -2.25, z: 4.02, size: 1.01, below: 2.83 },
    inwards: 1.27,
    camera: { y: 8, z: 10.01, aim: 2.92 },
    view: { up: 0.605, across: 0.47 },
  },
  4: FOUR_NARROW,
  5: {
    ...FOUR_NARROW,
    table: { x: 5.85, z: 2.97 },
    card: 0.886,
    sides: [[4.45, -0.31, 0.9, { back: 1.95, size: 0.98 }], [1.67, -1.61, 0.173]],
    far: undefined,
    yours: [2.07, 2.16],
    stacks: 0.5,
    pile: { x: -3.52, z: 0.38 },
    bomb: { x: 3.42, z: 0.63, size: 0.36 },
    you: { x: -2.6, z: 3.95, size: 1.18, below: 3.3 },
    inwards: 1.5,
    camera: { y: 9.6, z: 8.5, aim: 3.64 },
    view: { up: 0.8, across: 0.565 },
  },
};

export const layoutFor = (aspect: number, players: number): Layout =>
  aspect < 1.1 ? layout(NARROW[players]!, 12) : layout(WIDE[players]!, 14);
