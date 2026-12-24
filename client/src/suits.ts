// How each suit looks. Its symbol tells it apart from the others of its variant without its color.

import type { Color, Suit, Variant } from '@hanabi-live/game';

/**
 * SVG paths centered on 0, about 125 units across, with holes by the even-odd rule. The first five are
 * from hanabi-live (GPL-3.0): drawPipFunctions.ts.
 */
const SYMBOLS = {
  red:
    'M 19.88,24.419 C -33.438,29.451 -29.131,-3.796 -19.88,-24.426 C 33.438,-29.458 29.138,3.789 ' +
    '19.88,24.419 M -8.108,-62.542 C -13.246,-62.542 -17.228,-52.056 -19.873,-42.033 C ' +
    '-87.905,-22.971 -71.695,62.556 8.116,62.542 C 13.253,62.542 17.228,52.055 19.88,42.026 C ' +
    '87.905,22.979 71.688,-62.556 -8.108,-62.542 Z',
  yellow:
    'M -28.673,17.938 C -16.652,11.349 -2.065,1.479 8.793,-9.983 C 8.669,4.052 10.183,21.557 ' +
    '14.985,36.326 C 2.971,29.107 -13.169,21.388 -28.673,17.938 M 60.554,38.25 C 50.157,28.75 ' +
    '27.565,0.322 18.572,-22.634 C 18.975,-23.315 19.43,-23.999 19.8,-24.694 C 19.8,-24.694 ' +
    '25.07,-30.795 15.076,-43.277 C 5.096,-55.76 -3.221,-56.871 -5.444,-56.591 C -7.666,-56.312 ' +
    '-9.882,-55.896 -10.707,-52.153 C -13.826,-38.034 -27.783,-2.829 -43.683,16.125 C ' +
    '-44.274,16.125 -44.878,16.082 -45.457,16.104 C -45.457,16.104 -53.377,14.583 -59.186,29.476 ' +
    'C -65.008,44.362 -61.805,52.127 -60.46,53.908 C -59.115,55.693 -57.64,57.41 -53.988,56.253 C ' +
    '-40.258,51.906 -3.026,46.422 21.347,50.62 C 21.412,50.716 21.462,50.84 21.529,50.937 C ' +
    '21.529,50.937 24.167,58.559 39.976,56.155 C 55.779,53.745 60.892,47.091 61.77,45.038 C ' +
    '62.634,42.978 63.394,40.833 60.555,38.254 Z',
  green:
    'M 57.054,16.77 C 52.774,13.309 45.259,5.435 34.469,0 C 45.259,-5.442 52.774,-13.309 ' +
    '57.054,-16.77 C 65.849,-23.886 61.448,-27.441 61.448,-27.441 C 53.538,-42.988 44.573,-52.049 ' +
    '35.509,-60.331 C 29.24,-66.052 27.966,-59.501 26.834,-54.402 C 25.157,-46.857 22.412,-39.57 ' +
    '18.775,-32.768 C 13.674,-23.214 7.207,-16.098 0.004,-9.097 C -7.207,-16.098 -13.674,-23.214 ' +
    '-18.775,-32.768 C -22.405,-39.57 -25.157,-46.857 -26.827,-54.402 C -27.967,-59.501 ' +
    '-29.24,-66.052 -35.509,-60.331 C -44.573,-52.049 -53.538,-42.988 -61.448,-27.441 C ' +
    '-61.448,-27.441 -65.849,-23.886 -57.054,-16.77 C -52.767,-13.309 -45.252,-5.442 -34.469,0 C ' +
    '-45.252,5.435 -52.767,13.309 -57.054,16.77 C -65.849,23.879 -61.448,27.433 -61.448,27.433 C ' +
    '-53.538,42.988 -44.573,52.049 -35.509,60.331 C -29.24,66.052 -27.966,59.501 -26.827,54.402 C ' +
    '-25.157,46.857 -22.405,39.57 -18.775,32.761 C -13.674,23.214 -7.207,16.091 0.004,9.097 C ' +
    '7.207,16.091 13.674,23.214 18.775,32.761 C 22.412,39.57 25.157,46.857 26.834,54.402 C ' +
    '27.967,59.501 29.24,66.052 35.509,60.331 C 44.573,52.049 53.538,42.988 61.448,27.433 C ' +
    '61.448,27.433 65.849,23.879 57.054,16.77 Z',
  blue:
    'M 46.81,-40.952 C 47.444,-41.507 48.132,-41.987 48.74,-42.56 C 49.327,-43.121 54.099,-47.045 ' +
    '56.415,-49.902 C 57.89,-51.71 56.427,-52.979 55.128,-52.858 C -41.361,-44.075 ' +
    '-60.249,-56.629 -60.249,-56.629 C -69.306,-29.212 -48.856,-13.681 -48.856,-13.681 C ' +
    '-48.813,-13.66 -48.564,-13.617 -48.437,-13.596 C -54.543,16.385 -50.772,45.765 ' +
    '-49.924,46.652 C -49.924,46.652 -32.264,65.28 -5.981,53.286 C -5.981,53.286 -15.632,41.74 ' +
    '-20.177,-14.937 C -7.029,-16.646 8.796,-20.096 23.425,-26.497 C 12.88,7.335 17.652,45.638 ' +
    '18.627,46.652 C 18.627,46.652 36.293,65.28 62.556,53.286 C 62.556,53.286 50.082,38.309 ' +
    '46.812,-40.946 Z',
  purple:
    'M -23.281,14.563 C -17.64,3.904 -15.397,-9.591 -15.033,-25.325 C -4.63,-18.997 8.713,-16.345 ' +
    '24.43,-15.792 C 18.217,-5.273 15.623,8.216 15.083,24.097 C 4.925,17.896 -8.029,15.206 ' +
    '-23.281,14.563 M 48.383,17.425 C 47.039,4.788 46.493,-7.81 47.561,-20.479 C 49.118,-22.406 ' +
    '50.708,-25.083 52.159,-28.855 C 57.788,-43.425 54.691,-51.018 53.39,-52.761 C 52.09,-54.51 ' +
    '50.664,-56.189 47.127,-55.057 C 37.729,-52.042 27.659,-50.567 17.878,-49.505 C 5.339,-48.144 ' +
    '-7.174,-47.584 -19.763,-48.691 C -20.856,-48.786 -22.012,-48.932 -23.168,-49.092 C ' +
    '-24.538,-49.874 -26.121,-50.644 -27.986,-51.381 C -42.378,-57.073 -49.879,-53.938 ' +
    '-51.6,-52.621 C -53.328,-51.305 -54.986,-49.861 -53.868,-46.287 C -50.891,-36.773 ' +
    '-49.433,-26.572 -48.384,-16.682 C -47.121,-4.758 -46.612,7.141 -47.448,19.085 C ' +
    '-49.044,21.018 -50.671,23.728 -52.159,27.588 C -57.788,42.158 -54.691,49.758 -53.384,51.501 ' +
    'C -52.084,53.249 -50.664,54.928 -47.128,53.79 C -37.73,50.782 -27.66,49.3 -17.885,48.238 C ' +
    '-5.371,46.883 7.111,46.33 19.656,47.424 C 21.566,49.014 24.223,50.636 27.98,52.124 C ' +
    '42.372,57.816 49.879,54.68 51.594,53.364 C 53.327,52.048 54.98,50.604 53.868,47.03 C ' +
    '50.884,37.515 49.426,27.314 48.383,17.425 Z',
  fan:
    'M 0,60 L -64,-10 Q -64,-38 -46,-38 Q -36,-61 -17,-52 Q 0,-69 17,-52 Q 36,-61 46,-38 Q 64,-38 64,-10 ' +
    'Z M -4,36 L -40,-20 L -32,-26 Z M -2,32 L -14,-38 L -5,-40 Z M 2,32 L 5,-40 L 14,-38 Z M 4,36 L ' +
    '32,-26 L 40,-20 Z',
  mountain:
    'M -66,54 L -10,-60 L 0,-52 L 10,-60 L 66,54 Z M -14,-32 L -32,4 L -16,-6 L -6,10 L 6,-4 L 18,10 L ' +
    '32,4 L 14,-32 L 0,-26 Z',
  fish:
    'M -62,-34 C -44,-26 -34,-16 -26,-8 C -6,-42 40,-42 62,0 C 40,42 -6,42 -26,8 C -34,16 -44,26 -62,34 C ' +
    '-52,12 -52,-12 -62,-34 Z M 34,-14 A 8,8 0 1 0 34.1,-14 Z',
  leaf:
    'M -52,56 L -38,34 C -66,-10 -26,-58 56,-56 C 62,18 14,62 -26,44 L -40,62 Z M -22,30 L 34,-34 L ' +
    '26,-38 L -28,22 Z',
  flame:
    'M 4,-66 C 14,-34 52,-22 52,18 C 52,48 28,62 0,62 C -30,62 -52,46 -52,16 C -52,-6 -38,-18 -32,-36 C ' +
    '-22,-30 -16,-22 -14,-10 C 2,-24 8,-44 4,-66 Z M 0,8 C -10,20 -18,26 -18,38 C -18,50 -8,54 0,54 C ' +
    '12,54 20,48 20,36 C 20,24 8,20 0,8 Z',
  crescent: 'M 22,-60 C -78,-58 -78,58 22,60 C 40,58 52,48 58,38 C -6,46 -20,-40 46,-50 C 38,-56 30,-60 22,-60 Z',
  star: 'M 0,-64 L 19,-23 L 65,-17 L 31,14 L 40,59 L 0,37 L -40,59 L -31,14 L -65,-17 L -19,-23 Z',
  ghost:
    'M 0,-64 C 34,-64 50,-40 50,-6 V 58 C 40,66 32,42 18,54 C 10,64 -10,64 -18,54 C -32,42 -40,66 -50,58 ' +
    'V -6 C -50,-40 -34,-64 0,-64 Z M -18,-28 A 10,14 0 1 0 -17.9,-28 Z M 18,-28 A 10,14 0 1 0 18.1,-28 Z',
  arch:
    'M -66,44 C -66,-68 66,-68 66,44 H 46 C 46,-42 -46,-42 -46,44 Z M -36,44 C -36,-28 36,-28 36,44 H 16 ' +
    'C 16,-2 -16,-2 -16,44 Z',
  prism: 'M 0,-62 L 68,56 H -68 Z M 0,-2 L -20,32 H 20 Z',
  tomato:
    'M 0,-34 C 16,-48 62,-44 62,6 C 62,46 30,60 0,60 C -30,60 -62,46 -62,6 C -62,-44 -16,-48 0,-34 Z M ' +
    '-4,-64 L 4,-64 L 6,-44 L 30,-46 L 14,-32 L 22,-14 L 0,-28 L -22,-14 L -14,-32 L -30,-46 L -6,-44 Z',
  tree: 'M 0,-66 L 32,-30 H 18 L 46,4 H 26 L 60,42 H 10 V 64 H -10 V 42 H -60 L -26,4 H -46 L -18,-30 H -32 Z',
  carrot:
    'M -30,-20 C -20,-36 20,-36 30,-20 C 26,14 12,48 0,66 C -12,48 -26,14 -30,-20 Z M -4,-34 C -34,-44 ' +
    '-30,-62 -26,-64 C -14,-60 -8,-52 0,-66 C 8,-52 14,-60 26,-64 C 30,-62 34,-44 4,-34 Z',
  gem:
    'M -36,-46 H 36 L 64,-12 L 0,58 L -64,-12 Z M -46,-15 H -26 L -14,-38 L -18,-40 H -32 Z M -18,-15 H ' +
    '18 L 5,-39 H -5 Z M 46,-15 H 26 L 14,-38 L 18,-40 H 32 Z M -44,-6 L -9,32 L -24,-6 Z M -16,-6 L 0,38 ' +
    'L 16,-6 Z M 44,-6 L 9,32 L 24,-6 Z',
  olive:
    'M 0,-16 C 34,-16 48,8 46,28 C 44,54 22,66 0,66 C -22,66 -44,54 -46,28 C -48,8 -34,-16 0,-16 Z M 0,-4 ' +
    'A 13,10 0 1 0 0.1,-4 Z M -5,-20 C -6,-34 -2,-44 6,-54 L 14,-48 C 8,-40 5,-32 5,-20 Z M 12,-42 C ' +
    '22,-66 48,-70 66,-60 C 58,-38 34,-28 12,-42 Z M -4,-42 C -14,-62 -36,-68 -56,-60 C -48,-38 -26,-30 ' +
    '-4,-42 Z',
  berries:
    'M -37,-29.5 A 17.5,17.5 0 1 0 -36.9,-29.5 Z M 0,-29.5 A 17.5,17.5 0 1 0 0.1,-29.5 Z M 37,-29.5 A ' +
    '17.5,17.5 0 1 0 37.1,-29.5 Z M -18.5,2.5 A 17.5,17.5 0 1 0 -18.4,2.5 Z M 18.5,2.5 A 17.5,17.5 0 1 0 ' +
    '18.6,2.5 Z M 0,33.5 A 17.5,17.5 0 1 0 0.1,33.5 Z M 0,-34 C -10,-62 -40,-66 -52,-54 C -44,-36 -22,-28 ' +
    '0,-34 Z M 4,-34 C 8,-56 30,-68 50,-58 C 46,-38 26,-28 4,-34 Z',
  anchor:
    'M 0,-64 A 18,18 0 0 1 9,-31 V -22 H 32 V -6 H 9 V 40 C 28,36 38,26 40,14 L 26,18 L 48,-10 L 64,22 L ' +
    '54,18 C 48,46 24,60 0,64 C -24,60 -48,46 -54,18 L -64,22 L -48,-10 L -26,18 L -40,14 C -38,26 -28,36 ' +
    '-9,40 V -6 H -32 V -22 H -9 V -31 A 18,18 0 0 1 0,-64 Z M 0,-54 A 8,8 0 1 0 0.1,-54 Z',
  cloud: 'M -40,38 C -74,36 -72,-6 -42,-6 C -40,-46 14,-50 22,-16 C 60,-26 76,34 40,38 Z',
  snowflake:
    'M -7,-20 L -7,-34 L -20,-44 L -13,-53 L -5,-46 L -6,-66 L 6,-66 L 5,-46 L 13,-53 L 20,-44 L 7,-34 L ' +
    '7,-20 L 13.8,-16.1 L 25.9,-23.1 L 28.1,-39.3 L 39.4,-37.8 L 37.3,-27.3 L 54.2,-38.2 L 60.2,-27.8 L ' +
    '42.3,-18.7 L 52.4,-15.2 L 48.1,-4.7 L 32.9,-10.9 L 20.8,-3.9 L 20.8,3.9 L 32.9,10.9 L 48.1,4.7 L ' +
    '52.4,15.2 L 42.3,18.7 L 60.2,27.8 L 54.2,38.2 L 37.3,27.3 L 39.4,37.8 L 28.1,39.3 L 25.9,23.1 L ' +
    '13.8,16.1 L 7,20 L 7,34 L 20,44 L 13,53 L 5,46 L 6,66 L -6,66 L -5,46 L -13,53 L -20,44 L -7,34 L ' +
    '-7,20 L -13.8,16.1 L -25.9,23.1 L -28.1,39.3 L -39.4,37.8 L -37.3,27.3 L -54.2,38.2 L -60.2,27.8 L ' +
    '-42.3,18.7 L -52.4,15.2 L -48.1,4.7 L -32.9,10.9 L -20.8,3.9 L -20.8,-3.9 L -32.9,-10.9 L -48.1,-4.7 ' +
    'L -52.4,-15.2 L -42.3,-18.7 L -60.2,-27.8 L -54.2,-38.2 L -37.3,-27.3 L -39.4,-37.8 L -28.1,-39.3 L ' +
    '-25.9,-23.1 L -13.8,-16.1 Z',
  drop: 'M 0,-66 C 22,-26 46,-4 46,24 C 46,78 -46,78 -46,24 C -46,-4 -22,-26 0,-66 Z',
  wave:
    'M -66,40 C -58,-24 -26,-62 20,-56 C 50,-52 64,-28 56,-6 C 48,-24 24,-28 16,-10 C 8,10 30,30 66,28 V ' +
    '42 C 52,58 38,58 22,44 C 8,60 -8,60 -22,44 C -36,60 -52,56 -66,40 Z',
  sun:
    'M 37.8,0 L 56.5,18.4 L 30.6,22.2 L 34.9,48.1 L 11.7,35.9 L 0,59.4 L -11.7,35.9 L -34.9,48.1 L ' +
    '-30.6,22.2 L -56.5,18.4 L -37.8,0 L -56.5,-18.4 L -30.6,-22.2 L -34.9,-48.1 L -11.7,-35.9 L 0,-59.4 ' +
    'L 11.7,-35.9 L 34.9,-48.1 L 30.6,-22.2 L 56.5,-18.4 Z',
  moon: 'M 37.8,25.4 A 48.6,48.6 0 1 1 23.3,-40.4 Q -25.2,-7.2 37.8,25.4 Z',
};

/**
 * How a suit's fireworks burst on its cards. Lengths are fractions of the firework's reach: `inner` is where
 * the rays start, `spread` how unequal they are, `droop` how far they sag, and `tip` the size of the spark on the end.
 */
export interface Firework {
  rays: number;
  inner: number;
  width: number;
  spread: number;
  droop: number;
  tip: number;
  /** Rings of rays, one inside the other. */
  shells: number;
}

export const DOUBLE: Firework = { rays: 20, inner: 0.45, width: 0.1, spread: 0.16, droop: 0, tip: 0, shells: 2 };
const SPRAY: Firework = { rays: 22, inner: 0.05, width: 0.075, spread: 0.55, droop: 0, tip: 0.05, shells: 1 };
export const PALM: Firework = { rays: 13, inner: 0, width: 0.1, spread: 0.2, droop: 0.5, tip: 0.07, shells: 1 };
export const RINGS: Firework = { rays: 18, inner: 0.74, width: 0.12, spread: 0.02, droop: 0, tip: 0, shells: 3 };
export const PEONY: Firework = { rays: 34, inner: 0.1, width: 0.04, spread: 0.14, droop: 0.12, tip: 0.05, shells: 1 };

export interface SuitLook {
  /**
   * Usually one. A suit that two colors of clue touch has both of theirs, and then a sun or a moon if
   * another suit has the same two.
   */
  symbols: readonly string[];
  /** Bright enough for a night sky. Fireworks take them in turn, for suits such as Rainbow. */
  colors: readonly string[];
  /** The hotter color at the heart of a firework of each color. */
  hearts: readonly string[];
  firework: Firework;
  /** From the middle of the card to its edge. */
  sky: readonly string[];
  /** Colors of the number and symbol from top to bottom, if they aren't shades of the first color. */
  ink?: readonly string[];
  /** Its fireworks are dark, on a pale sky. */
  dark?: true;
  /** Its symbol is large in the middle, as suits that share a color of clue have. The corners say which color. */
  emblem?: true;
  twin?: 'sun' | 'moon';
}

type Light = readonly [color: string, heart: string];

const RED: Light = ['#ff2a1c', '#ffc08a'];
const YELLOW: Light = ['#ffe01a', '#fffbd2'];
const GREEN: Light = ['#1ff03a', '#eaffb4'];
const BLUE: Light = ['#3585ff', '#d6f5ff'];
const PURPLE: Light = ['#ab4dff', '#f3d6ff'];
const FIVE = [RED, YELLOW, GREEN, BLUE, PURPLE];
const MUD: Light[] = [['#c4552f', '#ffc9a0'], ['#c99a34', '#ffe6a8'], ['#8a8f2a', '#e6ea9c'], ['#6f7fb8', '#d3dcff'], ['#8a5a86', '#e6c6e2']];
const WHITE: Light = ['#e6ecf8', '#ffffff'];

const NIGHT = ['#44bcf4', '#2790e2', '#1552b4', '#0a1f62', '#060d36'];
const BRIGHT = ['#e8f6ff', '#a8dcff', '#6fb8f2', '#3f83d0', '#2a5ea8'];
const DEEP = ['#1c3468', '#12244e', '#0b1838', '#070f26', '#040818'];
/** For the dark versions of suits. */
const DARKEST = ['#39507c', '#24365c', '#141f3c', '#0a1024', '#05070f'];
const DAY = ['#ffffff', '#e2f5ff', '#b4e0ff', '#86c4f4', '#5fa4e0'];
const PINK_DAY = ['#ffffff', '#ffe0f6', '#ffb4e8', '#ee86d0', '#c75fb0'];

const STRIPES = ['#ff4a36', '#ffe01a', '#1ff03a', '#3fa0ff', '#c070ff'];
const SILVER = ['#ffffff', '#cdd6e6'];
const PALE_BLUE = ['#e4edff', '#8fb0ff'];

type More = Partial<Pick<SuitLook, 'sky' | 'ink' | 'dark' | 'emblem'>>;

function look(symbol: keyof typeof SYMBOLS, firework: Firework, lights: readonly Light[], more?: More): SuitLook {
  return { symbols: [SYMBOLS[symbol]], firework, colors: lights.map(([color]) => color), hearts: lights.map(([, heart]) => heart), sky: NIGHT, ...more };
}
const shared = (symbol: keyof typeof SYMBOLS, light: Light, more?: More) => look(symbol, PEONY, [light], { emblem: true, ...more });

const red = look('red', DOUBLE, [RED]);
const yellow = look('yellow', SPRAY, [YELLOW]);
const green = look('green', PALM, [GREEN]);
const blue = look('blue', RINGS, [BLUE]);
const purple = look('purple', PEONY, [PURPLE]);

/** By the name of a color that players can clue. */
export const CLUE_COLORS: Record<string, SuitLook> = { Red: red, Yellow: yellow, Green: green, Blue: blue, Purple: purple };

/** Every suit of the curated variants, by hanabi-live's ID for it, except those of two colors. */
const LOOKS: Record<string, SuitLook> = {
  r: red,
  y: yellow,
  g: green,
  b: blue,
  p: purple,
  t: look('fan', { rays: 9, inner: 0.1, width: 0.17, spread: 0.1, droop: 0.12, tip: 0, shells: 1 }, [['#19d6c4', '#d8fffa']]),
  bk: look('mountain', SPRAY, [['#14161f', '#5b6170']], { sky: ['#fff3d6', '#f4dcae', '#d9bd92', '#b39a80', '#8f7d70'], ink: ['#0b0d14'], dark: true }),
  // The stripes are once for the number and once for the symbol.
  ra: look('arch', PEONY, FIVE, { ink: [...STRIPES, ...STRIPES] }),
  pi: look('fish', PALM, [['#ff5fb8', '#ffe0f2']]),
  wh: look('crescent', DOUBLE, [WHITE], { ink: SILVER }),
  br: look('leaf', PALM, [['#c58a4e', '#ffe2bd']]),
  om: look('star', RINGS, FIVE, { ink: ['#ffffff', ...STRIPES, '#ffffff'] }),
  nu: look('ghost', { rays: 14, inner: 0.62, width: 0.14, spread: 0, droop: 0, tip: 0, shells: 1 }, [['#aeb8ca', '#ffffff']], {
    sky: ['#5a6478', '#444d62', '#2e3549', '#1b2030', '#10131e'],
    ink: SILVER,
  }),
  brra: look('arch', PALM, MUD, { sky: ['#8a7a5c', '#6a5a44', '#46382c', '#2c221c', '#1a1412'], ink: [...MUD, ...MUD].map(([color]) => color) }),
  whpi: look('fish', PALM, [['#ffbbdd', '#ffffff']], { ink: ['#fff2f9', '#ffb3da'] }),
  pr: look('prism', SPRAY, [WHITE], { ink: SILVER }),
  or: look('flame', PEONY, [['#ff8a1f', '#ffe3b0']]),

  tomato: shared('tomato', ['#ff3a26', '#ffc08a'], { sky: BRIGHT }),
  mahogany: shared('tree', ['#a8301c', '#ff9a6a'], { sky: DEEP, ink: ['#ffd9c4', '#e8704a'] }),
  carrot: shared('carrot', ['#ff7a1a', '#ffd89a']),
  emerald: shared('gem', GREEN, { sky: BRIGHT }),
  olive: shared('olive', ['#8f9a1e', '#eef0a0'], { sky: DEEP, ink: ['#f4f6c0', '#c2cc4a'] }),
  berry: shared('berries', BLUE),
  navy: shared('anchor', ['#2348b8', '#9ab8ff'], { sky: DEEP, ink: PALE_BLUE }),
  sky: shared('cloud', ['#7cc0ff', '#ffffff'], { sky: BRIGHT }),
  iceea: shared('snowflake', ['#dcefff', '#ffffff'], { sky: BRIGHT }),
  aquaea: shared('drop', ['#5aa8ff', '#e6f8ff']),
  oceanea: shared('wave', ['#1d3f9a', '#7fa4ff'], { sky: DEEP, ink: PALE_BLUE }),
};

/** Pink, as its name says. The rest of its look shows the two colors that touch it. */
const MAGENTA = { sky: ['#ff7fdc', '#c03aa4', '#74207c', '#2c0f4c', '#12062e'], ink: ['#ff9be8', '#ff35d0'] };

function dualLook(suits: Variant['suits'], { id, clueColors }: Suit): SuitLook {
  const both = (of: 'symbols' | 'colors' | 'hearts') => clueColors.flatMap(({ name }) => CLUE_COLORS[name]![of]);
  const found = { symbols: both('symbols'), colors: both('colors'), hearts: both('hearts'), firework: DOUBLE, sky: NIGHT, ...(id === 'magenta' && MAGENTA) };
  const names = (colors: Suit['clueColors']) => colors.map(({ name }) => name).join();
  const [first, second] = suits.filter((suit) => names(suit.clueColors) === names(clueColors));
  if (!second) return found;
  // Of two suits with the same colors, the first is by day and the second by night.
  const twin = first!.id === id ? 'sun' : 'moon';
  return { ...found, twin, symbols: [...found.symbols, SYMBOLS[twin]], sky: twin === 'moon' ? DEEP : id === 'magenta' ? PINK_DAY : DAY };
}

export function suitLook({ suits }: Variant, suitIndex: number): SuitLook {
  const suit = suits[suitIndex]!;
  if (suit.clueColors.length === 2) return dualLook(suits, suit);
  // The dark version of a suit has ".dark" after its ID.
  const [id, dark] = suit.id.split('.') as [string, string?];
  return dark ? { ...LOOKS[id]!, sky: DARKEST } : LOOKS[id]!;
}

/** The only suit that just this color of clue touches. Some variants have none, or several. */
export function suitOfColor({ suits }: Pick<Variant, 'suits'>, { name }: Pick<Color, 'name'>): number | undefined {
  const matches = suits.flatMap(({ clueColors: [first, second] }, i) => (first?.name === name && !second ? i : []));
  return matches.length === 1 ? matches[0] : undefined;
}
