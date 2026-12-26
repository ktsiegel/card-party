// Someone flips the table over a game that isn't over: it turns over once in the air and lands on its feet again, while
// the cards fly all over the place. Then they gather in the draw pile, and the next game is dealt from there.

import { type Group, InstancedMesh, MathUtils, Matrix4, Mesh, type Object3D, Quaternion, Sprite, Vector3 } from 'three/webgpu';
import { CARD } from './cards';
import type { Layout, Stand } from './layout';
import { type Frame, type Setting, TABLE_TOP } from './setting';
import { seededRandom, type Solid, unflip } from './shared';
import { onPile } from './table-pieces';

/** Seconds from the start until the table leaves the floor, until it is back on its feet, until the cards start to gather, and until all are on the pile. */
export const FLIP = { heave: 0.5, land: 1.8, gather: 2.2, end: 2.85 } as const;
const AIR = FLIP.land - FLIP.heave;
/** How high the middle of the table rises, and the bomb, which is lighter. */
const [RISE, TOSS] = [2.8, 5];
/** Half the table's height, with its legs. */
const HALF = TABLE_TOP / 2;
/** Seconds that the table rocks for after it has landed, and how far, in radians. */
const [ROCK, TILT] = [0.35, 0.035];
/** How fast cards fall, and how long one takes to get to the pile. */
const [GRAVITY, HOME] = [13, 0.42];
/** How thick what lies on the floor is, for each card on top of the one before it. */
const LAYER = 0.004;

/** A card in the air. `move` puts it at a place in the world. */
interface Loose {
  move(place: Matrix4): void;
  size: number;
  from: Vector3;
  turn: Quaternion;
  speed: Vector3;
  /** It spins around this, so many radians a second, and has come to rest like `flat` when it lands. */
  axis: Vector3;
  spin: number;
  flat: Quaternion;
  /** Where it comes down, and how many seconds after it was thrown. */
  to: Vector3;
  falls: number;
  /** When it sets off for its place in the pile. */
  leaves: number;
  home: Matrix4;
}

export interface TableFlip {
  /** Until `stop`, also once all cards are on the pile. */
  readonly running: boolean;
  /** The table has left the floor. */
  readonly heaved: boolean;
  /** All cards are on the pile, so it is time to show the next game and to `stop`. */
  readonly over: boolean;
  /** How far the table's landing shakes the camera at the moment. */
  readonly shake: Vector3;
  /** Someone who stands here flips the table with all that is on it. No card may be on its way any more. */
  start(by: Pick<Stand, 'x' | 'z'>, layout: Layout): void;
  /** Puts everything back as it was, at once. */
  stop(): void;
  /** Called every frame, after everything else that moves the cards or the bomb. */
  update(frame: Pick<Frame, 'delta'>): void;
}

const isCard = ({ geometry }: Mesh): boolean => {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { x, z } = geometry.boundingBox!.getSize(new Vector3());
  return Math.abs(z - CARD.thickness) < 0.002 && Math.abs(x - CARD.width) < 0.02;
};
const isSolid = ({ material }: Mesh): boolean => [material].flat().every(({ transparent }) => !transparent);

/** What is drawn in an object, but not what hangs on that. */
const partsIn = (object: Object3D): (Mesh | Sprite)[] =>
  !object.visible ? [] : object instanceof Mesh || object instanceof Sprite ? [object] : object.children.flatMap(partsIn);

/** Where the table is, compared to where it stands: `share` of its way through the air, from the side of `near`, which is 1 or -1. */
function tableAt(seconds: number, near: number, lean: number, { x: wide, z: deep }: Layout['table']): Matrix4 {
  const share = MathUtils.clamp((seconds - FLIP.heave) / AIR, 0, 1);
  const after = MathUtils.clamp((seconds - FLIP.land) / ROCK, 0, 1);
  const rock = after > 0 && after < 1 ? TILT * Math.sin(after * Math.PI * 2) * (1 - after) : 0;
  // Slowly at first, as the far feet are still on the floor.
  const angle = near * (Math.PI * 2 * MathUtils.lerp(share, MathUtils.smoothstep(share, 0, 1), 0.35) - rock);
  const height = 4 * RISE * share * (1 - share);
  // The side where they stand comes up first.
  const roll = lean * 0.16 * Math.sin(share * Math.PI);
  // Never through the floor.
  const lowest = Math.abs(Math.sin(angle)) * deep + Math.abs(Math.cos(angle)) * HALF + Math.abs(Math.sin(roll)) * wide;
  const turn = new Matrix4().makeRotationZ(roll).multiply(new Matrix4().makeRotationX(-angle));
  return turn.setPosition(0, Math.max(HALF + height, lowest), 0).multiply(new Matrix4().makeTranslation(0, -HALF, 0));
}

/** `bomb` and all in `cards` is on the table. */
export function makeTableFlip({ cards, setting }: { cards: Group; setting: Pick<Setting, 'table' | 'attached' | 'landing'> }, bomb: Object3D, animals: () => Solid[]): TableFlip {
  let running = false;
  let seconds = 0;
  /** Which side it is flipped from, back or front, and how far to the right, from -1 to 1. */
  let [near, lean] = [1, 0];
  let layout: Layout | undefined;
  /** What goes with the table as if it were nailed to it, and where it belongs in the world. */
  let fixed: { part: Object3D; place: Matrix4; inwards: Matrix4 }[] = [];
  let loose: Loose[] = [];
  /** Shadows and lights on the wood, and numbers, which mean nothing in the air. */
  let marks: Object3D[] = [];
  /** Where the copies of what is drawn many times were. */
  let copies: { mesh: InstancedMesh; places: ArrayLike<number> }[] = [];
  const shake = new Vector3();
  const [place, spot, turn, size] = [new Matrix4(), new Vector3(), new Quaternion(), new Vector3()];

  /** Puts something at a place in the world, whatever its own position says. */
  function put(part: Object3D, inwards: Matrix4, at: Matrix4): void {
    part.matrixAutoUpdate = false;
    part.matrix.multiplyMatrices(inwards, at);
    part.matrixWorldNeedsUpdate = true;
  }

  function release(part: Object3D): void {
    part.matrixAutoUpdate = true;
    part.updateMatrix();
    part.matrixWorldNeedsUpdate = true;
  }

  const inwardsOf = ({ parent }: Object3D): Matrix4 => (parent ? parent.matrixWorld.clone().invert() : new Matrix4());

  /** Where a card thrown from somewhere comes down, clear of the animals. */
  function landing(from: Vector3, random: () => number): Vector3 {
    const { x: wide, z: deep } = layout!.table;
    const { water, deck } = setting.landing;
    // All around the table, but mostly on the far side of whoever flips it, and in view.
    const to = new Vector3(from.x * 0.3 + (random() * 2 - 1) * wide, 0, -near * deep * (0.2 + random() * 1.3) + (random() - 0.5) * deep * 1.6);
    to.x = MathUtils.clamp(to.x, -wide * 1.15, wide * 1.15);
    to.z = MathUtils.clamp(to.z, -deep * 1.9, deep * 1.55);
    for (const { x, z, radius } of animals()) {
      const away = new Vector3(to.x - x, 0, to.z - z);
      const room = radius + CARD.height * 0.6;
      if (away.length() < room) to.add(away.setLength(room - away.length()));
    }
    const dry = deck && to.x > deck.left && to.x < deck.right && to.z > deck.back && to.z < deck.front;
    to.y = (dry ? 0 : water) + 0.02;
    return to;
  }

  function throwCard(at: Matrix4, move: Loose['move'], index: number, random: () => number): void {
    const [from, start, scale] = [new Vector3(), new Quaternion(), new Vector3()];
    at.decompose(from, start, scale);
    const to = landing(from, random);
    to.y += index * LAYER;
    const up = 6.5 + random() * 3.5;
    const falls = (up + Math.sqrt(up ** 2 + 2 * GRAVITY * (from.y - to.y))) / GRAVITY;
    const speed = new Vector3((to.x - from.x) / falls, up, (to.z - from.z) / falls);
    const flat = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), random() * Math.PI * 2).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), random() < 0.5 ? Math.PI / 2 : -Math.PI / 2));
    const axis = new Vector3(random() - 0.5, (random() - 0.5) * 0.5, random() - 0.5).normalize();
    loose.push({ move, size: scale.x, from, turn: start, speed, axis, spin: (random() < 0.5 ? -1 : 1) * (5 + random() * 6), flat, to, falls, leaves: 0, home: new Matrix4() });
  }

  function start(by: Pick<Stand, 'x' | 'z'>, next: Layout): void {
    stop();
    layout = next;
    running = true;
    seconds = 0;
    near = Math.sign(by.z) || 1;
    lean = MathUtils.clamp(by.x / next.table.x, -1, 1);
    const random = seededRandom(47);
    for (const each of [cards, bomb, ...setting.table, ...(setting.attached ?? [])]) each.updateWorldMatrix(true, true);
    const fix = (part: Object3D): void => void fixed.push({ part, place: part.matrixWorld.clone(), inwards: inwardsOf(part) });
    for (const part of [...setting.table, ...(setting.attached ?? [])]) if (part.visible) fix(part);
    for (const part of partsIn(cards)) {
      if (part instanceof Sprite || !isSolid(part)) marks.push(part);
      else if (!isCard(part)) fix(part);
      else if (part instanceof InstancedMesh) {
        copies.push({ mesh: part, places: part.instanceMatrix.array.slice() });
        const inwards = part.matrixWorld.clone().invert();
        for (let i = 0; i < part.count; i++) {
          part.getMatrixAt(i, place);
          throwCard(place.clone().premultiply(part.matrixWorld), (at) => {
            part.setMatrixAt(i, place.multiplyMatrices(inwards, at));
            part.instanceMatrix.needsUpdate = true;
          }, loose.length, random);
        }
      } else {
        const inwards = inwardsOf(part);
        throwCard(part.matrixWorld, (at) => put(part, inwards, at), loose.length, random);
      }
    }
    // The ones on top go first, and all are there in the end.
    const count = loose.length;
    loose.forEach((card, i) => {
      card.leaves = FLIP.gather + ((FLIP.end - FLIP.gather - HOME) * (count - 1 - i)) / Math.max(1, count - 1);
      card.home = onPile(next, count - i).multiply(new Matrix4().makeRotationX(Math.PI));
    });
  }

  function stop(): void {
    if (!running) return;
    running = false;
    for (const { part } of fixed) release(part);
    release(bomb);
    for (const { mesh, places } of copies) {
      mesh.instanceMatrix.array.set(places);
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const mark of marks) mark.visible = true;
    // Cards that were thrown one by one.
    cards.traverse((part) => void (part instanceof Mesh && !part.matrixAutoUpdate && release(part)));
    [fixed, loose, marks, copies] = [[], [], [], []];
    unflip.value.identity();
    shake.set(0, 0, 0);
  }

  function moveCard(card: Loose): void {
    const thrown = seconds - FLIP.heave;
    const age = Math.min(thrown, card.falls);
    spot.copy(card.from).addScaledVector(card.speed, age);
    spot.y -= (GRAVITY * age ** 2) / 2;
    turn.setFromAxisAngle(card.axis, card.spin * age).multiply(card.turn);
    turn.slerp(card.flat, MathUtils.smoothstep(age / card.falls, 0.7, 1));
    size.setScalar(card.size);
    const home = MathUtils.clamp((seconds - card.leaves) / HOME, 0, 1);
    if (home > 0) {
      const [at, facing, scale] = [new Vector3(), new Quaternion(), new Vector3()];
      card.home.decompose(at, facing, scale);
      const eased = MathUtils.smootherstep(home, 0, 1);
      spot.lerp(at, eased);
      spot.y += 1.5 * 4 * home * (1 - home);
      turn.slerp(facing, eased);
      size.lerp(scale, eased);
    }
    card.move(place.compose(spot, turn, size));
  }

  return {
    get running() {
      return running;
    },
    get heaved() {
      return running && seconds >= FLIP.heave;
    },
    get over() {
      return running && seconds >= FLIP.end;
    },
    shake,
    start,
    stop,
    update({ delta }) {
      if (!running) return;
      seconds += delta;
      if (seconds < FLIP.heave) return;
      const flipped = tableAt(seconds, near, lean, layout!.table);
      unflip.value.copy(flipped).invert();
      for (const { part, place: stood, inwards } of fixed) put(part, inwards, place.multiplyMatrices(flipped, stood).clone());
      for (const mark of marks) mark.visible = false;
      loose.forEach(moveCard);
      // The bomb goes round twice, and comes back to its spot.
      const share = MathUtils.clamp((seconds - FLIP.heave) / (AIR + 0.1), 0, 1);
      const { x, z, size: radius } = layout!.bomb;
      const middle = new Vector3(x, TABLE_TOP + radius, z);
      put(bomb, inwardsOf(bomb), new Matrix4().makeRotationX(-near * share * Math.PI * 4)
        .setPosition(middle.x, middle.y + 4 * TOSS * share * (1 - share), middle.z)
        .multiply(new Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z)));
      const landed = seconds - FLIP.land;
      const jolt = landed < 0 ? 0 : 0.09 * Math.exp(-landed * 7);
      shake.set(Math.sin(landed * 41) * jolt * 0.4, Math.sin(landed * 53) * jolt, 0);
    },
  };
}
