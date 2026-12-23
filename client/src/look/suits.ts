export type SuitName = 'red' | 'yellow' | 'green' | 'blue' | 'white';

export interface Suit {
  name: SuitName;
  /** Card face. */
  field: string;
  /** Symbol and number on the card face. */
  ink: string;
  /** Firework color, and the hotter color at its heart. */
  spark: string;
  heart: string;
  /** SVG path in a 100 by 100 box, filled with the even-odd rule. */
  symbol: string;
}

function star(points: number, outer: number, inner: number): string {
  const corners = Array.from({ length: points * 2 }, (_, i) => {
    const radius = i % 2 ? inner : outer;
    const angle = (i / points - 0.5) * Math.PI;
    return `${(50 + Math.cos(angle) * radius).toFixed(1)} ${(50 + Math.sin(angle) * radius).toFixed(1)}`;
  });
  return `M${corners.join('L')}Z`;
}

const wave = (y: number): string =>
  `M4 ${y}C14 ${y - 20} 34 ${y - 20} 50 ${y}C62 ${y + 14} 82 ${y + 14} 96 ${y - 4}` +
  `L96 ${y + 11}C82 ${y + 29} 62 ${y + 29} 50 ${y + 15}C34 ${y - 5} 14 ${y - 5} 4 ${y + 15}Z`;

/** Each suit has its own symbol and its own style of firework, so color is never the only cue. */
export const SUITS: Record<SuitName, Suit> = {
  red: {
    name: 'red',
    field: '#b3200f',
    ink: '#fff0d6',
    spark: '#ff3200',
    heart: '#ffa21c',
    symbol:
      'M54 4C60 26 84 38 82 65C80 84 67 96 50 96C33 96 18 84 18 64C18 49 28 42 32 27C41 34 44 41 45 48C53 38 56 22 54 4Z' +
      'M51 58C54 66 63 70 62 79C61 86 56 90 50 90C43 90 38 85 38 78C38 70 47 67 51 58Z',
  },
  yellow: {
    name: 'yellow',
    field: '#eda312',
    ink: '#3d1c04',
    spark: '#ffa310',
    heart: '#fff0b8',
    symbol: star(8, 48, 21),
  },
  green: {
    name: 'green',
    field: '#0f7446',
    ink: '#f3f6d2',
    spark: '#1cf07a',
    heart: '#e6ff9a',
    symbol:
      'M90 8C42 8 12 32 12 64C12 74 15 81 20 86L8 98L13 100L27 90C64 96 92 66 90 8Z' + 'M70 30C52 44 36 62 25 82C32 60 48 42 70 30Z',
  },
  blue: {
    name: 'blue',
    field: '#1450ad',
    ink: '#e6f3ff',
    spark: '#1f6dff',
    heart: '#b8f0ff',
    symbol: wave(24) + wave(49) + wave(74),
  },
  white: {
    name: 'white',
    field: '#f2e8d2',
    ink: '#1b2440',
    spark: '#ffe9c4',
    heart: '#dfeaff',
    symbol: 'M60 5A46 46 0 1 0 95 60A37 37 0 1 1 60 5Z',
  },
};

export const SUIT_NAMES = Object.keys(SUITS) as SuitName[];
