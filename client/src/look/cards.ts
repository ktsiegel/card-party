import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type MeshStandardNodeMaterial,
  PlaneGeometry,
  RingGeometry,
  Shape,
  SRGBColorSpace,
  Vector3,
} from 'three/webgpu';
import { makeLabel } from './label';
import type { Layout } from './layout';
import { ON_TABLE, seededRandom, UNREFLECTED } from './shared';
import { type SuitName, SUIT_NAMES, SUITS } from './suits';
import { hewnBeam, TABLE_TOP } from './table';

const WIDTH = 0.79;
const HEIGHT = (WIDTH * 406) / 286;
const CORNER = 0.063;
const THICKNESS = 0.02;
const SPACING = 0.9;
const HAND = 4;
/** How far apart cards lie in the draw pile. */
const PILED = 0.014;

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

/**
 * A card with softened edges. Its faces are flat but lit as if they bulged a little, so light changes
 * gently across them as it does over real card stock, which is never quite flat.
 */
function cardBody(): ExtrudeGeometry {
  const soft = 0.005;
  const body = new ExtrudeGeometry(roundedRect(), {
    depth: THICKNESS - soft * 2, bevelThickness: soft, bevelSize: soft, bevelOffset: -soft, bevelSegments: 2, curveSegments: 8,
  });
  body.translate(0, 0, soft - THICKNESS / 2);
  const { position, normal } = body.attributes;
  const { start, count } = body.groups[0]!;
  for (let i = start; i < start + count; i++) {
    normal!.setXYZ(i, (position!.getX(i) / WIDTH) * 0.3, (position!.getY(i) / HEIGHT) * 0.22, normal!.getZ(i));
  }
  return body;
}

type Draw = (context: CanvasRenderingContext2D, width: number, height: number) => void;

function print(draw: Draw, width = 512): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((width * HEIGHT) / WIDTH);
  draw(canvas.getContext('2d')!, canvas.width, canvas.height);
  return canvas;
}

/** Draws waiting cards one per frame, so that a whole table of them doesn't hold up the page. */
let drawing = Promise.resolve();

/**
 * `glow` is how brightly the print shows whatever the light, and `shade` how strongly the light adds to
 * it. Both keep cards readable however dark the scene gets.
 */
function printed(make: () => HTMLCanvasElement, glow: number, shade: number): MeshStandardMaterial {
  const map = new CanvasTexture(print((context, width, height) => {
    context.fillStyle = '#0a1f62';
    context.fillRect(0, 0, width, height);
  }, 8));
  drawing = drawing.then(() => new Promise(requestAnimationFrame)).then(() => {
    // Textures can't change size once they are on the graphics card.
    map.dispose();
    map.image = make();
    map.needsUpdate = true;
  });
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  // Extruded shapes use their own coordinates as texture coordinates.
  map.repeat.set(1 / WIDTH, 1 / HEIGHT);
  map.offset.set(0.5, 0.5);
  return new MeshStandardMaterial({
    map,
    color: new Color().setScalar(shade),
    roughness: 0.6,
    emissive: '#ffffff',
    emissiveMap: map,
    emissiveIntensity: glow,
  });
}

/** Everything on a card is drawn from its center, in hanabi-live's units of 286 by 406. */
type Context = CanvasRenderingContext2D;

/** Slanted brush numbers, about 52 by 90. */
const NUMBERS: Record<number, string> = {
  1: 'M 8,24 C 18,19 27,12 33,1 V 90',
  2: 'M 5,24 C 8,8 17,1 29,1 C 43,1 51,10 51,23 C 51,45 26,62 3,88 C 20,82 38,92 57,84',
  3: 'M 6,15 C 12,5 19,1 29,1 C 42,1 49,9 49,20 C 49,33 38,41 22,43 C 42,42 54,50 54,65 C 54,81 42,90 26,90 C 14,90 6,85 1,76',
  4: 'M 34,1 C 26,25 14,46 0,62 C 20,58 40,63 61,58 M 43,30 V 91',
  5: 'M 53,2 C 40,6 28,1 16,4 L 11,41 C 17,35 23,33 30,33 C 45,33 54,44 54,60 C 54,79 42,90 26,90 C 14,90 6,85 1,76',
};

/** Where each rank's fireworks burst, and how far they reach. They keep clear of the numbers. */
const BURSTS: Record<number, [x: number, y: number, reach: number][]> = {
  1: [[24, -58, 88]],
  2: [[54, -104, 76], [-50, 66, 70]],
  3: [[56, -122, 60], [4, -24, 44], [-60, 74, 58]],
  4: [[20, -144, 44], [86, -92, 46], [2, -30, 43], [-60, 72, 56]],
  5: [[18, -148, 40], [88, -120, 40], [16, -50, 42], [-86, 62, 42], [-10, 66, 44]],
};

/**
 * How each suit bursts, in the manner of its firework over the lake. Lengths are fractions of the reach:
 * `inner` is where rays start, `spread` how unequal they are, and `tip` the size of the spark on the end.
 */
interface Style {
  rays: number;
  inner: number;
  width: number;
  spread: number;
  droop: number;
  tip: number;
  shells: number;
}
const STYLES: Record<SuitName, Style> = {
  red: { rays: 20, inner: 0.45, width: 0.1, spread: 0.16, droop: 0, tip: 0, shells: 2 },
  yellow: { rays: 22, inner: 0.05, width: 0.075, spread: 0.55, droop: 0, tip: 0.05, shells: 1 },
  green: { rays: 13, inner: 0, width: 0.1, spread: 0.2, droop: 0.5, tip: 0.07, shells: 1 },
  blue: { rays: 18, inner: 0.74, width: 0.12, spread: 0.02, droop: 0, tip: 0, shells: 3 },
  purple: { rays: 34, inner: 0.1, width: 0.04, spread: 0.14, droop: 0.12, tip: 0.05, shells: 1 },
};

/** Each suit's firelight: its card color made bright enough for a night sky, and the hotter color at its heart. */
export const LIGHT: Record<SuitName, [string, string]> = {
  red: ['#ff2a1c', '#ffc08a'],
  yellow: ['#ffe01a', '#fffbd2'],
  green: ['#1ff03a', '#eaffb4'],
  blue: ['#3585ff', '#d6f5ff'],
  purple: ['#ab4dff', '#f3d6ff'],
};
const SILVER: [string, string] = ['#c4ccda', '#ffffff'];

/** Fills a circle with colors that fade outwards. */
function glow(context: Context, x: number, y: number, reach: number, ...colors: string[]): void {
  const light = context.createRadialGradient(x, y, 0, x, y, reach);
  colors.forEach((color, i) => light.addColorStop(i / (colors.length - 1), color));
  context.fillStyle = light;
  context.fillRect(x - reach, y - reach, reach * 2, reach * 2);
}

function burst(context: Context, style: Style, [spark, heart]: [string, string], [x, y, reach]: [number, number, number], random: () => number): void {
  // The light it throws on the smoke around it.
  glow(context, x, y, reach * 1.7, `${spark}b8`, `${spark}78`, `${spark}2c`, `${spark}00`);
  const { rays, inner, width, spread, droop, tip, shells } = style;
  const trail = context.createRadialGradient(x, y, 0, x, y, reach * 1.1);
  trail.addColorStop(0, '#ffffff');
  trail.addColorStop(0.35, heart);
  trail.addColorStop(0.75, `color-mix(in srgb, ${spark}, ${heart} 20%)`);
  trail.addColorStop(1, `color-mix(in srgb, ${spark}, ${heart} 45%)`);
  context.fillStyle = trail;
  for (let shell = 0; shell < shells; shell++) {
    const size = reach * (1 - shell * 0.34);
    for (let i = 0; i < rays; i++) {
      const angle = ((i + shell / 2 + (random() - 0.5) * 0.5) / rays) * Math.PI * 2;
      const length = size * (1 - random() * spread);
      const thick = size * width * (0.7 + random() * 0.6);
      // Along the ray, sagging as sparks fall.
      const at = (t: number): [number, number] => [x + Math.cos(angle) * length * t, y + Math.sin(angle) * length * t + droop * size * t * t];
      const [tailX, tailY] = at(inner);
      const [bendX, bendY] = at((inner + 1) / 2);
      const [headX, headY] = at(1 - tip);
      const [offX, offY] = [(-Math.sin(angle) * thick) / 2, (Math.cos(angle) * thick) / 2];
      context.globalAlpha = 0.65 + random() * 0.35;
      context.beginPath();
      context.moveTo(tailX, tailY);
      context.quadraticCurveTo(bendX + offX, bendY + offY, headX + offX, headY + offY);
      context.lineTo(headX - offX, headY - offY);
      context.quadraticCurveTo(bendX - offX, bendY - offY, tailX, tailY);
      context.fill();
      context.beginPath();
      context.arc(headX, headY, Math.max(thick / 2, size * tip * (0.7 + random() * 0.6)), 0, 7);
      context.fill();
    }
  }
  context.globalAlpha = 1;
  glow(context, x, y, reach * 0.42, '#ffffff', `${heart}a0`, `${heart}00`);
}

/** The white card, its edges shaded, and the night sky that the rest is drawn into. */
function night(context: Context, width: number, colors: string[], random: () => number): void {
  context.scale(width / 286, width / 286);
  context.translate(143, 203);
  context.fillStyle = '#f6f3ec';
  context.fillRect(-143, -203, 286, 406);
  context.save();
  context.beginPath();
  context.rect(-129, -189, 258, 378);
  context.clip();
  context.fillStyle = colors.at(-1)!;
  context.fillRect(-143, -203, 286, 406);
  context.save();
  context.scale(0.74, 1);
  glow(context, 0, -10, 245, ...colors);
  context.restore();
  // Drifting smoke, then stars.
  for (let i = 0; i < 7; i++) glow(context, random() * 220 - 110, random() * 260 - 130, 40 + random() * 50, '#ffffff16', '#ffffff0a', '#ffffff00');
  context.fillStyle = '#ffffff';
  for (let i = 0; i < 60; i++) {
    context.globalAlpha = 0.25 + random() * 0.6;
    context.beginPath();
    context.arc(random() * 258 - 129, random() * 300 - 189, 0.5 + random() ** 4 * 1.3, 0, 7);
    context.fill();
  }
  context.globalAlpha = 1;
}

/** A pagoda above a wall and trees, its roofs lit from the sky in `light`. */
function skyline(context: Context, light: string, dark: string): void {
  const roof = (x: number, y: number, half: number, rise: number): void => {
    const shape = new Path2D(
      `M ${-half * 0.4},${-rise} C ${-half * 0.55},${-rise * 0.35} ${-half * 0.8},${-rise * 0.1} ${-half * 1.12},${-rise * 0.32} ` +
        `Q ${-half * 0.98},${rise * 0.12} ${-half * 0.8},${rise * 0.2} H ${half * 0.8} Q ${half * 0.98},${rise * 0.12} ${half * 1.12},${-rise * 0.32} ` +
        `C ${half * 0.8},${-rise * 0.1} ${half * 0.55},${-rise * 0.35} ${half * 0.4},${-rise} Z`,
    );
    context.save();
    context.translate(x, y);
    const lit = context.createLinearGradient(0, -rise, 0, rise * 0.25);
    lit.addColorStop(0, light);
    lit.addColorStop(0.45, `color-mix(in srgb, ${light}, ${dark} 35%)`);
    lit.addColorStop(1, dark);
    context.fillStyle = lit;
    context.fill(shape);
    context.clip(shape);
    // Rows of tiles.
    context.strokeStyle = `${dark}90`;
    context.lineWidth = 1.6;
    context.beginPath();
    for (let i = -8; i <= 8; i++) {
      context.moveTo((i / 8) * half * 0.4, -rise);
      context.quadraticCurveTo((i / 8) * half * 0.6, -rise * 0.2, (i / 8) * half * 1.15, rise * 0.3);
    }
    context.stroke();
    context.restore();
  };
  // Treetops.
  context.fillStyle = dark;
  context.beginPath();
  for (let x = -140; x < 150; x += 11) context.arc(x, 180 - 10 * Math.cos(x * 0.045) - 4 * Math.sin(x * 0.9), 15, 0, 7);
  context.fill();
  context.fillRect(-143, 176, 286, 30);
  context.fillRect(-72, 60, 3, 50);
  for (const [y, half] of [[104, 34], [130, 42], [158, 50]] as const) {
    context.fillStyle = dark;
    context.fillRect(-70 - half * 0.62, y, half * 1.24, 30);
    roof(-70, y, half, 17);
  }
  roof(2, 174, 34, 12);
  context.fillStyle = dark;
  context.fillRect(-26, 175, 56, 20);
}

/** Closes the picture, and gives the card the fine weave and shaded edge of a printed one. */
function finish(context: Context): void {
  context.restore();
  context.strokeStyle = '#0006';
  context.lineWidth = 1.2;
  context.strokeRect(-129, -189, 258, 378);
  context.beginPath();
  for (let x = -143; x < 143; x += 2.4) context.rect(x, -203, 0.8, 406);
  for (let y = -203; y < 203; y += 2.4) context.rect(-143, y, 286, 0.8);
  context.fillStyle = '#00000012';
  context.fill();
  const edge = context.createLinearGradient(-143, -203, 143, 203);
  edge.addColorStop(0, '#ffffff');
  edge.addColorStop(1, '#8d8778');
  context.strokeStyle = edge;
  context.lineWidth = 5;
  context.beginPath();
  context.roundRect(-143, -203, 286, 406, 23);
  context.stroke();
}

/** A night sky with as many fireworks as the card's rank, in the format of the published game's cards. */
export function printFace([name, rank]: Card, pixels = 384): HTMLCanvasElement {
  const light = LIGHT[name];
  const style = STYLES[name];
  return print((context, width) => {
    const random = seededRandom(rank * 10 + name.length);
    night(context, width, ['#44bcf4', '#2790e2', '#1552b4', '#0a1f62', '#060d36'], random);
    // Darker sky where the numbers go.
    for (const side of [-1, 1]) {
      context.save();
      context.scale(0.5, 1);
      glow(context, side * 144, side * 100, 165, '#050a30e0', '#050a30b0', '#050a3000');
      context.restore();
    }
    // Small cards get fewer, bolder rays, and nothing that would only blur.
    const small = width < 200;
    const shown = small ? { ...style, rays: Math.round(style.rays * 0.6), width: style.width * 1.8, shells: 1 } : style;
    for (const place of BURSTS[rank]!) burst(context, shown, light, place, random);
    if (!small) skyline(context, light[0], '#070b2a');
    finish(context);

    context.lineJoin = context.lineCap = 'round';
    const number = new Path2D();
    // A slanted brush: thick one way and thin the other.
    for (let i = -9; i <= 9; i++) number.addPath(new Path2D(NUMBERS[rank]), new DOMMatrix([1.1, 0, -0.17, 1.08, i, i * -0.55]));
    const badge = new Path2D();
    badge.addPath(new Path2D(SUITS[name].symbol), new DOMMatrix([0.6, 0, 0, 0.6, 24, 150]));
    const ink = context.createLinearGradient(0, 0, 0, 180);
    ink.addColorStop(0, `color-mix(in srgb, ${light[0]}, #fff 40%)`);
    ink.addColorStop(0.55, light[0]);
    ink.addColorStop(0.62, `color-mix(in srgb, ${light[0]}, #fff 45%)`);
    ink.addColorStop(1, `color-mix(in srgb, ${light[0]}, #fff 15%)`);
    const rim = small ? ink : `color-mix(in srgb, ${light[0]}, #fff 75%)`;
    for (const turn of [0, Math.PI]) {
      context.save();
      context.rotate(turn);
      context.translate(-97, -171);
      for (const [color, extra] of [['#04082a', 13], [rim, 6], [ink, 0]] as const) {
        context.strokeStyle = context.fillStyle = color;
        context.lineWidth = 8 + extra;
        context.stroke(number);
        context.lineWidth = extra;
        if (extra) context.stroke(badge);
        context.fill(badge);
      }
      context.restore();
    }
  }, pixels);
}

function printBack(): HTMLCanvasElement {
  return print((context, width) => {
    const random = seededRandom(5);
    night(context, width, ['#8791a6', '#5f6a82', '#3d465d', '#262d42', '#171c2e'], random);
    burst(context, STYLES.purple, SILVER, [-52, -112, 74], random);
    burst(context, STYLES.red, SILVER, [40, 0, 88], random);
    burst(context, STYLES.green, SILVER, [74, -130, 56], random);
    burst(context, STYLES.blue, SILVER, [-72, 48, 48], random);
    skyline(context, '#9aa3b5', '#0e1222');
    // A plum branch in front, coming into flower.
    context.strokeStyle = context.fillStyle = '#0e1222';
    context.lineCap = 'round';
    [[9, 'M 140,-62 C 110,-52 96,-70 66,-56'], [5, 'M 70,-57 C 44,-46 34,-60 4,-38 M 104,-60 C 92,-84 70,-86 58,-104'], [3, 'M 36,-52 C 22,-66 8,-64 -4,-74 M 84,-60 C 74,-40 56,-34 50,-16 M 78,-86 C 76,-100 84,-108 82,-120']].forEach(([thick, path]) => {
      context.lineWidth = thick as number;
      context.stroke(new Path2D(path as string));
    });
    for (const [x, y] of [[4, -38], [-4, -74], [22, -64], [50, -16], [66, -36], [58, -104], [82, -120], [70, -88], [44, -52]] as const) {
      for (let i = 0; i < 5; i++) {
        context.beginPath();
        context.arc(x + 4.5 * Math.cos(i * 1.257), y + 4.5 * Math.sin(i * 1.257), 3.6, 0, 7);
        context.fill();
      }
    }
    finish(context);
  });
}

export interface Cards {
  group: Group;
  arrange(layout: Layout): void;
  /** How many cards are left in the draw pile. */
  setLeft(count: number): void;
  /** Puts a card on top of its suit's stack. */
  setTop(card: Card): void;
  /** A loose card, face up. */
  reveal(card: Card): Mesh;
}

/** Four hands of four and the five stacks, as in a four-player game. */
export function makeCards(darkWood: MeshStandardNodeMaterial): Cards {
  const body = cardBody();
  const edge = new MeshStandardMaterial({ color: '#e2dccd', roughness: 0.7, emissive: '#e2dccd', emissiveIntensity: 0.2 });
  const back = printed(printBack, 0.25, 1);
  // Equal cards share one print. It shows mostly its own light, so the warm lanterns don't change which
  // color it reads as.
  const prints = new Map<string, MeshStandardMaterial>();
  const front = (card: Card): MeshStandardMaterial => {
    const print = prints.get(String(card)) ?? printed(() => printFace(card), 0.7, 0.3);
    prints.set(String(card), print);
    return print;
  };
  const group = new Group();
  const random = seededRandom(9);
  const jitter = (size: number): number => (random() * 2 - 1) * size;

  const add = (parent: Group, material: MeshStandardMaterial): Mesh => {
    const card = new Mesh(body, [material, edge]);
    card.castShadow = card.receiveShadow = true;
    card.layers.set(UNREFLECTED);
    card.layers.enable(ON_TABLE);
    parent.add(card);
    return card;
  };

  // A soft-edged patch that darkens or lights the wood it lies on.
  const patch = new CanvasTexture(print((context, width, height) => {
    // Only the blurred shadow of a rectangle drawn off to the side.
    context.shadowColor = '#ffffff';
    context.shadowBlur = 30;
    context.shadowOffsetX = width * 2;
    context.fillRect(width * -1.75, height / 4, width / 2, height / 2);
  }, 128));
  const flat = new PlaneGeometry();
  const lay = (parent: Group, color: string, opacity: number, x: number, y: number, z: number, width: number, depth: number): void => {
    const light = color !== '#000000';
    const material = new MeshBasicMaterial({ map: patch, color, opacity, transparent: true, depthWrite: false });
    if (light) material.blending = AdditiveBlending;
    const mesh = new Mesh(flat, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.scale.set(width, depth, 1);
    // Shadows go over the light.
    mesh.renderOrder = light ? 0 : 1;
    mesh.layers.set(UNREFLECTED);
    parent.add(mesh);
  };

  /**
   * Stands a hand, oldest card first, in a rail. In the seat's own space the cards look along +z and
   * their holder sits behind them, at -z. Each holder's
   * newest card is on their own right, so teammates' hands run the other way from yours.
   */
  const seat = (hand: Card[] | 'yours'): Group => {
    const place = new Group();
    const cards = hand === 'yours' ? Array.from({ length: HAND }, () => add(place, back)) : hand.map((card) => add(place, front(card)));
    // For finding cards in the scene. Hands are added clockwise from yours.
    const player = group.children.length;
    cards.forEach((card, i) => (card.name = `hand ${player} ${i}`));
    const step = hand === 'yours' ? SPACING : -SPACING;
    // High enough in the rail that the bottom numbers show.
    cards.forEach((card, i) => {
      const x = (i - (cards.length - 1) / 2) * step;
      card.position.set(x + jitter(0.008), 0.1 + HEIGHT / 2, jitter(0.02));
      // Upright, but never quite in line, as cards stood by hand.
      card.rotation.set(0, jitter(0.05), jitter(0.007));
      // Its own light spills onto the table.
      if (hand !== 'yours') lay(place, LIGHT[hand[i]![0]][0], 0.04, x, 0.003, 0.5, WIDTH * 1.9, 1.5);
    });
    lay(place, '#000000', 1, 0, 0.004, 0.03, cards.length * SPACING * 1.5, 0.55);
    lay(place, '#000000', 0.9, 0, 0.128, 0.01, cards.length * SPACING * 1.3, 0.13);
    const end = new Vector3(cards.length * SPACING * 0.5 + 0.03, 0, 0);
    const rail = new Mesh(hewnBeam(end.clone().negate(), end, [0.2, 0.12], 1, group.children.length + 20), darkWood);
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
  const heightOf = (rank: number): number => (rank - 0.5) * THICKNESS * 1.25 + 0.005;
  /** Not quite squared up. */
  const stack = (place: Group, material: MeshStandardMaterial, rank: number): Mesh => {
    const card = add(place, material);
    card.rotation.set(-Math.PI / 2, 0, jitter(0.035));
    card.scale.setScalar(1.25);
    card.position.set(jitter(0.012), heightOf(rank), jitter(0.012));
    return card;
  };
  const tops = SUIT_NAMES.map((_, i) => {
    const place = new Group();
    place.position.x = (i - 2) * 1.09;
    lay(place, '#000000', 1, 0, 0.004, 0.02, WIDTH * 1.25 * 2.1, HEIGHT * 1.25 * 1.9);
    const top = stack(place, edge, 1);
    top.name = `stack ${i}`;
    stacks.add(place);
    return { place, top, below: [] as Mesh[] };
  });

  // The draw pile, never quite straight.
  const pile = new Group();
  lay(pile, '#000000', 1, 0, 0.004, 0.02, WIDTH * 2, HEIGHT * 1.85);
  const undrawn = new InstancedMesh(body, [back, edge], 50);
  const lying = new Matrix4().makeRotationX(-Math.PI / 2).scale(new Vector3(1, 1, PILED / THICKNESS));
  for (let i = 0; i < 50; i++) {
    const askew = new Matrix4().makeRotationY((random() - 0.5) * 0.09);
    askew.setPosition((random() - 0.5) * 0.035, (i + 0.5) * PILED, (random() - 0.5) * 0.035);
    undrawn.setMatrixAt(i, askew.multiply(lying));
  }
  undrawn.castShadow = undrawn.receiveShadow = true;
  undrawn.layers.set(UNREFLECTED);
  undrawn.layers.enable(ON_TABLE);
  // Marks the place when the pile runs out.
  const outline = new Mesh(new RingGeometry(0.46, 0.5, 4, 1, Math.PI / 4), edge);
  outline.scale.set(WIDTH * Math.SQRT2, HEIGHT * Math.SQRT2, 1);
  outline.rotation.x = -Math.PI / 2;
  outline.position.y = 0.004;
  outline.layers.set(UNREFLECTED);
  const number = makeLabel(2);
  number.resize(0.4);
  pile.name = 'pile';
  pile.add(undrawn, outline, number.sprite);
  group.add(pile);

  return {
    group,
    setLeft(count) {
      undrawn.count = count;
      undrawn.visible = count > 0;
      outline.visible = count === 0;
      number.sprite.position.y = count * PILED + 0.1;
      number.write(String(count));
    },
    setTop(card) {
      const { place, top, below } = tops[SUIT_NAMES.indexOf(card[0])]!;
      while (below.length >= card[1]) below.pop()!.removeFromParent();
      while (below.length < card[1] - 1) below.push(stack(place, edge, below.length + 1));
      top.material = [front(card), edge];
      top.position.y = heightOf(card[1]);
    },
    reveal: (card) => add(group, front(card)),
    arrange(layout) {
      pile.position.set(layout.pile.x, TABLE_TOP, layout.pile.z);
      yours.position.set(layout.yours.x, TABLE_TOP, layout.yours.z);
      stacks.position.set(0, TABLE_TOP, layout.stacks);
      far.position.set(0, TABLE_TOP, layout.far);
      // Square to the table's ends, the side hands couldn't be read.
      const { x, z, turn } = layout.side;
      left.position.set(-x, TABLE_TOP, z);
      left.rotation.y = turn;
      right.position.set(x, TABLE_TOP, z);
      right.rotation.y = -turn;
    },
  };
}
