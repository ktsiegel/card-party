// Draws both sides of a card, for the table and, smaller, for the discards.

import { type KnownCardIdentity, START_CARD_RANK, type Variant } from '@hanabi-live/game';
import { drawFrame, drawMarks, marksOf } from './card-marks.ts';
import { seededRandom } from './scene/shared.ts';
import { DOUBLE, type Firework, PALM, PEONY, RINGS, suitLook } from './suits.ts';

type Context = CanvasRenderingContext2D;
type Burst = readonly [x: number, y: number, reach: number];

// Everything is drawn from the card's center, in hanabi-live's units of 286 by 406.
export const [WIDTH, HEIGHT] = [286, 406];
/** Narrower cards, in pixels, get bolder fireworks and none of the detail that would only blur. */
const SMALL = 200;

/** Slanted brush numbers, about 52 by 90. */
export const NUMBERS: Record<number, string> = {
  1: 'M 8,24 C 18,19 27,12 33,1 V 90',
  2: 'M 5,24 C 8,8 17,1 29,1 C 43,1 51,10 51,23 C 51,45 26,62 3,88 C 20,82 38,92 57,84',
  3: 'M 6,15 C 12,5 19,1 29,1 C 42,1 49,9 49,20 C 49,33 38,41 22,43 C 42,42 54,50 54,65 C 54,81 42,90 26,90 C 14,90 6,85 1,76',
  4: 'M 34,1 C 26,25 14,46 0,62 C 20,58 40,63 61,58 M 43,30 V 91',
  5: 'M 53,2 C 40,6 28,1 16,4 L 11,41 C 17,35 23,33 30,33 C 45,33 54,44 54,60 C 54,79 42,90 26,90 C 14,90 6,85 1,76',
  // For the START cards of "Up or Down", which go either way.
  [START_CARD_RANK]: 'M 22,2 V 90 M -4,28 L 22,2 L 48,28 M -4,64 L 22,90 L 48,64',
};

/** Where each number's fireworks burst, and how far they reach. They keep clear of the numbers. */
export const BURSTS: Record<number, readonly Burst[]> = {
  1: [[24, -58, 88]],
  2: [[54, -104, 76], [-50, 66, 70]],
  3: [[56, -122, 60], [4, -24, 44], [-60, 74, 58]],
  4: [[20, -144, 44], [86, -92, 46], [2, -30, 43], [-60, 72, 56]],
  5: [[18, -148, 40], [88, -120, 40], [16, -50, 42], [-86, 62, 42], [-10, 66, 44]],
  [START_CARD_RANK]: [[28, 6, 92]],
};
const EMBLEM_BURST: Burst = [0, 14, 118];

/** The plum branch on the back: how thick each part is, and its path. */
const BRANCHES = [
  [9, 'M 140,-62 C 110,-52 96,-70 66,-56'],
  [5, 'M 70,-57 C 44,-46 34,-60 4,-38 M 104,-60 C 92,-84 70,-86 58,-104'],
  [3, 'M 36,-52 C 22,-66 8,-64 -4,-74 M 84,-60 C 74,-40 56,-34 50,-16 M 78,-86 C 76,-100 84,-108 82,-120'],
] as const;
const BLOSSOMS = [[4, -38], [-4, -74], [22, -64], [50, -16], [66, -36], [58, -104], [82, -120], [70, -88], [44, -52]] as const;

/** Fills a circle with colors that fade outwards. */
function glow(context: Context, [x, y, reach]: Burst, ...colors: string[]): void {
  const light = context.createRadialGradient(x, y, 0, x, y, reach);
  colors.forEach((color, i) => light.addColorStop(i / (colors.length - 1), color));
  context.fillStyle = light;
  context.fillRect(x - reach, y - reach, reach * 2, reach * 2);
}

function dot(context: Context, x: number, y: number, radius: number): void {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

export function drawBurst(context: Context, burst: Burst, firework: Firework, color: string, heart: string, random: () => number): void {
  const [x, y, reach] = burst;
  // The light it throws on the smoke around it.
  glow(context, [x, y, reach * 1.7], `${color}b8`, `${color}78`, `${color}2c`, `${color}00`);
  const { rays, inner, width, spread, droop, tip, shells } = firework;
  const trail = context.createRadialGradient(x, y, 0, x, y, reach * 1.1);
  trail.addColorStop(0, '#ffffff');
  trail.addColorStop(0.35, heart);
  trail.addColorStop(0.75, `color-mix(in srgb, ${color}, ${heart} 20%)`);
  trail.addColorStop(1, `color-mix(in srgb, ${color}, ${heart} 45%)`);
  context.fillStyle = trail;
  for (let shell = 0; shell < shells; shell++) {
    const size = reach * (1 - shell * 0.34);
    for (let i = 0; i < rays; i++) {
      const angle = ((i + shell / 2 + (random() - 0.5) * 0.5) / rays) * Math.PI * 2;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const length = size * (1 - random() * spread);
      const thick = size * width * (0.7 + random() * 0.6);
      // Along the ray, sagging as sparks fall.
      const at = (t: number) => [x + cos * length * t, y + sin * length * t + droop * size * t * t] as const;
      const [tailX, tailY] = at(inner);
      const [bendX, bendY] = at((inner + 1) / 2);
      const [headX, headY] = at(1 - tip);
      const [offX, offY] = [(-sin * thick) / 2, (cos * thick) / 2];
      context.globalAlpha = 0.65 + random() * 0.35;
      context.beginPath();
      context.moveTo(tailX, tailY);
      context.quadraticCurveTo(bendX + offX, bendY + offY, headX + offX, headY + offY);
      context.lineTo(headX - offX, headY - offY);
      context.quadraticCurveTo(bendX - offX, bendY - offY, tailX, tailY);
      context.fill();
      dot(context, headX, headY, Math.max(thick / 2, size * tip * (0.7 + random() * 0.6)));
    }
  }
  context.globalAlpha = 1;
  glow(context, [x, y, reach * 0.42], '#ffffff', `${heart}a0`, `${heart}00`);
}

/** A pagoda above a wall and trees, its roofs lit from the sky in `light`. */
export function drawSkyline(context: Context, light: string, dark: string): void {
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
    for (let i = -1; i <= 1; i += 1 / 8) {
      context.moveTo(i * half * 0.4, -rise);
      context.quadraticCurveTo(i * half * 0.6, -rise * 0.2, i * half * 1.15, rise * 0.3);
    }
    context.stroke();
    context.restore();
  };
  context.fillStyle = dark;
  for (let x = -140; x < 150; x += 11) dot(context, x, 180 - 10 * Math.cos(x * 0.045) - 4 * Math.sin(x * 0.9), 15);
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

/**
 * A white card with the fine weave and shaded edge of a printed one. Its picture is a night sky of these
 * colors, from the middle out, and what `draw` adds to it.
 */
export function drawPicture(width: number, sky: readonly string[], random: () => number, draw: (context: Context) => void): Context {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((width * HEIGHT) / WIDTH);
  const context = canvas.getContext('2d')!;
  context.scale(width / WIDTH, width / WIDTH);
  context.translate(WIDTH / 2, HEIGHT / 2);
  const fill = (color: string): void => {
    context.fillStyle = color;
    context.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  };
  fill('#f6f3ec');
  context.save();
  context.beginPath();
  context.rect(-129, -189, 258, 378);
  context.clip();
  fill(sky.at(-1)!);
  context.save();
  context.scale(0.74, 1);
  glow(context, [0, -10, 245], ...sky);
  context.restore();
  // Drifting smoke, then stars.
  for (let i = 0; i < 7; i++) glow(context, [random() * 220 - 110, random() * 260 - 130, 40 + random() * 50], '#ffffff16', '#ffffff0a', '#ffffff00');
  context.fillStyle = '#ffffff';
  for (let i = 0; i < 60; i++) {
    context.globalAlpha = 0.25 + random() * 0.6;
    dot(context, random() * 258 - 129, random() * 300 - 189, 0.5 + random() ** 4 * 1.3);
  }
  context.globalAlpha = 1;
  draw(context);
  context.restore();

  context.strokeStyle = '#0006';
  context.lineWidth = 1.2;
  context.strokeRect(-129, -189, 258, 378);
  context.beginPath();
  for (let x = -143; x < 143; x += 2.4) context.rect(x, -203, 0.8, HEIGHT);
  for (let y = -203; y < 203; y += 2.4) context.rect(-143, y, WIDTH, 0.8);
  context.fillStyle = '#00000012';
  context.fill();
  const edge = context.createLinearGradient(-143, -203, 143, 203);
  edge.addColorStop(0, '#ffffff');
  edge.addColorStop(1, '#8d8778');
  context.strokeStyle = edge;
  context.lineWidth = 5;
  context.beginPath();
  context.roundRect(-143, -203, WIDTH, HEIGHT, 23);
  context.stroke();
  return context;
}

/** Lines around a shape, from the widest to the shape itself. */
const EDGES = [13, 6, 0] as const;
export const DARK = '#04082a';

/** A suit's symbol as one large firework. */
function drawEmblem(context: Context, symbol: string, color: string, heart: string): void {
  const shape = new Path2D(symbol);
  context.save();
  context.translate(0, 14);
  context.scale(1.3, 1.3);
  context.lineJoin = 'round';
  for (const [style, width] of [[DARK, 15], ['#ffffff', 6]] as const) {
    context.strokeStyle = style;
    context.lineWidth = width;
    context.stroke(shape);
  }
  context.fillStyle = DARK;
  context.fill(shape);
  const light = context.createRadialGradient(0, 0, 0, 0, 0, 70);
  light.addColorStop(0, heart);
  light.addColorStop(1, color);
  context.fillStyle = light;
  context.fill(shape, 'evenodd');
  context.restore();
}

/** The word on a START card, slanted like the numbers. */
function drawStart(context: Context, color: string): void {
  context.save();
  context.transform(1, 0, -0.17, 1, 4, 128);
  context.font = '900 74px system-ui, sans-serif';
  context.textAlign = 'center';
  for (const [style, width] of [[DARK, 24], ['#ffffff', 12]] as const) {
    context.strokeStyle = style;
    context.lineWidth = width;
    context.strokeText('START', 0, 26, 236);
  }
  context.fillStyle = color;
  context.fillText('START', 0, 26, 236);
  context.restore();
}

/**
 * A night sky with as many fireworks as the card's number, in the format of the published game. With `danger`, an
 * exclamation point warns that no other copy is left.
 */
export function drawCard(variant: Variant, card: KnownCardIdentity, width: number, danger = false): HTMLCanvasElement {
  const { suitIndex, rank } = card;
  const { symbols, colors, hearts, firework, sky, ink, dark, emblem, twin } = suitLook(variant, suitIndex);
  const marks = marksOf(variant, card);
  const color = colors[0]!;
  const start = rank === START_CARD_RANK;
  /** Two colors of clue touch it, and each has half of the number and of every firework. */
  const split = symbols.length > 1;
  const small = width < SMALL;
  const random = seededRandom(rank * 10 + variant.suits[suitIndex]!.name.length);
  const context = drawPicture(width, sky, random, (picture) => {
    // Where the numbers go, darker, or paler if they are dark.
    const shade = dark ? '#ffffff' : '#050a30';
    for (const side of [-1, 1]) {
      picture.save();
      picture.scale(0.5, 1);
      glow(picture, [side * 144, side * 100, 165], `${shade}e0`, `${shade}b0`, `${shade}00`);
      picture.restore();
    }
    const shown = small ? { ...firework, rays: Math.round(firework.rays * 0.6), width: firework.width * 1.8, shells: 1 } : firework;
    (emblem ? [EMBLEM_BURST] : BURSTS[rank]!).forEach((burst, i) => {
      if (!split) return drawBurst(picture, burst, shown, colors[i % colors.length]!, hearts[i % colors.length]!, random);
      const [x, y] = burst;
      colors.forEach((half, side) => {
        picture.save();
        picture.clip(new Path2D(`M ${x + 60},${y - 300} L ${x - 60},${y + 300} H ${side ? 900 : -900} V ${y - 300} Z`));
        drawBurst(picture, burst, shown, half, hearts[side]!, random);
        picture.restore();
      });
    });
    if (!small) drawSkyline(picture, dark ? hearts[0]! : color, dark ? color : '#070b2a');
    if (emblem) drawEmblem(picture, symbols[0]!, color, hearts[0]!);
  });
  if (marks.colors) drawFrame(context, marks.colors, small);

  context.lineJoin = context.lineCap = 'round';
  const number = new Path2D();
  // A slanted brush: thick one way and thin the other.
  for (let i = -9; i <= 9; i++) {
    number.addPath(new Path2D(NUMBERS[rank]), new DOMMatrix(start ? [1.1, 0, 0, 1, i * 0.45, 0] : [1.1, 0, -0.17, 1.08, i, i * -0.55]));
  }
  const pale = (tint: string, white: number) => `color-mix(in srgb, ${tint}, #fff ${white}%)`;
  const halves = split && !ink;
  const paint = context.createLinearGradient(0, 0, 0, halves ? 96 : 180);
  if (ink) {
    ink.forEach((stripe, i) => paint.addColorStop(i / Math.max(1, ink.length - 1), stripe));
  } else if (halves) {
    colors.forEach((half, i) => [i / 2, (i + 1) / 2].forEach((at) => paint.addColorStop(at, pale(half, 12))));
  } else {
    paint.addColorStop(0, pale(color, 40));
    paint.addColorStop(0.55, color);
    paint.addColorStop(0.62, pale(color, 45));
    paint.addColorStop(1, pale(color, 15));
  }
  const badges = (emblem ? [] : split ? colors : [paint]).map((fill, i) => {
    const badge = new Path2D();
    badge.addPath(new Path2D(symbols[i]), new DOMMatrix([0.6, 0, 0, 0.6, 24, split ? 148 + i * 78 : 150]));
    return [badge, fill] as const;
  });
  const rim = ink || split ? '#ffffff' : small ? paint : pale(color, 75);
  // A START card has its word in place of the lower corner.
  for (const turn of start ? [0] : [0, Math.PI]) {
    context.save();
    context.rotate(turn);
    context.translate(-97, -171);
    for (const extra of EDGES) {
      const edge = extra === 13 ? (dark ? sky.at(-1)! : DARK) : rim;
      context.strokeStyle = extra ? edge : paint;
      context.lineWidth = 8 + extra;
      context.stroke(number);
      for (const [badge, fill] of badges) {
        context.strokeStyle = edge;
        context.lineWidth = extra;
        if (extra) context.stroke(badge);
        context.fillStyle = extra ? edge : fill;
        context.fill(badge, extra ? 'nonzero' : 'evenodd');
      }
    }
    context.restore();
  }
  if (start) drawStart(context, pale(color, 10));
  drawMarks(context, marks, twin, symbols[2], danger);
  return context.canvas;
}

/** Darkens a picture and takes some of its color, or nearly all if `gray`. It stays easy to read. */
export function dim(picture: HTMLCanvasElement, gray = false): HTMLCanvasElement {
  const context = picture.getContext('2d')!;
  context.save();
  context.resetTransform();
  for (const [blend, color] of [['saturation', gray ? '#808080c4' : '#80808040'], ['source-over', gray ? '#0a0c1640' : '#0a0c1652']] as const) {
    context.globalCompositeOperation = blend;
    context.fillStyle = color;
    context.fillRect(0, 0, picture.width, picture.height);
  }
  context.restore();
  return picture;
}

/** The same for every card: silver fireworks behind a plum branch. */
export function drawBack(width: number): HTMLCanvasElement {
  const random = seededRandom(5);
  return drawPicture(width, ['#8791a6', '#5f6a82', '#3d465d', '#262d42', '#171c2e'], random, (sky) => {
    for (const [firework, ...burst] of [[PEONY, -52, -112, 74], [DOUBLE, 40, 0, 88], [PALM, 74, -130, 56], [RINGS, -72, 48, 48]] as const) {
      drawBurst(sky, burst, firework, '#c4ccda', '#ffffff', random);
    }
    drawSkyline(sky, '#9aa3b5', '#0e1222');
    sky.strokeStyle = sky.fillStyle = '#0e1222';
    sky.lineCap = 'round';
    for (const [thick, path] of BRANCHES) {
      sky.lineWidth = thick;
      sky.stroke(new Path2D(path));
    }
    for (const [x, y] of BLOSSOMS) {
      for (let i = 0; i < 5; i++) dot(sky, x + 4.5 * Math.cos(i * 1.257), y + 4.5 * Math.sin(i * 1.257), 3.6);
    }
  }).canvas;
}
