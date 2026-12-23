/**
 * Variant study (C8): draws a card of any curated variant in the look of ../look/cards.ts.
 * The first half is copied from there, because its helpers are private. A standard card comes out the same.
 * The second half is new: more suits, and the marks on a card's edge that tell how clues touch it.
 */
import { seededRandom } from '../look/shared';
import type { SuitName } from '../look/suits';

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
export interface Style {
  rays: number;
  inner: number;
  width: number;
  spread: number;
  droop: number;
  tip: number;
  shells: number;
}
export const STYLES: Record<SuitName, Style> = {
  red: { rays: 20, inner: 0.45, width: 0.1, spread: 0.16, droop: 0, tip: 0, shells: 2 },
  yellow: { rays: 22, inner: 0.05, width: 0.075, spread: 0.55, droop: 0, tip: 0.05, shells: 1 },
  green: { rays: 13, inner: 0, width: 0.1, spread: 0.2, droop: 0.5, tip: 0.07, shells: 1 },
  blue: { rays: 18, inner: 0.74, width: 0.12, spread: 0.02, droop: 0, tip: 0, shells: 3 },
  purple: { rays: 34, inner: 0.1, width: 0.04, spread: 0.14, droop: 0.12, tip: 0.05, shells: 1 },
};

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


/** A suit as it is drawn. */
export interface Look {
  symbol: string;
  /** Firelight: a spark color and the hotter color at its heart. A card's bursts take them in turn. */
  lights: [spark: string, heart: string][];
  style: Style;
  /** From the middle of the sky to its edge. */
  sky?: string[];
  /** Colors of the number and symbol from top to bottom, where they are not the first light's. */
  ink?: string[];
  /** The line around the number, for a suit too dark to show on the sky. */
  rim?: string;
  /** Splits each burst and the number between two lights, for a suit that two colors of clue touch. */
  split?: boolean;
  /** Symbols of the two colors, one under the other, in place of the suit's own. */
  pair?: [string, string];
  /** Draws the suit's own symbol large, as one firework, and not in the corners. */
  emblem?: boolean;
}

/** What a card's edge and corner say about it, beyond its suit and number. */
export interface Marks {
  /** The colors of clue that touch it: every one, none, or these. A card touched by its own color only has no frame. */
  frame?: { every: string[] } | 'none' | { colors: string[] };
  /** The symbol of the one color that touches it, where the card's own symbol doesn't say. */
  color?: { symbol: string; fill: string };
  /** The numbers that touch it: every one, none, or another than its own. */
  number?: 'every' | 'none' | number;
  /** The numbers that a clue can name in this variant, such as "2-5". */
  range?: string;
  /** Play and discard trade places. */
  swap?: boolean;
  /** Its suit is built from 5 down to 1. */
  down?: boolean;
  /** How many copies the deck has, where it is not the usual number. */
  copies?: number;
  /** Which of two suits that the same clues touch. */
  twin?: 'sun' | 'moon';
}

/** The rank of a start card, as in hanabi-live. */
export const START = 7;
const START_SIGN = 'M 22,2 V 90 M -4,28 L 22,2 L 48,28 M -4,64 L 22,90 L 48,64';

export const NIGHT = ['#44bcf4', '#2790e2', '#1552b4', '#0a1f62', '#060d36'];

/** One card goes each way. */
const SWAP = ['M -30,-22 H 4 V -36 L 34,-16 L 4,4 V -10 H -30 Z', 'M 30,22 H -4 V 36 L -34,16 L -4,-4 V 10 H 30 Z'] as const;

/** Symbols whose holes follow the even-odd rule. Others are drawn as in cards.ts. */
export const HOLED = new Set<string>();

/** A band just inside the card's edge. */
function drawFrame(context: Context, frame: NonNullable<Marks['frame']>, small: boolean): void {
  const wide = small ? 22 : 19;
  const inset = 4 + wide / 2;
  const [w, h] = [143 - inset, 203 - inset];
  const band = new Path2D();
  band.roundRect(-w, -h, w * 2, h * 2, 14);
  context.lineCap = 'butt';
  context.strokeStyle = '#0a0f26';
  context.lineWidth = wide + 5;
  context.stroke(band);
  context.lineWidth = wide;
  // The band's length without its rounded corners' savings.
  const around = 4 * (w + h) - 8 * 14 + 2 * Math.PI * 14;
  if (frame === 'none') {
    // Unlit: a row of empty boxes.
    const count = 26;
    context.setLineDash([around / count - 10, 10]);
    context.strokeStyle = '#e8ecf6';
    context.stroke(band);
    context.setLineDash([around / count - 20, 20]);
    context.lineDashOffset = -5;
    context.lineWidth = wide - 9;
    context.strokeStyle = '#0a0f26';
    context.stroke(band);
  } else if ('every' in frame) {
    const count = Math.round(20 / frame.every.length) * frame.every.length;
    const step = around / count;
    context.setLineDash([step - 7, around - step + 7]);
    for (let i = 0; i < count; i++) {
      context.lineDashOffset = -i * step;
      context.strokeStyle = frame.every[i % frame.every.length]!;
      context.stroke(band);
    }
  } else {
    // Two colors meet at opposite corners.
    frame.colors.forEach((color, i) => {
      context.save();
      if (frame.colors.length > 1) {
        context.beginPath();
        const side = i ? 1 : -1;
        context.moveTo(143, -203);
        context.lineTo(-143, 203);
        context.lineTo(143 * side, 203 * side);
        context.clip();
      }
      context.strokeStyle = color;
      context.stroke(band);
      context.restore();
    });
  }
  context.setLineDash([]);
  context.lineDashOffset = 0;
}

/** A speech bubble: what a clue has to say to touch this card. */
function bubble(context: Context, x: number, y: number, fill: string, edge: string): void {
  context.save();
  context.translate(x, y);
  const shape = new Path2D('M -34,-32 H 34 Q 42,-32 42,-24 V 22 Q 42,30 34,30 H 14 L 22,48 L -8,30 H -34 Q -42,30 -42,22 V -24 Q -42,-32 -34,-32 Z');
  context.lineJoin = 'round';
  context.strokeStyle = '#04082a';
  context.lineWidth = 13;
  context.stroke(shape);
  context.strokeStyle = edge;
  context.lineWidth = 6;
  context.stroke(shape);
  context.fillStyle = fill;
  context.fill(shape);
  context.restore();
}

/** Draws a symbol. */
export function drawSymbol(context: Context, symbol: string, x: number, y: number, scale: number, fill: string | CanvasGradient): void {
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  context.fillStyle = fill;
  context.fill(new Path2D(symbol), HOLED.has(symbol) ? 'evenodd' : 'nonzero');
  context.restore();
}

function write(context: Context, text: string, x: number, y: number, size: number, fill: string): void {
  context.font = `900 ${size}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = fill;
  context.fillText(text, x, y);
}

function strike(context: Context, x: number, y: number): void {
  context.lineCap = 'round';
  for (const [color, wide] of [['#0a0f26', 17], ['#ff5a3c', 8]] as const) {
    context.strokeStyle = color;
    context.lineWidth = wide;
    context.stroke(new Path2D(`M ${x - 33},${y + 22} L ${x + 33},${y - 24}`));
  }
}

function drawMarks(context: Context, marks: Marks): void {
  let y = -140;
  const x = 74;
  const next = (): number => (y += 82) - 82;
  if (marks.frame === 'none') {
    // A color wheel, crossed out.
    const at = next();
    bubble(context, x, at, '#0a0f26', '#ffffff');
    ['#ff2a1c', '#ffe01a', '#1ff03a', '#3585ff', '#ab4dff'].forEach((color, i) => {
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(x, at - 1);
      context.arc(x, at - 1, 26, (i * Math.PI) / 2.5, ((i + 1) * Math.PI) / 2.5);
      context.fill();
    });
    strike(context, x, at);
  }
  if (marks.color) {
    const at = next();
    bubble(context, x, at, marks.color.fill, '#ffffff');
    context.lineJoin = 'round';
    drawSymbol(context, marks.color.symbol, x, at - 1, 0.42, '#0a0f26');
  }
  if (marks.twin) {
    const at = next();
    const sun = marks.twin === 'sun';
    for (const [color, r] of [['#04082a', 46], ['#ffffff', 41], [sun ? '#8fd0ff' : '#0a1024', 35]] as const) {
      context.fillStyle = color;
      context.beginPath();
      context.arc(x, at, r, 0, 7);
      context.fill();
    }
    context.fillStyle = sun ? '#ffd400' : '#fff6d8';
    context.beginPath();
    if (sun) {
      for (let i = 0; i < 20; i++) context.lineTo(x + Math.cos((i * Math.PI) / 10) * (i % 2 ? 33 : 21), at + Math.sin((i * Math.PI) / 10) * (i % 2 ? 33 : 21));
      context.fill();
      context.lineWidth = 3;
      context.strokeStyle = '#7a3c00';
      context.closePath();
      context.stroke();
    } else {
      context.arc(x - 2, at, 27, 0.55, 5.3);
      context.quadraticCurveTo(x - 14, at - 4, x + 21, at + 14);
      context.fill();
    }
  }
  if (marks.number !== undefined) {
    const at = next();
    if (marks.number === 'every') {
      bubble(context, x, at, '#ffd23e', '#fff6d0');
      write(context, marks.range ?? '1-5', x, at + 16, 45, '#1a0d04');
    } else if (marks.number === 'none') {
      bubble(context, x, at, '#0a0f26', '#ffffff');
      write(context, '#', x, at + 23, 68, '#ffffff');
      strike(context, x, at);
    } else {
      bubble(context, x, at, '#fff6e2', '#ffd23e');
      write(context, `“${marks.number}”`, x, at + 17, 47, '#1a0d04');
    }
  }
  if (marks.swap || marks.down) {
    const at = next();
    for (const [color, r] of [['#04082a', 46], ['#ffffff', 41], ['#1a0d04', 35]] as const) {
      context.fillStyle = color;
      context.beginPath();
      context.arc(x, at, r, 0, 7);
      context.fill();
    }
    if (marks.down) drawSymbol(context, 'M -10,-32 H 10 V 0 H 30 L 0,34 L -30,0 H -10 Z', x, at, 0.86, '#ffd23e');
    else {
      drawSymbol(context, SWAP[0], x, at, 0.86, '#ffffff');
      drawSymbol(context, SWAP[1], x, at, 0.86, '#ffb347');
    }
  }
  if (marks.copies !== undefined) {
    // A paper tag.
    context.save();
    context.translate(-70, 146);
    const tag = new Path2D();
    tag.roundRect(-47, -31, 94, 62, 9);
    for (const [color, wide] of [['#04082a', 13], ['#a3160f', 6]] as const) {
      context.strokeStyle = color;
      context.lineWidth = wide;
      context.stroke(tag);
    }
    context.fillStyle = '#fff6e2';
    context.fill(tag);
    write(context, `×${marks.copies}`, 0, 21, 60, '#7a0f0a');
    context.restore();
  }
}

const mixed = (color: string, white: number): string => `color-mix(in srgb, ${color}, #fff ${white}%)`;

/** A card of any curated variant. A standard suit without marks is the same as `printFace` in cards.ts. */
export function printCard(look: Look, rank: number, marks: Marks = {}, pixels = 384, seed = 3): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixels;
  canvas.height = Math.round((pixels * 406) / 286);
  const context = canvas.getContext('2d')!;
  const small = pixels < 200;
  const random = seededRandom(rank * 10 + seed);
  const { lights, style, sky = NIGHT, split } = look;
  night(context, pixels, sky, random);
  const dusk = sky.at(-1)!;
  const shade = look.rim ? '#ffffff' : '#050a30';
  for (const side of [-1, 1]) {
    context.save();
    context.scale(0.5, 1);
    glow(context, side * 144, side * 100, 165, `${shade}e0`, `${shade}b0`, `${shade}00`);
    context.restore();
  }
  const shown = small ? { ...style, rays: Math.round(style.rays * 0.6), width: style.width * 1.8, shells: 1 } : style;
  const places: [number, number, number][] = look.emblem ? [[0, 14, 118]] : rank === START ? [[28, 6, 92]] : BURSTS[rank]!;
  places.forEach((place, i) => {
    if (split) {
      for (const half of [0, 1]) {
        context.save();
        context.beginPath();
        // Slanted, like the numbers.
        const [x, y] = place;
        context.moveTo(x + 60, y - 300);
        context.lineTo(x - 60, y + 300);
        context.lineTo(half ? 900 : -900, y + 300);
        context.lineTo(half ? 900 : -900, y - 300);
        context.clip();
        burst(context, shown, lights[half]!, place, random);
        context.restore();
      }
    } else burst(context, shown, lights[i % lights.length]!, place, random);
  });
  if (!small) skyline(context, look.rim ? '#5b6170' : lights[0]![0], look.rim ? '#14161f' : '#070b2a');
  if (look.emblem) {
    const [spark, heart] = lights[0]!;
    context.save();
    context.translate(0, 14);
    context.scale(1.3, 1.3);
    const shape = new Path2D(look.symbol);
    context.lineJoin = 'round';
    for (const [color, wide] of [['#04082a', 15], ['#ffffff', 6]] as const) {
      context.strokeStyle = color;
      context.lineWidth = wide;
      context.stroke(shape);
    }
    const light = context.createRadialGradient(0, 0, 0, 0, 0, 70);
    light.addColorStop(0, heart);
    light.addColorStop(1, spark);
    context.fillStyle = '#04082a';
    context.fill(shape, 'nonzero');
    context.fillStyle = light;
    context.fill(shape, HOLED.has(look.symbol) ? 'evenodd' : 'nonzero');
    context.restore();
  }
  finish(context);
  if (marks.frame) drawFrame(context, marks.frame, small);

  context.lineJoin = context.lineCap = 'round';
  const number = new Path2D();
  const strokes = rank === START ? START_SIGN : NUMBERS[rank]!;
  for (let i = -9; i <= 9; i++) number.addPath(new Path2D(strokes), new DOMMatrix(rank === START ? [1.1, 0, 0, 1, i * 0.45, 0] : [1.1, 0, -0.17, 1.08, i, i * -0.55]));
  const first = lights[0]![0];
  const ink = context.createLinearGradient(0, 0, 0, 180);
  if (look.ink) look.ink.forEach((color, i) => ink.addColorStop((i / Math.max(1, look.ink!.length - 1)), color));
  else {
    ink.addColorStop(0, mixed(first, 40));
    ink.addColorStop(0.55, first);
    ink.addColorStop(0.62, mixed(first, 45));
    ink.addColorStop(1, mixed(first, 15));
  }
  const pairInk = context.createLinearGradient(0, 0, 0, 96);
  if (split) {
    for (const [at, light] of [[0, 0], [0.5, 0], [0.5, 1], [1, 1]] as const) pairInk.addColorStop(at, mixed(lights[light]![0], 12));
  }
  const inked = split && !look.ink ? pairInk : ink;
  const rim = look.rim ?? (split ? '#ffffff' : small ? inked : look.ink ? '#ffffff' : mixed(first, 75));
  const badges: [string, number, string | CanvasGradient][] = look.pair
    ? look.pair.map((symbol, i) => [symbol, 148 + i * 78, lights[i]![0]])
    : look.emblem ? [] : [[look.symbol, 150, ink]];
  const halo = look.rim ? dusk : '#04082a';
  // A start card's word takes the place of its lower corner.
  for (const turn of rank === START ? [0] : [0, Math.PI]) {
    context.save();
    context.rotate(turn);
    context.translate(-97, -171);
    for (const [color, extra] of [[halo, 13], [rim, 6], [undefined, 0]] as const) {
      context.strokeStyle = color ?? inked;
      context.lineWidth = 8 + extra;
      context.stroke(number);
      for (const [symbol, y, fill] of badges) {
        const badge = new Path2D();
        badge.addPath(new Path2D(symbol), new DOMMatrix([0.6, 0, 0, 0.6, 24, y]));
        context.strokeStyle = context.fillStyle = color ?? fill;
        context.lineWidth = extra;
        if (extra) context.stroke(badge);
        context.fill(badge, extra || !HOLED.has(symbol) ? 'nonzero' : 'evenodd');
      }
    }
    context.restore();
  }
  if (rank === START) {
    context.save();
    // Slanted like the numbers.
    context.transform(1, 0, -0.17, 1, 4, 128);
    context.lineJoin = 'round';
    context.font = '900 74px system-ui, sans-serif';
    context.textAlign = 'center';
    for (const [color, wide] of [['#04082a', 24], ['#ffffff', 12]] as const) {
      context.strokeStyle = color;
      context.lineWidth = wide;
      context.strokeText('START', 0, 26, 236);
    }
    context.fillStyle = mixed(first, 10);
    context.fillText('START', 0, 26, 236);
    context.restore();
  }
  drawMarks(context, marks);
  return canvas;
}
