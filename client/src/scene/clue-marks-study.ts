// Not part of the game: three designs for the marks on clued cards, to choose from. See study.html.
import { addVariant, getDefaultMetadata, type KnownCardIdentity, type NumPlayers, type Variant, variantRulesSchema } from '@hanabi-live/game';
import { CanvasTexture, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SRGBColorSpace } from 'three/webgpu';
import { float, texture, uniform } from 'three/tsl';
import { BURSTS, drawBurst, drawPicture, drawSkyline, HEIGHT, NUMBERS, WIDTH } from '../card-face';
import type { Game } from '../connection';
import recorded from '../connection.game.json';
import { startStage } from '../stage';
import { DOUBLE, PALM, PEONY, RINGS, suitLook } from '../suits';
import { makeBomb } from './bomb/bomb';
import { CARD, makeCards } from './cards';
import { makeHands } from './hands';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';
import { ON_TABLE, seededRandom, UNREFLECTED } from './shared';
import { makeTablePieces } from './table-pieces';
import { makeTableView } from './table-view';

type Style = 'signs' | 'fireworks' | 'lanterns';
type Context = CanvasRenderingContext2D;
/** The clues on a card: numbers, and the suits that the colors are named after. */
interface Clues { ranks: number[]; suits: number[] }
interface Glyph { path: Path2D; color: string; heart: string }

const GOLD = { color: '#ffb52e', heart: '#fff3c4' };
const PER_UNIT = CARD.width / WIDTH;

/** Each glyph is centered on 0 and about 100 high. */
function glyphs(variant: Variant, { ranks, suits }: Clues): { numbers: Glyph[]; symbols: Glyph[] } {
  const numbers = ranks.map((rank): Glyph => {
    const path = new Path2D();
    // The slanted brush of the fronts.
    for (let i = -7; i <= 7; i++) path.addPath(new Path2D(NUMBERS[rank]), new DOMMatrix([1.1, 0, -0.17, 1.08, i - 26, i * -0.55 - 49]));
    return { path, ...GOLD };
  });
  const symbols = suits.map((suit): Glyph => {
    const { symbols: [symbol], colors, hearts } = suitLook(variant, suit);
    const path = new Path2D();
    path.addPath(new Path2D(symbol), new DOMMatrix([0.86, 0, 0, 0.86, 0, 0]));
    return { path, color: colors[0]!, heart: hearts[0]! };
  });
  return { numbers, symbols };
}

function at(context: Context, x: number, y: number, size: number, draw: () => void): void {
  context.save();
  context.translate(x, y);
  context.scale(size, size);
  context.lineJoin = context.lineCap = 'round';
  draw();
  context.restore();
}

/** A sign of light: a wide glow, a dark line that keeps it apart from what is behind, and a pale heart. */
function lightSign(context: Context, { path, color, heart }: Glyph, isNumber: boolean, x: number, y: number, size: number): void {
  at(context, x, y, size, () => {
    const lines = (style: string, width: number) => {
      context.strokeStyle = style;
      context.lineWidth = width;
      context.stroke(path);
    };
    const inside = (style: string) => {
      context.fillStyle = context.strokeStyle = style;
      if (isNumber) lines(style, 8);
      else context.fill(path, 'evenodd');
    };
    context.save();
    context.shadowColor = color;
    for (const blur of [90, 45]) {
      context.shadowBlur = blur * size;
      inside(color);
    }
    context.restore();
    lines('#04081ee0', isNumber ? 25 : 16);
    lines(heart, isNumber ? 15 : 7);
    inside(color);
  });
}

/** A canvas in the card's own units, with 0 at its middle. `margin` is added all around. */
function sheet(margin = 0): Context {
  const canvas = document.createElement('canvas');
  const sharp = 1.6;
  [canvas.width, canvas.height] = [(WIDTH + margin * 2) * sharp, (HEIGHT + margin * 2) * sharp];
  const context = canvas.getContext('2d')!;
  context.scale(sharp, sharp);
  context.translate(WIDTH / 2 + margin, HEIGHT / 2 + margin);
  return context;
}

/** A: the clue itself, as large as the card allows, over a darkened back. */
function drawSigns(variant: Variant, clues: Clues): Context {
  const context = sheet(40);
  context.save();
  context.beginPath();
  context.rect(-129, -189, 258, 378);
  context.clip();
  context.fillStyle = '#060a20b8';
  context.fillRect(-143, -203, WIDTH, HEIGHT);
  context.restore();
  const { numbers, symbols } = glyphs(variant, clues);
  const both = numbers.length && symbols.length;
  const row = (each: Glyph[], isNumber: boolean, y: number, most: number) => {
    const size = Math.min(most, 2.05 / each.length);
    each.forEach((glyph, i) => lightSign(context, glyph, isNumber, (i - (each.length - 1) / 2) * 124 * (size / 1.02) * (each.length > 1 ? 1 : 0), y, size));
  };
  row(numbers, true, both ? -88 : 0, both ? 1.5 : 2.3);
  row(symbols, false, both ? 88 : 0, both ? 1.42 : 1.95);
  return context;
}

/** B: the silver fireworks of the back light up in the clue's color, as many as its number, with marks in the corners. */
function drawFireworks(variant: Variant, clues: Clues): Context {
  const { numbers, symbols } = glyphs(variant, clues);
  const lit = symbols.length ? symbols : numbers;
  const random = seededRandom(5);
  const picture = drawPicture(420, ['#4a5474', '#333c58', '#222944', '#161b32', '#0d1024'], random, (sky) => {
    const usual = [[-52, -112, 74], [40, 0, 88], [74, -130, 56], [-72, 48, 48]] as const;
    const bursts = clues.ranks.length ? BURSTS[clues.ranks[0]!]! : usual;
    bursts.forEach((burst, i) => {
      const { color, heart } = lit[i % lit.length]!;
      drawBurst(sky, burst, clues.ranks.length ? PEONY : [PEONY, DOUBLE, PALM, RINGS][i]!, color, heart, random);
    });
    drawSkyline(sky, '#9aa3b5', '#0a0d1c');
  });
  const context = sheet(40);
  context.save();
  context.beginPath();
  context.rect(-129, -189, 258, 378);
  context.clip();
  context.drawImage(picture.canvas, -WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  // Darker where the marks go.
  for (const [x, y] of [[-75, -125], [75, 125], ...(symbols.length > 1 ? [[-75, 125]] : [])] as const) {
    const shade = context.createRadialGradient(x, y, 0, x, y, 120);
    shade.addColorStop(0, '#050820d8');
    shade.addColorStop(0.5, '#050820a0');
    shade.addColorStop(1, '#05082000');
    context.fillStyle = shade;
    context.fillRect(-143, -203, WIDTH, HEIGHT);
  }
  context.restore();
  numbers.forEach((glyph, i) => lightSign(context, glyph, true, -70 + i * 100, -118, 1.12));
  symbols.forEach((glyph, i) => lightSign(context, glyph, false, i ? -68 : 68, 122, 1.02));
  return context;
}

/** One paper lantern, 200 by 260 of the card's units, hanging from the middle of its top. */
function drawLantern({ path, color, heart }: Glyph, isNumber: boolean): Context {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [300, 390];
  const context = canvas.getContext('2d')!;
  context.scale(1.5, 1.5);
  context.translate(100, 138);
  const glow = context.createRadialGradient(0, 0, 40, 0, 0, 100);
  glow.addColorStop(0, `${color}90`);
  glow.addColorStop(1, `${color}00`);
  context.fillStyle = glow;
  context.fillRect(-100, -120, 200, 240);
  context.strokeStyle = '#2a1608';
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(0, -138);
  context.lineTo(0, -70);
  context.stroke();
  const body = new Path2D('M -34,-66 C -84,-44 -84,44 -34,66 H 34 C 84,44 84,-44 34,-66 Z');
  const paper = context.createRadialGradient(0, 8, 8, 0, 0, 84);
  const pale = isNumber ? '#fff6d8' : `color-mix(in srgb, ${heart}, #fff 45%)`;
  paper.addColorStop(0, pale);
  paper.addColorStop(0.45, isNumber ? '#ffe09a' : `color-mix(in srgb, ${color}, ${heart} 55%)`);
  paper.addColorStop(1, isNumber ? '#f08a24' : color);
  context.fillStyle = paper;
  context.fill(body);
  context.save();
  context.clip(body);
  context.strokeStyle = '#3a120030';
  context.lineWidth = 2;
  for (let y = -54; y < 66; y += 13) {
    context.beginPath();
    context.ellipse(0, y - 6, 84, 8, 0, 0, Math.PI);
    context.stroke();
  }
  context.restore();
  context.fillStyle = '#2a1608';
  context.fillRect(-36, -73, 72, 11);
  context.fillRect(-36, 62, 72, 11);
  context.save();
  context.scale(0.92, 0.92);
  context.lineJoin = context.lineCap = 'round';
  context.strokeStyle = pale;
  context.lineWidth = isNumber ? 22 : 12;
  context.stroke(path);
  context.fillStyle = context.strokeStyle = '#1b0f1c';
  context.lineWidth = 11;
  if (isNumber) context.stroke(path);
  else context.fill(path, 'evenodd');
  context.restore();
  return context;
}

/** For a teammate's card, whose back you don't see: a line of candlelight around it. */
function drawRim(): Context {
  const context = sheet(60);
  context.save();
  const outside = new Path2D();
  outside.rect(-300, -300, 600, 600);
  outside.roundRect(-143, -203, WIDTH, HEIGHT, 23);
  context.clip(outside, 'evenodd');
  context.shadowColor = '#ffb52e';
  for (const blur of [80, 50, 24]) {
    context.shadowBlur = blur;
    context.fillStyle = '#ffb52e';
    context.beginPath();
    context.roundRect(-143, -203, WIDTH, HEIGHT, 23);
    context.fill();
  }
  context.restore();
  context.strokeStyle = '#ffd27a';
  context.lineWidth = 12;
  context.beginPath();
  context.roundRect(-140, -200, WIDTH - 6, HEIGHT - 6, 21);
  context.stroke();
  return context;
}

interface Mark { group: Group; arrive(): void; update(seconds: number, delta: number, still: boolean): void }

/** A picture that shines by itself. `flare` is 1 as it arrives and goes to 0. */
function shine(context: Context, width: number, height: number, gain: number) {
  const map = new CanvasTexture(context.canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const flare = uniform(0);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const picture = texture(map).bias(float(-0.7));
  material.colorNode = picture.rgb.mul(flare.mul(2.2).add(gain));
  material.opacityNode = picture.a;
  material.addEventListener('dispose', () => map.dispose());
  const mesh = new Mesh(new PlaneGeometry(width * PER_UNIT, height * PER_UNIT), material);
  mesh.layers.set(UNREFLECTED);
  mesh.layers.enable(ON_TABLE);
  return { mesh, flare };
}

function makeMark(style: Style, variant: Variant, clues: Clues, yours: boolean, seed: number): Mark {
  const group = new Group();
  // Just in front of the side that you see.
  group.rotation.y = yours ? Math.PI : 0;
  const front = CARD.thickness / 2 + 0.004;
  const parts: { mesh: Mesh; flare: { value: number }; swing: number }[] = [];
  if (style === 'lanterns') {
    const { numbers, symbols } = glyphs(variant, clues);
    const all = [...numbers.map((glyph) => [glyph, true] as const), ...symbols.map((glyph) => [glyph, false] as const)];
    // On a teammate's card they hang in the free corner.
    const scale = yours ? [1.22, 0.86, 0.72][all.length - 1] ?? 0.55 : 0.48;
    all.forEach(([glyph, isNumber], i) => {
      const { mesh, flare } = shine(drawLantern(glyph, isNumber), 200, 260, 0.94);
      mesh.geometry.translate(0, -130 * PER_UNIT, 0);
      mesh.scale.setScalar(scale);
      const x = yours ? (all.length === 1 ? 0 : all.length === 2 ? [-62, 62][i]! : [-76, 76, 0][i]!) : 92 - i * 70;
      const drop = yours ? (all.length === 1 ? 150 : all.length === 2 ? [185, 92][i]! : [196, 160, 30][i]!) : 236;
      mesh.position.set(x * PER_UNIT, drop * PER_UNIT, front + i * 0.003);
      parts.push({ mesh, flare, swing: 1 });
    });
  } else if (yours) {
    parts.push({ ...shine(style === 'signs' ? drawSigns(variant, clues) : drawFireworks(variant, clues), WIDTH + 80, HEIGHT + 80, style === 'signs' ? 1.3 : 1.12), swing: 0 });
    parts[0]!.mesh.position.z = front;
  } else {
    parts.push({ ...shine(drawRim(), WIDTH + 120, HEIGHT + 120, 1.15), swing: 0 });
    parts[0]!.mesh.position.z = front;
  }
  group.add(...parts.map(({ mesh }) => mesh));
  let age = 10;
  return {
    group,
    arrive: () => void (age = 0),
    update(seconds, delta, still) {
      age += delta;
      const fresh = still ? 0 : Math.exp(-age * 2.6);
      parts.forEach(({ mesh, flare, swing }, i) => {
        flare.value = fresh;
        if (swing && !still) mesh.rotation.z = Math.sin(seconds * 1.3 + seed + i * 2) * 0.035 + Math.sin(age * 7) * fresh * 0.5;
      });
    },
  };
}

const PLAYER_NAMES = ['You', 'Ana', 'Ben', 'Cleo', 'Dan'];
const variant = addVariant(variantRulesSchema.parse(recorded.rules));
const deckCard = (order: number) => ({ suitIndex: (order * 3) % 5, rank: ((order * 7 + (order >> 2)) % 5) + 1 }) as KnownCardIdentity;

function sampleGame(players: number): Game {
  const size = players < 4 ? 5 : 4;
  const hands = Array.from({ length: players }, (_, player) => Array.from({ length: size }, (_, i) => player * size + i));
  const shown = Object.fromEntries(hands.slice(1).flat().map((order) => [order, deckCard(order)]));
  const metadata = getDefaultMetadata(players as NumPlayers, variant.recipe);
  return { number: 1, seat: 0, players: PLAYER_NAMES.slice(0, players), variant, metadata, state: { hands }, shown } as unknown as Game;
}

/** Clues that fit the rules: 5, then green, then 2 and blue on a card drawn later. `more` adds red, which shows it is a rainbow. */
function sampleClues({ state, shown }: Game, more: boolean): Map<number, Clues> {
  const [you, ...others] = state.hands as unknown as number[][];
  const clues = new Map<number, Clues>([
    [you![0]!, { ranks: [5], suits: [] }],
    [you![1]!, { ranks: [], suits: [2] }],
    [you![2]!, { ranks: [2], suits: more ? [3, 0] : [3] }],
  ]);
  if (more) clues.set(you![3]!, { ranks: [], suits: [0] });
  others.forEach((hand, i) => {
    // The first teammate had a number, the next a color, and the third both.
    const { rank, suitIndex } = shown[hand[1]!]!;
    const suit = suitIndex === 4 ? 0 : suitIndex;
    for (const order of hand) {
      const card = shown[order]!;
      const ranks = i % 3 !== 1 && card.rank === rank ? [rank as number] : [];
      const suits = i % 3 !== 0 && (card.suitIndex === suit || card.suitIndex === 4) ? [suit as number] : [];
      if (ranks.length || suits.length) clues.set(order, { ranks, suits });
    }
  });
  return clues;
}

const find = <E extends HTMLElement>(selector: string) => document.querySelector<E>(selector)!;
const canvas = find<HTMLCanvasElement>('#scene');
const stage = await startStage(canvas, find('#message'), { forceWebGL: location.search.includes('webgl') });
if (stage) {
  const view = startScene(stage, makeNightWater);
  const level = /high|medium|low/.exec(location.search)?.[0] as Level | undefined;
  if (level) view.setQuality(LEVELS[level]);
  const table = makeTableView(view);
  const hands = makeHands(view, table);
  const cards = makeCards(variant);
  const pieces = makeTablePieces(variant, cards);
  view.cards.add(pieces.group);
  const bomb = makeBomb(view.setting, { loose: [view.cards], animals: () => [] });
  view.effects.add(bomb.group);
  let game = sampleGame(4);
  let more = false;
  let marks: { order: number; mark: Mark }[] = [];
  const chosen = (name: string) => find<HTMLInputElement>(`input[name=${name}]:checked`).value;

  function showMarks(fresh: (order: number) => boolean): void {
    for (const { mark } of marks) {
      mark.group.removeFromParent();
      mark.group.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        part.geometry.dispose();
        (part.material as MeshBasicNodeMaterial).dispose();
      });
    }
    const yours = new Set<number>(game.state.hands[0]);
    marks = [...sampleClues(game, more)]
      .filter(([order]) => yours.has(order) || find<HTMLInputElement>('#teammates').checked)
      .map(([order, clues]) => ({ order, mark: makeMark(chosen('style') as Style, variant, clues, yours.has(order), order) }));
    for (const { order, mark } of marks) {
      hands.find(order)!.add(mark.group);
      if (fresh(order)) mark.arrive();
    }
    find('#clue').textContent = more ? 'Start over' : 'Get a red clue';
  }
  let placed: object | undefined;
  function deal(): void {
    more = false;
    game = sampleGame(Number(chosen('players')));
    table.show(game.players.length);
    hands.show({ game, cards });
    placed = undefined;
    showMarks(() => false);
  }
  find('form').addEventListener('change', ({ target }) => {
    const { name } = target as HTMLInputElement;
    if (name === 'size') document.body.classList.toggle('phone', chosen('size') === 'phone');
    else if (name === 'players') deal();
    else showMarks(() => name === 'style');
    if (name === 'style') describe();
  });
  const describe = () => {
    for (const note of document.querySelectorAll<HTMLElement>('[data-style]')) note.hidden = note.dataset.style !== chosen('style');
  };
  find('#clue').addEventListener('click', () => {
    more = !more;
    const red = new Set<number>((game.state.hands[0] as readonly number[]).slice(2, 4));
    showMarks((order) => more && red.has(order));
  });
  view.onFrame((frame) => {
    if (table.layout !== placed) {
      placed = table.layout;
      bomb.place(table.layout.bomb);
      pieces.show({ state: { playStacks: [[], [], [], [], []] as never, cardsRemainingInTheDeck: 50 - game.players.length * game.state.hands[0]!.length }, shown: {} }, table.layout);
    }
    bomb.update(frame);
    for (const { mark } of marks) mark.update(frame.seconds, frame.delta, frame.still);
  });
  deal();
  describe();
  find('form').hidden = false;
  Object.assign(window, { stage, view });
}
