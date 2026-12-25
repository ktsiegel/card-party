// A dotted line on the table around the stacks, or around the hole, that shows where to drop a card to play it.

import type { Variant } from '@hanabi-live/game';
import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicNodeMaterial, Path, Shape, ShapeGeometry, type Vector2 } from 'three/webgpu';
import type { Layout } from './layout';
import { TABLE_TOP } from './setting';
import { UNREFLECTED } from './shared';
import { playArea } from './table-pieces';

/** For cards of size 1: from the cards to the line, how round its corners are, and how wide it is. */
const [GAP, CORNER, LINE] = [0.09, 0.13, 0.035];
/** About how long a dash and the gap after it are. */
const DASH = 0.2;
/** Points along a dash, so that it bends around the corners. */
const STEPS = 6;

export interface DropMark {
  group: Group;
  /** Shows it, brighter while a card is `over` it, or hides it without a place. */
  show(place?: { layout: Layout; variant: Variant; over: boolean }): void;
}

/** A rectangle with round corners, around the middle. */
function around<Outline extends Path>(path: Outline, x: number, y: number, round: number): Outline {
  path.moveTo(-x + round, -y).lineTo(x - round, -y).absarc(x - round, -y + round, round, -Math.PI / 2, 0, false);
  path.lineTo(x, y - round).absarc(x - round, y - round, round, 0, Math.PI / 2, false);
  path.lineTo(-x + round, y).absarc(-x + round, y - round, round, Math.PI / 2, Math.PI, false);
  path.lineTo(-x, -y + round).absarc(-x + round, -y + round, round, Math.PI, Math.PI * 1.5, false);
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
  group.visible = false;
  group.add(glow, line);
  let drawn: { layout: Layout; variant: Variant } | undefined;

  function draw(layout: Layout, variant: Variant): void {
    const corner = playArea(layout, variant)[3]!;
    const { card } = layout;
    const [x, y] = [corner.x + GAP * card, corner.z - layout.stacks + GAP * card];
    const round = variant.throwItInAHole ? x : CORNER * card;
    for (const { geometry } of [line, glow]) geometry.dispose();
    const path = around(new Path(), x, y, round);
    path.arcLengthDivisions = 800;
    line.geometry = dashes(path, LINE * card, DASH * card);
    glow.geometry = new ShapeGeometry(around(new Shape(), x, y, round));
    group.position.set(0, TABLE_TOP + 0.006, layout.stacks);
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
