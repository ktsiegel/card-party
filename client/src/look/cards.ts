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
import { ON_TABLE, UNREFLECTED } from './shared';
import { type Suit, type SuitName, SUITS } from './suits';
import { TABLE_TOP } from './table';

const WIDTH = 0.56;
const HEIGHT = (WIDTH * 406) / 286;
const CORNER = 0.045;
const THICKNESS = 0.014;
const PIXELS = 512;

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

/**
 * `glow` is how brightly the print shows whatever the light, and `shade` how strongly the light adds to
 * it. Both keep cards readable however dark the scene gets.
 */
function paint(
  glow: number,
  shade: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
): MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = PIXELS;
  canvas.height = Math.round((PIXELS * HEIGHT) / WIDTH);
  draw(canvas.getContext('2d')!, canvas.width, canvas.height);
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
function paintFace(suit: Suit, rank: number): MeshStandardMaterial {
  // Mostly its own light, so the warm lanterns don't change which color it reads as.
  return paint(0.7, 0.3, (context, width, height) => {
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
    const print = (fill: () => void, outline: () => void): void => {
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
      print(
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
      print(
        () => context.fill(symbol),
        () => context.stroke(symbol),
      );
      context.restore();
    }
  });
}

function paintBack(): MeshStandardMaterial {
  return paint(0.25, 1, (context, width, height) => {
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

/** A few cards for scale: a teammate's hand facing you, your own facing away, and some played. */
export function makeCards(darkWood: MeshStandardNodeMaterial): Group {
  const shape = roundedRect();
  const face = new ExtrudeGeometry(shape, { depth: THICKNESS, bevelEnabled: false, curveSegments: 8 });
  face.translate(0, 0, -THICKNESS / 2);
  const edge = new MeshStandardMaterial({ color: '#d8c8a8', roughness: 0.8 });
  const back = paintBack();
  const group = new Group();

  const add = (material: MeshStandardMaterial): Mesh => {
    const card = new Mesh(face, [material, edge]);
    card.castShadow = card.receiveShadow = true;
    card.layers.set(UNREFLECTED);
    card.layers.enable(ON_TABLE);
    group.add(card);
    return card;
  };
  const front = (suit: SuitName, rank: number) => add(paintFace(SUITS[suit], rank));

  // Upright in a rail, high enough that the bottom numbers show.
  const stand = (cards: Mesh[], z: number): void => {
    const spacing = 0.64;
    cards.forEach((card, i) => {
      card.position.set((i - (cards.length - 1) / 2) * spacing, TABLE_TOP + 0.1 + HEIGHT / 2, z);
    });
    const rail = new Mesh(new BoxGeometry(cards.length * spacing + 0.16, 0.12, 0.2), darkWood);
    rail.position.set(0, TABLE_TOP + 0.06, z);
    rail.castShadow = rail.receiveShadow = true;
    rail.layers.set(UNREFLECTED);
    rail.layers.enable(ON_TABLE);
    group.add(rail);
  };

  stand([front('blue', 3), front('red', 1), front('purple', 4), front('green', 2)], -1.85);
  stand([add(back), add(back), add(back), add(back)], 2.2);

  const played: [SuitName, number, number, number][] = [
    ['yellow', 2, -0.72, 0.1],
    ['blue', 1, 0, -0.05],
    ['red', 3, 0.72, 0.07],
  ];
  for (const [suit, rank, x, turn] of played) {
    const card = front(suit, rank);
    card.rotation.set(-Math.PI / 2, 0, turn);
    card.position.set(x, TABLE_TOP + THICKNESS / 2 + 0.002, -0.8);
  }
  return group;
}
