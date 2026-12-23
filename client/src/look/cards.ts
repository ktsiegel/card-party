import {
  BoxGeometry,
  CanvasTexture,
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
const HEIGHT = 0.8;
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

function paint(draw: (context: CanvasRenderingContext2D, width: number, height: number) => void): MeshStandardMaterial {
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
  // A little light of its own keeps every card readable, however dark the scene gets.
  return new MeshStandardMaterial({ map, roughness: 0.85, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.1 });
}

function drawSymbol(context: CanvasRenderingContext2D, suit: Suit, x: number, y: number, size: number): void {
  context.save();
  context.translate(x - size / 2, y - size / 2);
  context.scale(size / 100, size / 100);
  context.fill(new Path2D(suit.symbol), 'evenodd');
  context.restore();
}

function paintFace(suit: Suit, rank: number): MeshStandardMaterial {
  return paint((context, width, height) => {
    context.fillStyle = '#f4ead6';
    context.fillRect(0, 0, width, height);
    context.beginPath();
    context.roundRect(22, 22, width - 44, height - 44, 26);
    context.fillStyle = suit.field;
    context.fill();
    context.clip();
    // Rays from the symbol, like a burst printed in the same ink.
    context.globalAlpha = 0.09;
    context.fillStyle = suit.ink;
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      context.beginPath();
      context.moveTo(width / 2, height * 0.6);
      context.arc(width / 2, height * 0.6, height, angle, angle + Math.PI / 24);
      context.fill();
    }
    context.globalAlpha = 1;
    drawSymbol(context, suit, width / 2, height * 0.63, width * 0.62);
    context.font = `700 ${width * 0.44}px Georgia, serif`;
    context.textBaseline = 'alphabetic';
    context.fillText(String(rank), width * 0.1, height * 0.27);
    drawSymbol(context, suit, width * 0.8, height * 0.155, width * 0.19);
  });
}

function paintBack(): MeshStandardMaterial {
  return paint((context, width, height) => {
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

  const stand = (cards: Mesh[], z: number, lean: number, spacing: number, curve: number): void => {
    cards.forEach((card, i) => {
      const across = i - (cards.length - 1) / 2;
      card.position.set(across * spacing, TABLE_TOP + 0.06 + (HEIGHT / 2) * Math.cos(lean), z + across ** 2 * curve);
      card.rotation.set(-lean, across * -Math.sign(curve) * 0.075, 0, 'YXZ');
    });
    const rail = new Mesh(new BoxGeometry(cards.length * spacing + 0.16, 0.12, 0.2), darkWood);
    rail.position.set(0, TABLE_TOP + 0.06, z + (HEIGHT / 2) * Math.sin(lean));
    rail.castShadow = rail.receiveShadow = true;
    rail.layers.set(UNREFLECTED);
    rail.layers.enable(ON_TABLE);
    group.add(rail);
  };

  stand([front('blue', 3), front('red', 1), front('white', 4), front('green', 2)], -1.85, 0.2, 0.64, 0.012);
  stand([add(back), add(back), add(back), add(back)], 1.95, 0.72, 0.64, -0.03);

  const played: [SuitName, number, number, number][] = [
    ['yellow', 2, -0.72, 0.1],
    ['blue', 1, 0, -0.05],
    ['red', 3, 0.72, 0.07],
  ];
  for (const [suit, rank, x, turn] of played) {
    const card = front(suit, rank);
    card.rotation.set(-Math.PI / 2, 0, turn);
    card.position.set(x, TABLE_TOP + THICKNESS / 2 + 0.002, -0.55);
  }
  return group;
}
