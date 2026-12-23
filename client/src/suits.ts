// How each suit looks. Its symbol tells it apart from the others of its variant without its color.

import type { Variant } from '@hanabi-live/game';

/**
 * By hanabi-live's name for the symbol: SVG paths centered on 0, about 125 units across. No variant
 * uses one twice. The first five are from hanabi-live (GPL-3.0): drawPipFunctions.ts.
 */
const SYMBOLS: Record<Variant['pips'][number], string> = {
  hanabiRed1:
    'M 19.88,24.419 C -33.438,29.451 -29.131,-3.796 -19.88,-24.426 C 33.438,-29.458 29.138,3.789 ' +
    '19.88,24.419 M -8.108,-62.542 C -13.246,-62.542 -17.228,-52.056 -19.873,-42.033 C ' +
    '-87.905,-22.971 -71.695,62.556 8.116,62.542 C 13.253,62.542 17.228,52.055 19.88,42.026 C ' +
    '87.905,22.979 71.688,-62.556 -8.108,-62.542 Z',
  hanabiYellow2:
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
  hanabiGreen3:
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
  hanabiBlue4:
    'M 46.81,-40.952 C 47.444,-41.507 48.132,-41.987 48.74,-42.56 C 49.327,-43.121 54.099,-47.045 ' +
    '56.415,-49.902 C 57.89,-51.71 56.427,-52.979 55.128,-52.858 C -41.361,-44.075 ' +
    '-60.249,-56.629 -60.249,-56.629 C -69.306,-29.212 -48.856,-13.681 -48.856,-13.681 C ' +
    '-48.813,-13.66 -48.564,-13.617 -48.437,-13.596 C -54.543,16.385 -50.772,45.765 ' +
    '-49.924,46.652 C -49.924,46.652 -32.264,65.28 -5.981,53.286 C -5.981,53.286 -15.632,41.74 ' +
    '-20.177,-14.937 C -7.029,-16.646 8.796,-20.096 23.425,-26.497 C 12.88,7.335 17.652,45.638 ' +
    '18.627,46.652 C 18.627,46.652 36.293,65.28 62.556,53.286 C 62.556,53.286 50.082,38.309 ' +
    '46.812,-40.946 Z',
  hanabiWhite5:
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
  // C33 replaces these with the final art.
  hanabiAltWhite6: 'M -18,-60 H 18 V -18 H 60 V 18 H 18 V 60 H -18 V 18 H -60 V -18 H -18 Z',
  hanabiAltBlue7: 'M -45,-60 H 45 V -30 H 18 V 60 H -18 V -30 H -45 Z',
  katakanaHe: 'M -64,22 L -20,-42 L 64,32 L 46,52 L -18,-6 L -44,40 Z',
  katakanaNu: 'M 0,-64 L 50,0 L 0,64 L -50,0 Z',
  rainbow: 'M -66,44 C -66,-68 66,-68 66,44 H 46 C 46,-42 -46,-42 -46,44 Z M -36,44 C -36,-28 36,-28 36,44 H 16 C 16,-2 -16,-2 -16,44 Z',
  hashtag:
    'M -36,-60 H -12 V -34 H 12 V -60 H 36 V -34 H 60 V -10 H 36 V 10 H 60 V 34 H 36 V 60 H 12 V 34 H -12 ' +
    'V 60 H -36 V 34 H -60 V 10 H -36 V -10 H -60 V -34 H -36 Z',
  moon: 'M 24,-60 A 62,62 0 1 0 24,60 A 74,74 0 0 1 24,-60 Z',
  infinity: 'M -62,-44 L 0,-12 L 62,-44 V 44 L 0,12 L -62,44 Z',
  emptySet: 'M -62,-18 H 62 V 18 H -62 Z',
  triangle: 'M 0,-66 L 16,-16 L 66,0 L 16,16 L 0,66 L -16,16 L -66,0 L -16,-16 Z',
  unoReverse: 'M -62,-18 H 6 V -54 L 64,0 L 6,54 V 18 H -62 Z',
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
  symbol: string;
  /** Bright enough for a night sky. Fireworks take them in turn, for suits such as Rainbow. */
  colors: readonly string[];
  /** The hotter color at the heart of a firework of each color. */
  hearts: readonly string[];
  firework: Firework;
  /** Colors of the number and symbol from top to bottom, if they aren't shades of the first color. */
  ink?: readonly string[];
  /** The color can be as dark as the background, so it needs a light edge. */
  special: boolean;
}

type Style = Omit<SuitLook, 'symbol' | 'special'>;

const RED: Style = { colors: ['#ff2a1c'], hearts: ['#ffc08a'], firework: DOUBLE };
const YELLOW: Style = { colors: ['#ffe01a'], hearts: ['#fffbd2'], firework: SPRAY };
const GREEN: Style = { colors: ['#1ff03a'], hearts: ['#eaffb4'], firework: PALM };
const BLUE: Style = { colors: ['#3585ff'], hearts: ['#d6f5ff'], firework: RINGS };
const PURPLE: Style = { colors: ['#ab4dff'], hearts: ['#f3d6ff'], firework: PEONY };
const FIVE = [RED, YELLOW, GREEN, BLUE, PURPLE];
const STRIPES = ['#ff4a36', '#ffe01a', '#1ff03a', '#3fa0ff', '#c070ff'];

/** By hanabi-live's name for the suit. C33 adds the rest, which have its colors until then. */
const STYLES: Record<string, Style> = {
  Red: RED,
  Yellow: YELLOW,
  Green: GREEN,
  Blue: BLUE,
  Purple: PURPLE,
  Rainbow: {
    colors: FIVE.flatMap(({ colors }) => colors),
    hearts: FIVE.flatMap(({ hearts }) => hearts),
    firework: PEONY,
    ink: [...STRIPES, ...STRIPES], // Once for the number and once for the symbol.
  },
  'Dark Pink': { colors: ['#e0218a'], hearts: ['#ffffff'], firework: PALM },
};

export function suitLook({ suits, pips }: Variant, suitIndex: number): SuitLook {
  const { name, fill, fillColors } = suits[suitIndex]!;
  const symbol = SYMBOLS[pips[suitIndex]!];
  const style = STYLES[name];
  if (style) return { symbol, special: false, ...style };
  const colors = fillColors ?? [fill];
  return { symbol, special: true, colors, hearts: colors.map(() => '#ffffff'), firework: PEONY };
}
