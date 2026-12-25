// Where everything on and around the table goes. Distances are from the middle of the table: x to the
// right, z towards you, and y up from the ground.

/** `turn` is how far round it is turned from facing you, in radians. */
export interface Spot {
  x: number;
  z: number;
  turn: number;
}

/** Where a player's animal stands. */
export interface Stand extends Spot {
  size: number;
  /** The height that nothing may pass, even in a jump, so that you can see over it. Shrinks animals with tall ears. */
  below?: number;
  /** Swaps its left and right, so that it swings a golf club towards you and not away. */
  mirrored?: boolean;
  /**
   * Where its name goes: `x` from where it stands, and above raised arms but no higher than `y`. `low` is for a picture
   * as low as a phone held sideways, for those with more room beside their ears than above them.
   */
  name?: { x: number; y?: number; low?: { x: number; y: number } };
}

export interface Layout {
  /** Half the table's width and depth. */
  table: { x: number; z: number };
  /** The size of the cards, which are 1 at their own size. Also for the stacks and the draw pile. */
  card: number;
  /** The middle of each hand, clockwise from yours. Cards look the way it is turned, and yours face away from you. */
  hands: Spot[];
  /** How far cards in hands lean back, towards a camera that looks down on them, in radians. */
  lean: number;
  /** The middle of the row of stacks is at 0 across, and here in depth. */
  stacks: number;
  /**
   * The signs of stacks that don't count up from 1. `z` is from the middle of the stack, as is `symbol`, where a stack
   * without cards shows its suit. `brief` ones say only what is next.
   */
  signs: { y: number; z: number; width: number; brief: boolean; symbol: number };
  /** The draw pile. */
  pile: { x: number; z: number };
  /** Clear of the cards, as seen from the camera. `size` is its radius. */
  bomb: { x: number; z: number; size: number };
  /** Clockwise from you. The others stand right behind their hands. */
  players: Stand[];
  /** The height of the letters of their names, in CSS pixels. */
  letters: number;
  /**
   * `aim` is the height it looks at, above the far side of the table. `up` and `across` are the least that must
   * be in view, as slopes from the middle of the picture to its top and its sides.
   */
  camera: { y: number; z: number; aim: number; up: number; across: number };
}

/** Its player stands as in the plan, except for what `player` says. `highest` is for the name. */
type Side = Spot & { player?: Partial<Usual> & { below?: number; highest?: number } };
/** `low` is how high its name may be in a low picture, and how far towards the edge of the picture. */
interface Usual {
  back: number;
  size: number;
  low?: { out: number; y: number };
}

/** A layout, with what follows from the places of the hands left out. */
interface Plan extends Omit<Layout, 'hands' | 'players'> {
  yours: { x: number; z: number };
  you: Omit<Stand, 'turn'>;
  /** The hands on the left, nearest first. The right mirrors them. */
  sides: Side[];
  /** How far back the hand opposite you is, if there is one. */
  far: number | undefined;
  /** How far teammates stand behind their hands, and how big they are. */
  atSide: Usual;
  opposite: Usual & { below?: number };
  /** Moves the names of players at the sides inwards, to stay on screen: the more a player is turned, the further. */
  inwards: number;
}

/** For windows wider than tall. */
const FOUR_WIDE: Plan = {
  table: { x: 6.1, z: 2.5 },
  card: 1,
  lean: 0,
  yours: { x: 1.15, z: 2.05 },
  sides: [{ x: -4.38, z: -0.7, turn: 0.745 }],
  far: -2.22,
  stacks: -1.21,
  // In front, where they cover a card's lower corner. There is no room behind.
  signs: { y: 0.2, z: 0.95, width: 1.03, brief: false, symbol: -0.25 },
  pile: { x: -4.35, z: 0.98 },
  bomb: { x: 3.55, z: 1.5, size: 0.36 },
  you: { x: -1.95, z: 4.15, size: 1.1, below: 3 },
  atSide: { back: 2.84, size: 1.41 },
  opposite: { back: 2.93, size: 1.64, below: 4.8 },
  inwards: 0,
  letters: 16,
  camera: { y: 6.6, z: 10.46, aim: 2.05, up: 0.46, across: 0.735 },
};
const WIDE: Record<number, Plan> = {
  2: {
    ...FOUR_WIDE,
    sides: [],
    far: -2.1,
    yours: { x: 1.29, z: 2.05 },
    stacks: -1.13,
    pile: { x: -4.75, z: 0.2 },
    bomb: { x: 5.22, z: 0.22, size: 0.36 },
    you: { ...FOUR_WIDE.you, x: -2.2 },
  },
  3: {
    ...FOUR_WIDE,
    far: undefined,
    table: { x: 6.71, z: 2.59 },
    card: 0.948,
    sides: [{ x: -4.65, z: -0.77, turn: 0.693 }],
    yours: { x: 1.3, z: 2.12 },
    stacks: -0.95,
    pile: { x: -4.85, z: 0.85 },
    bomb: { x: 4.15, z: 1.7, size: 0.36 },
    you: { ...FOUR_WIDE.you, x: -2.2 },
  },
  4: FOUR_WIDE,
  5: {
    ...FOUR_WIDE,
    far: undefined,
    table: { x: 7.29, z: 2.77 },
    sides: [
      { x: -5.4, z: -0.8, turn: 0.808, player: { below: 3.5, low: { out: 2.3, y: 2.75 } } },
      { x: -1.92, z: -2.17, turn: 0.161, player: { below: 3.45, highest: 3.4 } },
    ],
    yours: { x: 1.11, z: 2.36 },
    stacks: -0.93,
    pile: { x: -4.48, z: 0.42 },
    bomb: { x: 3.72, z: 1.7, size: 0.36 },
    you: { x: -1.78, z: 4.06, size: 0.95, below: 2.59 },
    camera: { y: 5.81, z: 9.67, aim: 1.34, up: 0.444, across: 0.71 },
  },
};

/**
 * In windows with the height for it, the wide tables are seen from 10 degrees higher up, as cards that lie on the table
 * are easier to read from there. The cards in hands lean back by as much, or they would look shorter.
 */
function fromAbove(plan: Plan, players: number): Plan {
  const camera = players === 5 ? { y: 7.41, z: 8.66, aim: 0.35 } : { y: 8.34, z: 9.3, aim: 1.16 };
  // From there the others reach further up the picture. The arrow at a name has to fit below the panels.
  const [atSides, between] = players === 5 ? [2.9, 3.04] : [3.43, Infinity];
  const sides = plan.sides.map((side) => ({ ...side, player: { ...side.player, below: Math.abs(side.turn) > 0.5 ? atSides : between } }));
  // And you would sink out of it further back.
  const you = { ...plan.you, z: plan.you.z - 0.6 };
  return { ...plan, you, sides, opposite: { ...plan.opposite, below: 4.22 }, lean: 0.175, camera: { ...plan.camera, ...camera } };
}

/** Seen from higher up, so that the side hands can come further in without covering the far one. */
const FOUR_NARROW: Plan = {
  table: { x: 5.1, z: 2.83 },
  card: 1,
  lean: 0,
  yours: { x: 0.8, z: 2.3 },
  sides: [{ x: -3.36, z: -0.42, turn: 0.71 }],
  far: -2.46,
  stacks: 0.22,
  signs: { y: 0.17, z: -0.93, width: 0.98, brief: true, symbol: 0 },
  pile: { x: -3.93, z: 1.05 },
  bomb: { x: 3.33, z: 1.57, size: 0.36 },
  you: { x: -2.22, z: 3.65, size: 1.02, below: 2.85 },
  atSide: { back: 2.4, size: 1.2 },
  opposite: { back: 2.69, size: 1.5 },
  inwards: 1,
  letters: 11.5,
  camera: { y: 8.52, z: 8.8, aim: 3.1, up: 0.72, across: 0.5 },
};
const NARROW: Record<number, Plan> = {
  2: {
    ...FOUR_NARROW,
    letters: 12,
    table: { x: 5.4, z: 2.9 },
    sides: [],
    far: -2.4,
    yours: { x: 1.2, z: 2.29 },
    stacks: 0.23,
    pile: { x: -3.66, z: -0.13 },
    bomb: { x: 3.17, z: 0.39, size: 0.36 },
    you: { ...FOUR_NARROW.you, x: -2.3 },
  },
  3: {
    ...FOUR_NARROW,
    far: undefined,
    letters: 12,
    table: { x: 5.8, z: 2.83 },
    sides: [{ x: -2.7, z: -1.3, turn: 0.535 }],
    yours: { x: 0.68, z: 2.23 },
    stacks: -0.21,
    pile: { x: -3.53, z: 0.52 },
    bomb: { x: 3.66, z: 1.6, size: 0.32 },
    you: { x: -2.25, z: 4.02, size: 1.01, below: 2.83 },
    inwards: 1.27,
    camera: { y: 8, z: 10.01, aim: 2.92, up: 0.605, across: 0.47 },
  },
  4: FOUR_NARROW,
  5: {
    ...FOUR_NARROW,
    far: undefined,
    table: { x: 5.85, z: 2.97 },
    card: 0.886,
    sides: [
      { x: -4.45, z: -0.31, turn: 0.9, player: { back: 1.95, size: 0.98 } },
      { x: -1.67, z: -1.61, turn: 0.173 },
    ],
    yours: { x: 2.07, z: 2.16 },
    stacks: 0.5,
    pile: { x: -3.52, z: 0.38 },
    bomb: { x: 3.42, z: 0.63, size: 0.36 },
    you: { x: -2.6, z: 3.95, size: 1.18, below: 3.3 },
    inwards: 1.5,
    camera: { y: 9.6, z: 8.5, aim: 3.64, up: 0.8, across: 0.565 },
  },
};

function layout({ yours, you, sides, far, atSide, opposite, inwards, ...rest }: Plan): Layout {
  const left = sides.map((side) => ({ usual: atSide, ...side }));
  const right = left.map((side) => ({ ...side, x: -side.x, turn: -side.turn })).reverse();
  const middle = far === undefined ? [] : [{ x: 0, z: far, turn: 0, usual: opposite, player: undefined }];
  const teammates = [...left, ...middle, ...right];
  const stands = teammates.map(({ x, z, turn, usual, player }): Stand => {
    const { back, size, below, highest, low } = { ...usual, ...player };
    return {
      x: x - Math.sin(turn) * back,
      z: z - Math.cos(turn) * back,
      turn,
      size,
      below,
      mirrored: x < 0,
      name: { x: Math.abs(turn) > 0.5 ? Math.sin(turn) * inwards : 0, y: highest, low: low && { x: Math.sign(x) * low.out, y: low.y } },
    };
  });
  return {
    ...rest,
    hands: [{ ...yours, turn: 0 }, ...teammates.map(({ x, z, turn }) => ({ x, z, turn }))],
    players: [{ ...you, turn: Math.PI }, ...stands],
  };
}

const makeLayouts = (planFor: (players: number) => Plan): Map<number, Layout> => new Map([2, 3, 4, 5].map((players) => [players, layout(planFor(players))]));
const NARROW_LAYOUTS = makeLayouts((players) => NARROW[players]!);
const WIDE_LAYOUTS = makeLayouts((players) => fromAbove(WIDE[players]!, players));
const LOW_LAYOUTS = makeLayouts((players) => WIDE[players]!);

/**
 * `aspect` is the picture's width divided by its height. A wide table is seen from less high up if `low`, as on a phone
 * held sideways, or the moves would cover your cards. The same layout is always the same object.
 */
export function layoutFor(aspect: number, players: number, low = false): Layout {
  const found = (aspect < 1.1 ? NARROW_LAYOUTS : low ? LOW_LAYOUTS : WIDE_LAYOUTS).get(players);
  if (!found) throw new RangeError(`No table for ${players} players`);
  return found;
}
