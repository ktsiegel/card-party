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
  /**
   * Where those who watch stand, in the order in which they fill up: across the table for a player, in the gaps between the
   * others. For someone who watches it is on your side, with you first.
   */
  watchers: Stand[];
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
interface Plan extends Omit<Layout, 'hands' | 'players' | 'watchers'> {
  yours: { x: number; z: number };
  you: Omit<Stand, 'turn'>;
  /** The hands on the left, nearest first. The right mirrors them. */
  sides: Side[];
  /** How far back the hand opposite you is, if there is one. */
  far: number | undefined;
  /** How far teammates stand behind their hands, and how big they are. */
  atSide: Usual;
  opposite: Usual & { below?: number };
  /** For the players: how far across and back those who watch stand, and how big they are. */
  behind: { across: number[]; z: number; size: number };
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
  behind: { across: [2.2, -2.2, 3.7, -3.7, 5.2], z: -5.55, size: 1.05 },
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
    behind: { ...FOUR_WIDE.behind, across: [0, 1.75, -1.75, 3.5, -3.5] },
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
    behind: { ...FOUR_WIDE.behind, across: [0, 4.4, -4.4, 5.75, -5.75] },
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
 * In windows with the height for it, the wide tables are seen from 14 degrees higher up, as cards that lie on the table
 * are easier to read from there. The cards in hands lean back by as much, or they would look shorter.
 */
function fromAbove(plan: Plan, players: number): Plan {
  const camera = players === 5 ? { y: 8, z: 8.18, aim: 0.01 } : { y: 8.97, z: 8.75, aim: 0.85 };
  // From there the others reach further up the picture. The arrow at a name has to fit below the panels.
  const [atSides, between] = players === 5 ? [2.64, 2.76] : [3.12, Infinity];
  const sides = plan.sides.map((side) => ({ ...side, player: { ...side.player, below: Math.abs(side.turn) > 0.5 ? atSides : between } }));
  // And you would sink out of it further back.
  const you = { ...plan.you, z: plan.you.z - 0.6 };
  return { ...plan, you, sides, opposite: { ...plan.opposite, below: 3.84 }, lean: 0.244, camera: { ...plan.camera, ...camera } };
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
  behind: { across: [1.75, -1.75, 3, -3, 4.2], z: -5.6, size: 0.85 },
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
    behind: { ...FOUR_NARROW.behind, across: [0, 1.3, -1.3, 2.6, -2.6] },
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
    behind: { ...FOUR_NARROW.behind, across: [0, 4.6, -4.6, 5.9, -5.9] },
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

function layout({ yours, you, sides, far, atSide, opposite, behind, inwards, ...rest }: Plan): Layout {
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
    // They look at the middle of the table.
    watchers: behind.across.map((x) => ({ x, z: behind.z, turn: -Math.atan2(x, -behind.z) * 0.8, size: behind.size, mirrored: x < 0 })),
  };
}

/**
 * How someone who watches sees a table: from further back, over their own shoulder and that of the player whose place they see
 * it from.
 */
function fromBehind({ camera, ...rest }: Layout, { back, up, aim, near }: { back: number; up: number; aim: number; near: Omit<Stand, 'turn'>[] }): Layout {
  return {
    ...rest,
    camera: { ...camera, y: camera.y + up, z: camera.z + back, aim: camera.aim + aim },
    watchers: near.map((stand) => ({ ...stand, turn: Math.PI + Math.atan2(stand.x, stand.z) * 0.6 })),
  };
}

const makeLayouts = (planFor: (players: number) => Plan): Map<number, Layout> => new Map([2, 3, 4, 5].map((players) => [players, layout(planFor(players))]));
const NARROW_LAYOUTS = makeLayouts((players) => NARROW[players]!);
const WIDE_LAYOUTS = makeLayouts((players) => fromAbove(WIDE[players]!, players));
const LOW_LAYOUTS = makeLayouts((players) => WIDE[players]!);

/** Where those who watch stand on their side of the table, you first. */
const NEAR: Omit<Stand, 'turn'>[] = [
  { x: -3.4, z: 4.6, size: 1.15 },
  { x: 5.2, z: 3.4, size: 1 },
  { x: -4.95, z: 3.6, size: 1 },
  { x: 6.9, z: 1.6, size: 1 },
  { x: -6.9, z: 1.6, size: 1 },
];
/** At a large table there is no room beside it, least of all for tubes. */
const NEAR_LARGE = NEAR.map((stand) => (Math.abs(stand.x) > 6 ? { ...stand, z: 3.4 } : stand));
const NEAR_NARROW: Omit<Stand, 'turn'>[] = [
  { x: 0.3, z: 4.5, size: 1 },
  { x: 2.4, z: 4.3, size: 0.9 },
  { x: -3.7, z: 3.6, size: 0.9 },
  { x: 3.9, z: 3.5, size: 0.9 },
  { x: -4.9, z: 3.4, size: 0.9 },
];
/** For each of the above, how those who watch see it. */
const WATCHED = new Map<Layout, Layout>([
  ...[...NARROW_LAYOUTS.values()].map((from) => [from, fromBehind(from, { back: 1.7, up: 1, aim: -0.3, near: NEAR_NARROW })] as const),
  ...[...WIDE_LAYOUTS.values()].map((from) => [from, fromBehind(from, { back: 1.5, up: 1, aim: -0.5, near: from.table.x > 6.5 ? NEAR_LARGE : NEAR })] as const),
  ...[...LOW_LAYOUTS.values()].map((from) => [from, fromBehind(from, { back: 1.7, up: 0.8, aim: -0.5, near: from.table.x > 6.5 ? NEAR_LARGE : NEAR })] as const),
]);

/**
 * `aspect` is the picture's width divided by its height. A wide table is seen from less high up if `low`, as on a phone
 * held sideways, or the moves would cover your cards. With `watching`, it is for someone who doesn't play. The same layout is
 * always the same object.
 */
export function layoutFor(aspect: number, players: number, low = false, watching = false): Layout {
  const found = (aspect < 1.1 ? NARROW_LAYOUTS : low ? LOW_LAYOUTS : WIDE_LAYOUTS).get(players);
  if (!found) throw new RangeError(`No table for ${players} players`);
  return watching ? WATCHED.get(found)! : found;
}
