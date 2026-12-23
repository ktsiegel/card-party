// Draws the front of a card at the size of the discards. The table's cards are bigger, and need more
// detail than this has.

import { START_CARD_RANK } from '@hanabi-live/game';
import type { SuitLook } from './suits.ts';

type Context = CanvasRenderingContext2D;
type Burst = readonly [x: number, y: number, reach: number];

// Everything is drawn from the card's center, in hanabi-live's units of 286 by 406.
const [WIDTH, HEIGHT] = [286, 406];

/** Slanted brush numbers, about 52 by 90. */
const NUMBERS: Record<number, string> = {
  1: 'M 8,24 C 18,19 27,12 33,1 V 90',
  2: 'M 5,24 C 8,8 17,1 29,1 C 43,1 51,10 51,23 C 51,45 26,62 3,88 C 20,82 38,92 57,84',
  3: 'M 6,15 C 12,5 19,1 29,1 C 42,1 49,9 49,20 C 49,33 38,41 22,43 C 42,42 54,50 54,65 C 54,81 42,90 26,90 C 14,90 6,85 1,76',
  4: 'M 34,1 C 26,25 14,46 0,62 C 20,58 40,63 61,58 M 43,30 V 91',
  5: 'M 53,2 C 40,6 28,1 16,4 L 11,41 C 17,35 23,33 30,33 C 45,33 54,44 54,60 C 54,79 42,90 26,90 C 14,90 6,85 1,76',
  // An S, for the START cards of "Up or Down".
  [START_CARD_RANK]: 'M 53,14 C 46,5 38,1 28,1 C 14,1 5,9 5,21 C 5,50 54,40 54,68 C 54,82 43,90 27,90 C 15,90 7,85 1,76',
};

/** Where each number's fireworks burst. They keep clear of the numbers. */
const BURSTS: Record<number, readonly Burst[]> = {
  1: [[24, -58, 88]],
  2: [[54, -104, 76], [-50, 66, 70]],
  3: [[56, -122, 60], [4, -24, 44], [-60, 74, 58]],
  4: [[20, -144, 44], [86, -92, 46], [2, -30, 43], [-60, 72, 56]],
  5: [[18, -148, 40], [88, -120, 40], [16, -50, 42], [-86, 62, 42], [-10, 66, 44]],
  [START_CARD_RANK]: [[0, 0, 110]],
};
const RAYS = 12;

/** Fills a circle with colors that fade outwards. */
function glow(context: Context, [x, y, reach]: Burst, ...colors: string[]): void {
  const light = context.createRadialGradient(x, y, 0, x, y, reach);
  colors.forEach((color, i) => light.addColorStop(i / (colors.length - 1), color));
  context.fillStyle = light;
  context.fillRect(x - reach, y - reach, reach * 2, reach * 2);
}

function drawBurst(context: Context, burst: Burst, color: string): void {
  const [x, y, reach] = burst;
  glow(context, [x, y, reach * 1.7], `${color}b8`, `${color}78`, `${color}2c`, `${color}00`);
  const trail = context.createRadialGradient(x, y, 0, x, y, reach);
  trail.addColorStop(0.3, '#ffffff');
  trail.addColorStop(0.7, color);
  context.strokeStyle = trail;
  context.lineWidth = reach * 0.13;
  context.beginPath();
  for (let i = 0; i < RAYS; i++) {
    const angle = (i / RAYS) * Math.PI * 2;
    const length = reach * (i % 2 ? 0.75 : 1);
    context.moveTo(x + Math.cos(angle) * reach * 0.3, y + Math.sin(angle) * reach * 0.3);
    context.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
  }
  context.stroke();
  glow(context, [x, y, reach * 0.42], '#ffffff', '#ffffffa0', '#ffffff00');
}

/** A night sky with as many fireworks as the card's number, in the format of the published game. */
export function drawCard({ symbol, colors, special }: SuitLook, rank: number, width: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((width * HEIGHT) / WIDTH);
  const context = canvas.getContext('2d')!;
  context.scale(width / WIDTH, width / WIDTH);
  context.translate(WIDTH / 2, HEIGHT / 2);
  context.lineJoin = context.lineCap = 'round';

  context.fillStyle = '#f6f3ec';
  context.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  context.save();
  context.beginPath();
  context.rect(-129, -189, 258, 378);
  context.clip();
  context.fillStyle = '#060d36';
  context.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  glow(context, [0, -10, 215], '#44bcf4', '#2790e2', '#1552b4', '#0a1f62', '#060d36');
  // Darker where the numbers go.
  for (const side of [-1, 1]) {
    glow(context, [side * 90, side * 110, 150], '#050a30e0', '#050a30b0', '#050a3000');
  }
  BURSTS[rank]!.forEach((burst, i) => drawBurst(context, burst, colors[i % colors.length]!));
  context.restore();

  const number = new Path2D();
  // A slanted brush: thick one way and thin the other.
  for (let i = -9; i <= 9; i++) {
    number.addPath(new Path2D(NUMBERS[rank]), new DOMMatrix([1.1, 0, -0.17, 1.08, i, i * -0.55]));
  }
  const badge = new Path2D();
  badge.addPath(new Path2D(symbol), new DOMMatrix([0.6, 0, 0, 0.6, 24, 150]));
  const ink = context.createLinearGradient(0, 0, 0, 190);
  const stops = colors.length > 1 ? colors : [`color-mix(in srgb, ${colors[0]}, #fff ${special ? 0 : 30}%)`, colors[0]!];
  stops.forEach((color, i) => ink.addColorStop(i / (stops.length - 1), color));
  for (const turn of [0, Math.PI]) {
    context.save();
    context.rotate(turn);
    context.translate(-97, -171);
    for (const [color, extra] of [['#04082a', special ? 24 : 13], [special ? '#ffffff' : ink, special ? 14 : 6], [ink, 0]] as const) {
      context.strokeStyle = context.fillStyle = color;
      context.lineWidth = 8 + extra;
      context.stroke(number);
      context.lineWidth = extra;
      if (extra) context.stroke(badge);
      context.fill(badge);
    }
    context.restore();
  }
  return canvas;
}
