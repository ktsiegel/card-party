import { getSuitsById, parseRecipe } from '@hanabi-live/game';
import { LIGHT } from '../look/cards';
import { SUITS, type SuitName } from '../look/suits';
import { HOLED, type Look, type Marks, START, STYLES } from './art';

/** Symbols for the new suits, drawn like those of the standard five: centered on 0, about 125 units across. */
export const NEW_SYMBOLS = {
  fan: 'M 0,60 L -64,-10 Q -64,-38 -46,-38 Q -36,-61 -17,-52 Q 0,-69 17,-52 Q 36,-61 46,-38 Q 64,-38 64,-10 Z M -4,36 L -40,-20 L -32,-26 Z M -2,32 L -14,-38 L -5,-40 Z M 2,32 L 5,-40 L 14,-38 Z M 4,36 L 32,-26 L 40,-20 Z',
  mountain: 'M -66,54 L -10,-60 L 0,-52 L 10,-60 L 66,54 Z M -14,-32 L -32,4 L -16,-6 L -6,10 L 6,-4 L 18,10 L 32,4 L 14,-32 L 0,-26 Z',
  fish: 'M -62,-34 C -44,-26 -34,-16 -26,-8 C -6,-42 40,-42 62,0 C 40,42 -6,42 -26,8 C -34,16 -44,26 -62,34 C -52,12 -52,-12 -62,-34 Z M 34,-14 A 8,8 0 1 0 34.1,-14 Z',
  leaf: 'M -52,56 L -38,34 C -66,-10 -26,-58 56,-56 C 62,18 14,62 -26,44 L -40,62 Z M -22,30 L 34,-34 L 26,-38 L -28,22 Z',
  flame: 'M 4,-66 C 14,-34 52,-22 52,18 C 52,48 28,62 0,62 C -30,62 -52,46 -52,16 C -52,-6 -38,-18 -32,-36 C -22,-30 -16,-22 -14,-10 C 2,-24 8,-44 4,-66 Z M 0,8 C -10,20 -18,26 -18,38 C -18,50 -8,54 0,54 C 12,54 20,48 20,36 C 20,24 8,20 0,8 Z',
  crescent: 'M 22,-60 C -78,-58 -78,58 22,60 C 40,58 52,48 58,38 C -6,46 -20,-40 46,-50 C 38,-56 30,-60 22,-60 Z',
  star: 'M 0,-64 L 19,-23 L 65,-17 L 31,14 L 40,59 L 0,37 L -40,59 L -31,14 L -65,-17 L -19,-23 Z',
  ghost: 'M 0,-64 C 34,-64 50,-40 50,-6 V 58 C 40,66 32,42 18,54 C 10,64 -10,64 -18,54 C -32,42 -40,66 -50,58 V -6 C -50,-40 -34,-64 0,-64 Z M -18,-28 A 10,14 0 1 0 -17.9,-28 Z M 18,-28 A 10,14 0 1 0 18.1,-28 Z',
  arch: 'M -66,44 C -66,-68 66,-68 66,44 H 46 C 46,-42 -46,-42 -46,44 Z M -36,44 C -36,-28 36,-28 36,44 H 16 C 16,-2 -16,-2 -16,44 Z',
  prism: 'M 0,-62 L 68,56 H -68 Z M 0,-2 L -20,32 H 20 Z',
  tomato: 'M 0,-34 C 16,-48 62,-44 62,6 C 62,46 30,60 0,60 C -30,60 -62,46 -62,6 C -62,-44 -16,-48 0,-34 Z M -4,-64 L 4,-64 L 6,-44 L 30,-46 L 14,-32 L 22,-14 L 0,-28 L -22,-14 L -14,-32 L -30,-46 L -6,-44 Z',
  tree: 'M 0,-66 L 32,-30 H 18 L 46,4 H 26 L 60,42 H 10 V 64 H -10 V 42 H -60 L -26,4 H -46 L -18,-30 H -32 Z',
  carrot: 'M -30,-20 C -20,-36 20,-36 30,-20 C 26,14 12,48 0,66 C -12,48 -26,14 -30,-20 Z M -4,-34 C -34,-44 -30,-62 -26,-64 C -14,-60 -8,-52 0,-66 C 8,-52 14,-60 26,-64 C 30,-62 34,-44 4,-34 Z',
  gem: 'M -36,-46 H 36 L 64,-12 L 0,58 L -64,-12 Z M -46,-15 H -26 L -14,-38 L -18,-40 H -32 Z M -18,-15 H 18 L 5,-39 H -5 Z M 46,-15 H 26 L 14,-38 L 18,-40 H 32 Z M -44,-6 L -9,32 L -24,-6 Z M -16,-6 L 0,38 L 16,-6 Z M 44,-6 L 9,32 L 24,-6 Z',
  olive: 'M 0,-16 C 34,-16 48,8 46,28 C 44,54 22,66 0,66 C -22,66 -44,54 -46,28 C -48,8 -34,-16 0,-16 Z M 0,-4 A 13,10 0 1 0 0.1,-4 Z M -5,-20 C -6,-34 -2,-44 6,-54 L 14,-48 C 8,-40 5,-32 5,-20 Z M 12,-42 C 22,-66 48,-70 66,-60 C 58,-38 34,-28 12,-42 Z M -4,-42 C -14,-62 -36,-68 -56,-60 C -48,-38 -26,-30 -4,-42 Z',
  berries: 'M -37,-29.5 A 17.5,17.5 0 1 0 -36.9,-29.5 Z M 0,-29.5 A 17.5,17.5 0 1 0 0.1,-29.5 Z M 37,-29.5 A 17.5,17.5 0 1 0 37.1,-29.5 Z M -18.5,2.5 A 17.5,17.5 0 1 0 -18.4,2.5 Z M 18.5,2.5 A 17.5,17.5 0 1 0 18.6,2.5 Z M 0,33.5 A 17.5,17.5 0 1 0 0.1,33.5 Z M 0,-34 C -10,-62 -40,-66 -52,-54 C -44,-36 -22,-28 0,-34 Z M 4,-34 C 8,-56 30,-68 50,-58 C 46,-38 26,-28 4,-34 Z',
  anchor: 'M 0,-64 A 18,18 0 0 1 9,-31 V -22 H 32 V -6 H 9 V 40 C 28,36 38,26 40,14 L 26,18 L 48,-10 L 64,22 L 54,18 C 48,46 24,60 0,64 C -24,60 -48,46 -54,18 L -64,22 L -48,-10 L -26,18 L -40,14 C -38,26 -28,36 -9,40 V -6 H -32 V -22 H -9 V -31 A 18,18 0 0 1 0,-64 Z M 0,-54 A 8,8 0 1 0 0.1,-54 Z',
  cloud: 'M -40,38 C -74,36 -72,-6 -42,-6 C -40,-46 14,-50 22,-16 C 60,-26 76,34 40,38 Z',
  snowflake: 'M -7.0,-20.0 L -7.0,-34.0 L -20.0,-44.0 L -13.0,-53.0 L -5.0,-46.0 L -6.0,-66.0 L 6.0,-66.0 L 5.0,-46.0 L 13.0,-53.0 L 20.0,-44.0 L 7.0,-34.0 L 7.0,-20.0 L 13.8,-16.1 L 25.9,-23.1 L 28.1,-39.3 L 39.4,-37.8 L 37.3,-27.3 L 54.2,-38.2 L 60.2,-27.8 L 42.3,-18.7 L 52.4,-15.2 L 48.1,-4.7 L 32.9,-10.9 L 20.8,-3.9 L 20.8,3.9 L 32.9,10.9 L 48.1,4.7 L 52.4,15.2 L 42.3,18.7 L 60.2,27.8 L 54.2,38.2 L 37.3,27.3 L 39.4,37.8 L 28.1,39.3 L 25.9,23.1 L 13.8,16.1 L 7.0,20.0 L 7.0,34.0 L 20.0,44.0 L 13.0,53.0 L 5.0,46.0 L 6.0,66.0 L -6.0,66.0 L -5.0,46.0 L -13.0,53.0 L -20.0,44.0 L -7.0,34.0 L -7.0,20.0 L -13.8,16.1 L -25.9,23.1 L -28.1,39.3 L -39.4,37.8 L -37.3,27.3 L -54.2,38.2 L -60.2,27.8 L -42.3,18.7 L -52.4,15.2 L -48.1,4.7 L -32.9,10.9 L -20.8,3.9 L -20.8,-3.9 L -32.9,-10.9 L -48.1,-4.7 L -52.4,-15.2 L -42.3,-18.7 L -60.2,-27.8 L -54.2,-38.2 L -37.3,-27.3 L -39.4,-37.8 L -28.1,-39.3 L -25.9,-23.1 L -13.8,-16.1 Z',
  drop: 'M 0,-66 C 22,-26 46,-4 46,24 C 46,78 -46,78 -46,24 C -46,-4 -22,-26 0,-66 Z',
  wave: 'M -66,40 C -58,-24 -26,-62 20,-56 C 50,-52 64,-28 56,-6 C 48,-24 24,-28 16,-10 C 8,10 30,30 66,28 V 42 C 52,58 38,58 22,44 C 8,60 -8,60 -22,44 C -36,60 -52,56 -66,40 Z',
} as const;
for (const symbol of Object.values(NEW_SYMBOLS)) HOLED.add(symbol);

const S = NEW_SYMBOLS;
const basic = (name: SuitName): Look => ({ symbol: SUITS[name].symbol, lights: [LIGHT[name]], style: STYLES[name] });
const BASIC: Record<string, SuitName> = { r: 'red', y: 'yellow', g: 'green', b: 'blue', p: 'purple' };
const five = Object.values(LIGHT) as [string, string][];
const MUD: [string, string][] = [['#c4552f', '#ffc9a0'], ['#c99a34', '#ffe6a8'], ['#8a8f2a', '#e6ea9c'], ['#6f7fb8', '#d3dcff'], ['#8a5a86', '#e6c6e2']];
const soot = ['#5a6478', '#444d62', '#2e3549', '#1b2030', '#10131e'];
const day = ['#fff3d6', '#f4dcae', '#d9bd92', '#b39a80', '#8f7d70'];

/** The five colors a player can always name have their own marks, and each new color of clue gets one too. */
export const CLUE_COLORS: Record<string, { symbol: string; fill: string }> = {
  ...Object.fromEntries((Object.keys(LIGHT) as SuitName[]).map((name) => [name[0]!.toUpperCase() + name.slice(1), { symbol: SUITS[name].symbol, fill: LIGHT[name][0] }])),
  Teal: { symbol: S.fan, fill: '#19d6c4' },
  Black: { symbol: S.mountain, fill: '#e9dcc0' },
  Pink: { symbol: S.fish, fill: '#ff69b4' },
  Brown: { symbol: S.leaf, fill: '#c58a4e' },
  Orange: { symbol: S.flame, fill: '#ff8a1f' },
};

/** `ink` is for suits so dark that their number needs a lighter color. */
const shared = (symbol: string, spark: string, heart: string, sky?: string[], ink?: string[]): Look => ({ symbol, lights: [[spark, heart]], style: STYLES.purple, emblem: true, ...(sky && { sky }), ...(ink && { ink }) });
const dual = (a: SuitName, b: SuitName): Look => ({ symbol: SUITS[a].symbol, lights: [LIGHT[a], LIGHT[b]], style: STYLES.red, split: true, pair: [SUITS[a].symbol, SUITS[b].symbol] });
const NIGHTS = { bright: ['#e8f6ff', '#a8dcff', '#6fb8f2', '#3f83d0', '#2a5ea8'], deep: ['#1c3468', '#12244e', '#0b1838', '#070f26', '#040818'] };

/** Every suit of the curated variants except the standard five, by its ID in recipes. */
export const LOOKS: Record<string, Look> = {
  ...Object.fromEntries(Object.entries(BASIC).map(([id, name]) => [id, basic(name)])),
  t: { symbol: S.fan, lights: [['#19d6c4', '#d8fffa']], style: { rays: 9, inner: 0.1, width: 0.17, spread: 0.1, droop: 0.12, tip: 0, shells: 1 } },
  bk: { symbol: S.mountain, lights: [['#14161f', '#5b6170']], style: STYLES.yellow, sky: day, ink: ['#0b0d14', '#0b0d14'], rim: '#ffffff' },
  ra: { symbol: S.arch, lights: five, style: STYLES.purple, ink: ['#ff4a36', '#ffe01a', '#1ff03a', '#3fa0ff', '#c070ff', '#ff4a36', '#ffe01a', '#1ff03a', '#3fa0ff', '#c070ff'] },
  pi: { symbol: S.fish, lights: [['#ff5fb8', '#ffe0f2']], style: STYLES.green },
  wh: { symbol: S.crescent, lights: [['#e6ecf8', '#ffffff']], style: STYLES.red, ink: ['#ffffff', '#cdd6e6'] },
  br: { symbol: S.leaf, lights: [['#c58a4e', '#ffe2bd']], style: STYLES.green },
  om: { symbol: S.star, lights: five, style: STYLES.blue, ink: ['#ffffff', '#ff4a36', '#ffe01a', '#1ff03a', '#3fa0ff', '#c070ff', '#ffffff'] },
  nu: { symbol: S.ghost, lights: [['#aeb8ca', '#ffffff']], style: { rays: 14, inner: 0.62, width: 0.14, spread: 0, droop: 0, tip: 0, shells: 1 }, sky: soot, ink: ['#ffffff', '#cdd6e6'] },
  brra: { symbol: S.arch, lights: MUD, style: STYLES.green, sky: ['#8a7a5c', '#6a5a44', '#46382c', '#2c221c', '#1a1412'], ink: [...MUD, ...MUD].map(([spark]) => spark) },
  whpi: { symbol: S.fish, lights: [['#ffbbdd', '#ffffff']], style: STYLES.green, ink: ['#fff2f9', '#ffb3da'] },
  pr: { symbol: S.prism, lights: [['#e6ecf8', '#ffffff']], style: STYLES.yellow, ink: ['#ffffff', '#cdd6e6'] },
  or: { symbol: S.flame, lights: [['#ff8a1f', '#ffe3b0']], style: STYLES.purple },

  tomato: shared(S.tomato, '#ff3a26', '#ffc08a', NIGHTS.bright),
  mahogany: shared(S.tree, '#a8301c', '#ff9a6a', NIGHTS.deep, ['#ffd9c4', '#e8704a']),
  carrot: shared(S.carrot, '#ff7a1a', '#ffd89a'),
  emerald: shared(S.gem, '#1ff03a', '#eaffb4', NIGHTS.bright),
  olive: shared(S.olive, '#8f9a1e', '#eef0a0', NIGHTS.deep, ['#f4f6c0', '#c2cc4a']),
  berry: shared(S.berries, '#3585ff', '#d6f5ff'),
  navy: shared(S.anchor, '#2348b8', '#9ab8ff', NIGHTS.deep, ['#e4edff', '#8fb0ff']),
  sky: shared(S.cloud, '#7cc0ff', '#ffffff', NIGHTS.bright),
  iceea: shared(S.snowflake, '#dcefff', '#ffffff', NIGHTS.bright),
  aquaea: shared(S.drop, '#5aa8ff', '#e6f8ff'),
  oceanea: shared(S.wave, '#1d3f9a', '#7fa4ff', NIGHTS.deep, ['#e4edff', '#8fb0ff']),

  peach: dual('red', 'yellow'), tangerine: dual('red', 'yellow'),
  gold: dual('red', 'green'),
  // Its number is pink, as its name says. The rest shows the two colors that touch it.
  magenta: { ...dual('red', 'blue'), ink: ['#ff9be8', '#ff35d0'], sky: ['#ff7fdc', '#c03aa4', '#74207c', '#2c0f4c', '#12062e'] }, violet: dual('red', 'blue'),
  cardinal: dual('red', 'purple'),
  lime: dual('yellow', 'green'), jungle: dual('yellow', 'green'),
  jade: dual('yellow', 'blue'),
  cyan: dual('green', 'blue'),
  indigo: dual('blue', 'purple'),
};
const DAY = ['#ffffff', '#e2f5ff', '#b4e0ff', '#86c4f4', '#5fa4e0'];
const PINK_DAY = ['#ffffff', '#ffe0f6', '#ffb4e8', '#ee86d0', '#c75fb0'];
/** Dark suits have the same colors and symbols, on a sky almost without light. */
const DARK_SKY = ['#39507c', '#24365c', '#141f3c', '#0a1024', '#05070f'];
const SEED: Record<string, number> = { r: 3, y: 6, g: 5, b: 4, p: 6 };

const parsed = new Map<string, ReturnType<typeof parseRecipe>>();
export function recipeOf(recipe: string): ReturnType<typeof parseRecipe> {
  const known = parsed.get(recipe) ?? parseRecipe(recipe);
  parsed.set(recipe, known);
  return known;
}

/** The colors that players can clue, in the order of colors.json. As `variant` in the engine's catalog.rs. */
export function clueColorsOf(recipe: string): string[] {
  const order = Object.keys(CLUE_COLORS);
  const used = new Set(recipeOf(recipe).suits.flatMap(({ id }) => { const suit = getSuitsById().get(id)!; return suit.allClueColors ? [] : suit.clueColors.map(({ name }) => name); }));
  // As in colors.json, teal comes before Black there, and Pink, Brown and Orange after.
  return order.filter((name) => used.has(name));
}

/** The numbers that players can clue. As `catalog_entry` in the engine's recipe.rs. */
export function clueRanksOf(recipe: string): number[] {
  const { ranks, flags } = recipeOf(recipe);
  if (flags.includes('oe')) return [1, 2];
  const removed = ranks.filter(({ code }) => code === 'de' || getSuitsById().get(code)?.allClueRanks || getSuitsById().get(code)?.noClueRanks).map(({ rank }) => rank);
  return [1, 2, 3, 4, 5].filter((rank) => !removed.includes(rank));
}

/** How many copies of a card the deck has. As `num_copies_of_card` in the engine's catalog.rs. */
export function copiesOf(recipe: string, suitIndex: number, rank: number): number {
  const { suits, ranks, flags } = recipeOf(recipe);
  const { id, flags: suitFlags } = suits[suitIndex]!;
  const suit = getSuitsById().get(id)!;
  const reversed = suitFlags.includes('rev');
  if (suitFlags.includes('dark') || suit.oneOfEach || ranks.some((rule) => rule.code === 'crit' && rule.rank === rank)) return 1;
  if (flags.includes('sudoku')) return 2;
  if (rank === START) return 1;
  if (rank === 1) return flags.includes('updown') || reversed ? 1 : ranks.some(({ code }) => code === 'scarce') ? 2 : 3;
  return rank === 5 ? (reversed ? 3 : 1) : 2;
}
const USUAL: Record<number, number> = { 1: 3, 2: 2, 3: 2, 4: 2, 5: 1 };

/** What a card of a variant shows besides its suit and number. */
export function marksOf(recipe: string, suitIndex: number, rank: number): Marks {
  const { suits, ranks } = recipeOf(recipe);
  const { id } = suits[suitIndex]!;
  const suit = getSuitsById().get(id)!;
  const rule = ranks.find((one) => one.rank === rank && (one.code === 'de' || getSuitsById().has(one.code)));
  const special = rule && getSuitsById().get(rule.code);
  const colors = clueColorsOf(recipe);
  const marks: Marks = {};
  if (suit.allClueColors || special?.allClueColors) marks.frame = { every: colors.map((name) => CLUE_COLORS[name]!.fill) };
  else if (suit.noClueColors || special?.noClueColors) marks.frame = 'none';
  else if (suit.prism) {
    const color = CLUE_COLORS[colors[(rank - 1) % colors.length]!]!;
    marks.frame = { colors: [color.fill] };
    marks.color = color;
  } else if (LOOKS[id]!.emblem || LOOKS[id]!.split) {
    const touching = suit.clueColors.map(({ name }) => CLUE_COLORS[name]!);
    marks.frame = { colors: touching.map(({ fill }) => fill) };
    if (touching.length === 1) marks.color = touching[0]!;
  }
  if (suit.allClueRanks || special?.allClueRanks) marks.number = 'every';
  else if (suit.noClueRanks || special?.noClueRanks || rank === START) marks.number = 'none';
  else if (rule?.code === 'de') {
    const said = clueRanksOf(recipe);
    marks.number = said[suitIndex % said.length]!;
  }
  const said = clueRanksOf(recipe);
  if (typeof marks.number === 'string') marks.range = `${said[0]}-${said.at(-1)}`;
  if (suit.inverted || special?.inverted) marks.swap = true;
  if (suits[suitIndex]!.flags.includes('rev')) marks.down = true;
  const copies = copiesOf(recipe, suitIndex, rank);
  if (rank !== START && copies !== USUAL[rank]) marks.copies = copies;
  // Of two suits with the same pair of colors, the second in the recipe is the darker.
  if (LOOKS[id]!.split) {
    const key = (other: string): string => getSuitsById().get(other)!.clueColors.map(({ name }) => name).join();
    const alike = suits.filter((other) => key(other.id) === key(id));
    if (alike.length > 1) marks.twin = alike[0]!.id === id ? 'sun' : 'moon';
  }
  return marks;
}

export function lookOf(recipe: string, suitIndex: number): Look {
  const { id, flags } = recipeOf(recipe).suits[suitIndex]!;
  const look = LOOKS[id]!;
  const twin = marksOf(recipe, suitIndex, 1).twin;
  if (twin) return { ...look, sky: twin === 'moon' ? NIGHTS.deep : id === 'magenta' ? PINK_DAY : DAY };
  return flags.includes('dark') ? { ...look, sky: DARK_SKY } : look;
}
export const seedOf = (id: string): number => SEED[id] ?? 7;
