// Where to drop a card to play it: on the stacks, or the hole, or on the bare table behind them. A dotted line on the
// table shows it.

import type { Variant } from '@hanabi-live/game';
import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicNodeMaterial, Path, Shape, ShapeGeometry, Vector2, Vector3 } from 'three/webgpu';
import { CARD, RAISED } from './cards';
import { RAIL, SPACING } from './hands';
import type { Layout, Spot } from './layout';
import { TABLE_TOP } from './setting';
import { UNREFLECTED } from './shared';
import { stacksReach } from './table-pieces';

/** For cards of size 1: from the area to the line, how round its corners are, and how wide it is. */
const [GAP, CORNER, LINE] = [0.09, 0.13, 0.035];
/** What is left free behind the line, for cards of size 1. */
const CLEAR = 0.05;
/** About how long a dash and the gap after it are. */
const DASH = 0.2;
/** Points along a dash, so that it bends around the corners. */
const STEPS = 6;

/** What is left of a convex shape on the table where `keep` is above 0. It is linear. */
function clip(corners: Vector3[], keep: (at: Vector3) => number): Vector3[] {
  return corners.flatMap((corner, i) => {
    const next = corners[(i + 1) % corners.length]!;
    const [here, there] = [keep(corner), keep(next)];
    const cut = here > 0 !== there > 0 ? [corner.clone().lerp(next, here / (here - there))] : [];
    return here > 0 ? [corner, ...cut] : cut;
  });
}

/** Where on the table the line in front of the stacks goes: as you see it, halfway from them to the top of your cards. */
function halfway({ hands, card, lean, camera }: Layout, stacksEnd: number): number {
  const height = card * (RAISED + CARD.height * Math.cos(lean));
  const back = hands[0]!.z - card * CARD.height * Math.sin(lean);
  /** How far down you look to see something. */
  const down = (z: number, up = 0): number => Math.atan2(camera.y - TABLE_TOP - up, camera.z - z);
  return camera.z - (camera.y - TABLE_TOP) / Math.tan((down(stacksEnd) + down(back, height)) / 2);
}

/**
 * The corners of the area on the table: the stacks, some of the table in front of them, and the bare table behind them,
 * up to its edge or the hands there.
 * It is convex, and goes from the front left to the front right and on around.
 */
export function playArea(layout: Layout, variant: Variant): Vector3[] {
  const { table, hands, card, stacks } = layout;
  const { across, deep } = stacksReach(layout, variant);
  const free = (GAP + CLEAR) * card;
  /** How far in front of a rail something is. */
  const before = ({ x, z, turn }: Spot, at: Vector3): number =>
    (at.x - x) * Math.sin(turn) + (at.z - z) * Math.cos(turn) - (RAIL.width / 2) * card - free;
  // Those at the sides only matter if they reach in behind the stacks.
  const half = ((hands.length > 3 ? 4 : 5) * SPACING * card) / 2;
  const near = hands.slice(1).filter(({ x, turn }) => Math.abs(x) - half * Math.cos(turn) < across + free);
  const [sides, opposite] = [true, false].map((side) => near.filter(({ turn }) => Math.abs(turn) > 0.5 === side)) as [Spot[], Spot[]];

  const edge = -table.z * Math.sqrt(1 - ((across + free) / table.x) ** 2) + free; // It's an oval.
  // Straight across, also where two hands there are turned a little.
  const back = Math.max(edge, ...opposite.map(({ x, z, turn }) => {
    const end = Math.max(-across, Math.min(across, x - Math.sign(turn) * half * Math.cos(turn)));
    return z - (end - x) * Math.tan(turn) + ((RAIL.width / 2) * card + free) / Math.cos(turn);
  }));
  const front = Math.max(stacks + deep, halfway(layout, stacks + deep) - GAP * card);
  const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([side, end]) =>
    new Vector3(side! * across, TABLE_TOP, end! > 0 ? front : Math.min(stacks - deep, back)));
  return sides.reduce((area, hand) => clip(area, (at) => before(hand, at)), corners);
}

export interface DropMark {
  group: Group;
  /** Shows it, brighter while a card is `over` it, or hides it without a place. */
  show(place?: { layout: Layout; variant: Variant; over: boolean }): void;
}

/** A line around the area, `gap` away from it, whose corners have the radius `round`. The path's y goes away from you. */
function around<Outline extends Path>(path: Outline, area: Vector3[], gap: number, round: number): Outline {
  const corners = area.map(({ x, z }) => new Vector2(x, -z));
  /** Which way is out, from the edge that begins at a corner. */
  const out = corners.map((corner, i) => corners[(i + 1) % corners.length]!.clone().sub(corner).angle() - Math.PI / 2);
  corners.forEach((corner, i) => {
    const [from, to] = [out.at(i - 1)!, out[i]!];
    const middle = new Vector2(Math.cos(from) + Math.cos(to), Math.sin(from) + Math.sin(to));
    const { x, y } = middle.multiplyScalar((gap - round) / (1 + Math.cos(to - from))).add(corner);
    path.absarc(x, y, round, from, to, false);
  });
  path.closePath();
  return path;
}

/** Ribbons along a closed line, with even gaps. */
function dashes(path: Path, width: number, length: number): BufferGeometry {
  const count = Math.round(path.getLength() / length);
  const [positions, index]: [number[], number[]] = [[], []];
  for (let dash = 0; dash < count; dash++) {
    for (let step = 0; step <= STEPS; step++) {
      const t = (dash + (step / STEPS) * 0.58) / count;
      const at = path.getPointAt(t) as Vector2;
      const along = path.getTangentAt(t) as Vector2;
      const [x, y] = [(-along.y * width) / 2, (along.x * width) / 2];
      const next = positions.length / 3;
      positions.push(at.x + x, at.y + y, 0, at.x - x, at.y - y, 0);
      if (step) index.push(next - 2, next - 1, next, next, next - 1, next + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** It lies on the table, so whatever stands in front of it hides it. */
export function makeDropMark(): DropMark {
  const color = new Color('#ffcf87');
  const [line, glow] = [0, 1].map(() => {
    const mesh = new Mesh(new BufferGeometry(), new MeshBasicNodeMaterial({ color, transparent: true, depthWrite: false }));
    mesh.layers.set(UNREFLECTED);
    mesh.renderOrder = 3; // Over the shadows of the cards and the slots of empty stacks.
    return mesh;
  }) as [Mesh<BufferGeometry, MeshBasicNodeMaterial>, Mesh<BufferGeometry, MeshBasicNodeMaterial>];
  const group = new Group();
  group.rotation.x = -Math.PI / 2;
  group.position.y = TABLE_TOP + 0.006;
  group.visible = false;
  group.add(glow, line);
  let drawn: { layout: Layout; variant: Variant } | undefined;

  function draw(layout: Layout, variant: Variant): void {
    const area = playArea(layout, variant);
    const { card } = layout;
    const gap = GAP * card;
    const round = variant.throwItInAHole ? stacksReach(layout, variant).across + gap : CORNER * card;
    for (const { geometry } of [line, glow]) geometry.dispose();
    const path = around(new Path(), area, gap, round);
    path.arcLengthDivisions = 800;
    line.geometry = dashes(path, LINE * card, DASH * card);
    glow.geometry = new ShapeGeometry(around(new Shape(), area, gap, round));
    drawn = { layout, variant };
  }

  return {
    group,
    show(place) {
      group.visible = !!place;
      if (!place) return;
      const { layout, variant, over } = place;
      if (layout !== drawn?.layout || variant !== drawn.variant) draw(layout, variant);
      line.material.opacity = over ? 1 : 0.75;
      glow.material.opacity = over ? 0.3 : 0.06;
    },
  };
}
