import {
  BoxGeometry,
  CanvasTexture,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type MeshStandardNodeMaterial,
  Shape,
  SRGBColorSpace,
} from 'three/webgpu';
import type { Layout } from './layout';
import { ON_TABLE, UNREFLECTED } from './shared';
import { type SuitName, SUITS } from './suits';
import { TABLE_TOP } from './table';

const WIDTH = 0.9;
const HEIGHT = (WIDTH * 406) / 286;
const CORNER = 0.072;
const THICKNESS = 0.02;
const SPACING = 1.026;
const HAND = 4;

export type Card = [suit: SuitName, rank: number];

function roundedRect(): Shape {
  const x = WIDTH / 2;
  const y = HEIGHT / 2;
  const shape = new Shape();
  shape.moveTo(-x + CORNER, -y);
  shape.lineTo(x - CORNER, -y).quadraticCurveTo(x, -y, x, -y + CORNER);
  shape.lineTo(x, y - CORNER).quadraticCurveTo(x, y, x - CORNER, y);
  shape.lineTo(-x + CORNER, y).quadraticCurveTo(-x, y, -x, y - CORNER);
  shape.lineTo(-x, -y + CORNER).quadraticCurveTo(-x, -y, -x + CORNER, -y);
  return shape;
}

type Draw = (context: CanvasRenderingContext2D, width: number, height: number) => void;

function print(draw: Draw, width = 512): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((width * HEIGHT) / WIDTH);
  draw(canvas.getContext('2d')!, canvas.width, canvas.height);
  return canvas;
}

/**
 * `glow` is how brightly the print shows whatever the light, and `shade` how strongly the light adds to
 * it. Both keep cards readable however dark the scene gets.
 */
function printed(canvas: HTMLCanvasElement, glow: number, shade: number): MeshStandardMaterial {
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  // Extruded shapes use their own coordinates as texture coordinates.
  map.repeat.set(1 / WIDTH, 1 / HEIGHT);
  map.offset.set(0.5, 0.5);
  return new MeshStandardMaterial({
    map,
    color: new Color().setScalar(shade),
    roughness: 0.85,
    emissive: '#ffffff',
    emissiveMap: map,
    emissiveIntensity: glow,
  });
}

/** Where each rank's symbols go: offset from the card's center, size, and whether it is upside down. */
type Pip = [x: number, y: number, size: number, flipped?: boolean];
const ENDS: Pip[] = [[0, -120, 1], [0, 120, 1, true]];
const SIDES: Pip[] = [[-90, 0, 1], [90, 0, 1, true]];
const CENTER: Pip = [0, 0, 1.2];
const PIPS: Record<number, Pip[]> = {
  1: [[0, 0, 1.8]],
  2: [[0, -90, 1.4], [0, 90, 1.4, true]],
  3: [...ENDS, CENTER],
  4: [...ENDS, ...SIDES],
  5: [...ENDS, ...SIDES, CENTER],
};

/** The classic card face from hanabi-live's drawCards.ts (GPL-3.0), in its units of 286 by 406. */
export function printFace([name, rank]: Card, pixels?: number): HTMLCanvasElement {
  const suit = SUITS[name];
  return print((context, width, height) => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    const scale = width / 286;
    context.scale(scale, scale);
    context.fillStyle = context.strokeStyle = suit.fill;
    context.beginPath();
    context.roundRect(4, 4, 278, 398, 23);
    context.globalAlpha = 0.3;
    context.fill();
    context.globalAlpha = 0.7;
    context.lineWidth = 8;
    context.stroke();
    context.globalAlpha = 1;

    context.strokeStyle = '#000000';
    context.lineJoin = 'round';
    // Canvas shadows ignore the scale.
    context.shadowBlur = 10 * scale;
    // Shadow under the fill, then an outline without one.
    const ink = (fill: () => void, outline: () => void): void => {
      context.shadowColor = 'rgba(0, 0, 0, 0.9)';
      fill();
      context.shadowColor = 'transparent';
      outline();
    };

    const label = String(rank);
    context.font = 'bold 128px Arial, sans-serif';
    for (const turn of [0, Math.PI]) {
      context.save();
      context.translate(143, 203);
      context.rotate(turn);
      context.lineWidth = 2;
      ink(
        () => context.fillText(label, 19 - 143, 110 - 203),
        () => context.strokeText(label, 19 - 143, 110 - 203),
      );
      context.restore();
    }
    const symbol = new Path2D(suit.symbol);
    for (const [x, y, size, flipped] of PIPS[rank]!) {
      context.save();
      context.translate(143 + x, 203 + y);
      context.scale(0.4 * size, 0.4 * size);
      if (flipped) context.rotate(Math.PI);
      context.lineWidth = 5;
      ink(
        () => context.fill(symbol),
        () => context.stroke(symbol),
      );
      context.restore();
    }
  }, pixels);
}

function printBack(): HTMLCanvasElement {
  return print((context, width, height) => {
    context.fillStyle = '#f4ead6';
    context.fillRect(0, 0, width, height);
    context.beginPath();
    context.roundRect(20, 20, width - 40, height - 40, 26);
    context.fillStyle = '#1a2c5c';
    context.fill();
    context.clip();
    context.strokeStyle = '#d9a441';
    context.lineCap = 'round';
    // One large firework in gold thread.
    for (let i = 0; i < 32; i++) {
      const angle = (i / 32) * Math.PI * 2;
      const reach = i % 2 ? 0.36 : 0.45;
      context.lineWidth = i % 2 ? 4 : 7;
      context.beginPath();
      context.moveTo(width / 2 + Math.cos(angle) * width * 0.1, height / 2 + Math.sin(angle) * width * 0.1);
      context.lineTo(width / 2 + Math.cos(angle) * width * reach * 0.84, height / 2 + Math.sin(angle) * width * reach * 0.84);
      context.stroke();
      context.beginPath();
      context.arc(width / 2 + Math.cos(angle) * width * reach, height / 2 + Math.sin(angle) * width * reach, i % 2 ? 5 : 9, 0, 7);
      context.fillStyle = '#f0c465';
      context.fill();
    }
    context.lineWidth = 5;
    context.beginPath();
    context.roundRect(40, 40, width - 80, height - 80, 16);
    context.stroke();
  });
}

export interface Cards {
  group: Group;
  arrange(layout: Layout): void;
}

/** Four hands of four and the five stacks, as in a four-player game. */
export function makeCards(darkWood: MeshStandardNodeMaterial): Cards {
  const shape = roundedRect();
  const face = new ExtrudeGeometry(shape, { depth: THICKNESS, bevelEnabled: false, curveSegments: 8 });
  face.translate(0, 0, -THICKNESS / 2);
  const edge = new MeshStandardMaterial({ color: '#d8c8a8', roughness: 0.8 });
  const back = printed(printBack(), 0.25, 1);
  // Mostly their own light, so the warm lanterns don't change which color they read as.
  const front = (card: Card) => printed(printFace(card), 0.7, 0.3);
  const group = new Group();

  const add = (parent: Group, material: MeshStandardMaterial): Mesh => {
    const card = new Mesh(face, [material, edge]);
    card.castShadow = card.receiveShadow = true;
    card.layers.set(UNREFLECTED);
    card.layers.enable(ON_TABLE);
    parent.add(card);
    return card;
  };

  /**
   * Stands a hand, oldest card first, in a rail. In the seat's own space the cards look along +z and
   * their holder sits behind them, at -z. Each holder's
   * newest card is on their own right, so teammates' hands run the other way from yours.
   */
  const seat = (hand: Card[] | 'yours'): Group => {
    const place = new Group();
    const cards = hand === 'yours' ? Array.from({ length: HAND }, () => add(place, back)) : hand.map((card) => add(place, front(card)));
    const step = hand === 'yours' ? SPACING : -SPACING;
    // High enough in the rail that the bottom numbers show.
    cards.forEach((card, i) => card.position.set((i - (cards.length - 1) / 2) * step, 0.1 + HEIGHT / 2, 0));
    const rail = new Mesh(new BoxGeometry(cards.length * SPACING + 0.16, 0.12, 0.2), darkWood);
    rail.position.y = 0.06;
    rail.castShadow = rail.receiveShadow = true;
    rail.layers.set(UNREFLECTED);
    rail.layers.enable(ON_TABLE);
    place.add(rail);
    group.add(place);
    return place;
  };

  const yours = seat('yours');
  const left = seat([['green', 1], ['purple', 3], ['yellow', 4], ['red', 2]]);
  const far = seat([['green', 2], ['purple', 4], ['red', 1], ['blue', 3]]);
  const right = seat([['blue', 5], ['yellow', 1], ['green', 3], ['purple', 1]]);

  // The top card of each stack, larger than the cards in hand because it lies flat.
  const stacks = new Group();
  group.add(stacks);
  const tops: Card[] = [['red', 3], ['yellow', 2], ['green', 1], ['blue', 2], ['purple', 1]];
  tops.forEach((top, i) => {
    const card = add(stacks, front(top));
    card.rotation.x = -Math.PI / 2;
    card.scale.setScalar(1.25);
    card.position.set((i - 2) * 1.225, THICKNESS / 2 + 0.004, 0);
  });
  return {
    group,
    arrange(layout) {
      yours.position.set(0, TABLE_TOP, layout.yours);
      stacks.position.set(0, TABLE_TOP, layout.stacks);
      far.position.set(0, TABLE_TOP, layout.far);
      // The side hands turn towards you: seen from the side, they couldn't be read.
      const { x, z, turn } = layout.side;
      left.position.set(-x, TABLE_TOP, z);
      left.rotation.y = turn;
      right.position.set(x, TABLE_TOP, z);
      right.rotation.y = -turn;
    },
  };
}
