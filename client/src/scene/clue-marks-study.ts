// Not part of the game: the marks on clued cards, to try before they are built. See study.html.
import { addVariant, getDefaultMetadata, isCardTouchedByClue, type KnownCardIdentity, newColorClue, newRankClue, type NumPlayers, type Variant, variantRulesSchema } from '@hanabi-live/game';
import { CanvasTexture, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SRGBColorSpace } from 'three/webgpu';
import { float, texture, uniform } from 'three/tsl';
import { BURSTS, drawBurst, drawPicture, drawSkyline, HEIGHT, NUMBERS, WIDTH } from '../card-face';
import type { Game } from '../connection';
import recorded from '../connection.game.json';
import { startStage } from '../stage';
import { DOUBLE, PALM, PEONY, RINGS, suitLook } from '../suits';
import { makeBomb } from './bomb/bomb';
import { CARD, type Cards, makeCards } from './cards';
import { makeHands } from './hands';
import { makeNightWater } from './night-water/night-water';
import { type Level, LEVELS } from './quality';
import { startScene } from './scene';
import { ON_TABLE, seededRandom, UNREFLECTED } from './shared';
import { makeTablePieces, type TablePieces } from './table-pieces';
import { makeTableView } from './table-view';

type Context = CanvasRenderingContext2D;
/** What a card can still be. `left` is for what is possible, and `gone` for what its clues allow but the other cards rule out. */
interface Known { suits: { left: number[]; gone: number[] }; ranks: { left: number[]; gone: number[] }; clued: boolean }

const PER_UNIT = CARD.width / WIDTH;
const DARK = '#04082a';
const SILVER = ['#ffffff', '#b9c4d8', '#eef2f8', '#cfd7e6'];

/** The slanted brush of the fronts, centered on 0 and about 100 high. */
function brush(rank: number): Path2D {
  const path = new Path2D();
  for (let i = -9; i <= 9; i++) path.addPath(new Path2D(NUMBERS[rank]), new DOMMatrix([1.1, 0, -0.17, 1.08, i - 24, i * -0.55 - 49]));
  return path;
}

/** A number or a symbol with the dark line and the pale rim that they have on the fronts. */
function stamp(context: Context, path: Path2D, isNumber: boolean, colors: readonly string[], x: number, y: number, size: number, bold = 1): void {
  context.save();
  context.translate(x, y);
  context.scale(size, size);
  context.lineJoin = context.lineCap = 'round';
  const paint = context.createLinearGradient(0, -50, 0, 50);
  colors.forEach((color, i) => paint.addColorStop(i / Math.max(1, colors.length - 1), color));
  for (const [style, extra] of [[DARK, 16 * bold], ['#ffffff', 6 * bold], [paint, 0]] as const) {
    context.strokeStyle = context.fillStyle = style;
    context.lineWidth = (isNumber ? 8 : 0) + extra;
    if (context.lineWidth && (isNumber || extra)) context.stroke(path);
    if (!isNumber) context.fill(path, extra ? 'nonzero' : 'evenodd');
  }
  context.restore();
}

/** Over something that is still allowed by the clues, but used up. */
function cross(context: Context, x: number, y: number, reach: number): void {
  context.lineCap = 'round';
  for (const [style, width] of [[DARK, 15], ['#e9edf5', 6.5]] as const) {
    context.strokeStyle = style;
    context.lineWidth = width;
    context.beginPath();
    for (const side of [-1, 1]) {
      context.moveTo(x - reach * side, y - reach);
      context.lineTo(x + reach * side, y + reach);
    }
    context.stroke();
  }
}

/** The back of one of your cards, with what you know about it. */
function drawKnown(variant: Variant, { suits, ranks, clued }: Known): Context {
  const suit = suits.left.length === 1 ? suits.left[0]! : undefined;
  const rank = ranks.left.length === 1 ? ranks.left[0]! : undefined;
  const look = suit === undefined ? undefined : suitLook(variant, suit);
  const random = seededRandom(5);
  const sky = look ? look.sky : ['#6d7890', '#4c566e', '#323a52', '#222940', '#151a2c'];
  const context = drawPicture(512, sky, random, (picture) => {
    const usual = [[-52, -112, 74], [40, 0, 88], [74, -130, 56], [-72, 48, 48]] as const;
    (rank ? BURSTS[rank]! : usual).forEach((burst, i) => {
      const firework = look && rank ? look.firework : [PEONY, DOUBLE, PALM, RINGS][i % 4]!;
      drawBurst(picture, burst, firework, look?.colors[i % look.colors.length] ?? '#c4ccda', look?.hearts[i % look.hearts.length] ?? '#ffffff', random);
    });
    drawSkyline(picture, look?.colors[0] ?? '#9aa3b5', '#0a0d1c');
    // Quiet enough for the marks to stand out.
    picture.fillStyle = look ? '#050a3058' : '#070b1e96';
    picture.fillRect(-143, -203, WIDTH, HEIGHT);
  });
  const symbolOf = (each: number, scale: number) => {
    const path = new Path2D();
    path.addPath(new Path2D(suitLook(variant, each).symbols[0]), new DOMMatrix([scale, 0, 0, scale, 0, 0]));
    return path;
  };
  const paintOf = (each: number) => {
    const { ink, colors } = suitLook(variant, each);
    return ink ?? colors;
  };
  // Everything has its own place, which stays empty once it is ruled out.
  const all = variant.suits.length;
  const middle = rank ? 0 : -52;
  if (suit !== undefined) {
    stamp(context, symbolOf(suit, 1), false, paintOf(suit), 0, middle, rank ? 1.05 : 1.55, rank ? 1 : 0.7);
  } else {
    for (let i = 0; i < all; i++) {
      const angle = (i / all) * Math.PI * 2 - Math.PI / 2;
      const [x, y] = [Math.cos(angle) * 84, middle + Math.sin(angle) * 84];
      const gone = suits.gone.includes(i);
      if (!gone && !suits.left.includes(i)) continue;
      context.globalAlpha = gone ? 0.45 : 1;
      stamp(context, symbolOf(i, 1), false, paintOf(i), x, y, 0.62, 1.1);
      context.globalAlpha = 1;
      if (gone) cross(context, x, y, 22);
    }
  }
  if (rank) {
    for (const turn of [0, Math.PI]) {
      context.save();
      context.rotate(turn);
      stamp(context, brush(rank), true, look ? paintOf(suit!) : SILVER, -76, -118, 1.08);
      context.restore();
    }
  } else {
    variant.ranks.forEach((each, i) => {
      const x = (i - (variant.ranks.length - 1) / 2) * 51;
      const gone = ranks.gone.includes(each);
      if (!gone && !ranks.left.includes(each)) return;
      context.globalAlpha = gone ? 0.3 : 1;
      stamp(context, brush(each), true, SILVER, x, 128, 0.66, 0.95);
      context.globalAlpha = 1;
      if (gone) cross(context, x, 128, 17);
    });
  }
  if (clued) {
    context.strokeStyle = '#ffb52e';
    context.lineWidth = 15;
    context.beginPath();
    context.roundRect(-136, -196, WIDTH - 14, HEIGHT - 14, 17);
    context.stroke();
  }
  // Its corners are round, like the card's.
  context.globalCompositeOperation = 'destination-in';
  context.fillStyle = '#000';
  context.beginPath();
  context.roundRect(-143, -203, WIDTH, HEIGHT, 23);
  context.fill();
  return context;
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

/** Candlelight around a clued card. */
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

/** A picture that shines by itself. `flare` is 1 as it arrives and goes to 0. */
function shine(context: Context, width: number, height: number, gain: number) {
  const map = new CanvasTexture(context.canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const flare = uniform(0);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const picture = texture(map).bias(float(-0.7));
  material.colorNode = picture.rgb.mul(flare.mul(1.6).add(gain));
  material.opacityNode = picture.a;
  material.addEventListener('dispose', () => map.dispose());
  const mesh = new Mesh(new PlaneGeometry(width * PER_UNIT, height * PER_UNIT), material);
  mesh.layers.set(UNREFLECTED);
  mesh.layers.enable(ON_TABLE);
  return { mesh, flare };
}


interface Mark { meshes: Mesh[]; arrive(): void; update(delta: number, still: boolean): void }

function makeMark(variant: Variant, known: Known | undefined): Mark {
  const parts: ReturnType<typeof shine>[] = [];
  const front = CARD.thickness / 2 + 0.004;
  if (known) parts.push(shine(drawKnown(variant, known), WIDTH, HEIGHT, 1.02));
  if (!known || known.clued) parts.push(shine(drawRim(), WIDTH + 120, HEIGHT + 120, 1.15));
  parts.forEach(({ mesh }, i) => {
    // Yours face away from you.
    mesh.rotation.y = known ? Math.PI : 0;
    mesh.position.z = (front + i * 0.002) * (known ? -1 : 1);
    mesh.renderOrder = i;
  });
  let age = 10;
  return {
    meshes: parts.map(({ mesh }) => mesh),
    arrive: () => void (age = 0),
    update(delta, still) {
      age += delta;
      for (const { flare } of parts) flare.value = still ? 0 : Math.exp(-age * 2.6);
    },
  };
}

const { rules } = recorded;
const RAINBOW = addVariant(variantRulesSchema.parse(rules));
const STANDARD = addVariant(variantRulesSchema.parse({
  colors: [...rules.colors, { name: 'Purple', fill: '#6600cc' }],
  suits: [...rules.suits.slice(0, 4), { id: 'p', name: 'Purple', pip: 'hanabiWhite5' }],
  variant: { ...rules.variant, id: 0, name: 'No Variant', recipe: 'r-y-g-b-p', suits: ['Red', 'Yellow', 'Green', 'Blue', 'Purple'] },
}));
const deckCard = (order: number) => ({ suitIndex: (order * 3) % 5, rank: ((order * 7 + (order >> 2)) % 5) + 1 }) as KnownCardIdentity;

function sampleGame(variant: Variant, players: number): Game {
  const size = players < 4 ? 5 : 4;
  const hands = Array.from({ length: players }, (_, player) => Array.from({ length: size }, (_, i) => player * size + i));
  const shown = Object.fromEntries(hands.slice(1).flat().map((order) => [order, deckCard(order)]));
  const metadata = getDefaultMetadata(players as NumPlayers, variant.recipe);
  return { number: 1, seat: 0, players: ['You', 'Ana', 'Ben', 'Cleo', 'Dan'].slice(0, players), variant, metadata, state: { hands }, shown } as unknown as Game;
}

/** Works out your cards as the rules do. A 3, a green and a red clue came before you drew the rest, and `more` is a blue one. */
function sampleKnown(variant: Variant, more: boolean, size: number): Known[] {
  const color = (name: string) => newColorClue(variant.clueColors.find((each) => each.name === name)!);
  const clues = [
    // In the rainbow game your red card came after the green clue, so that it can be a rainbow.
    { clue: color('Green'), touched: 1, seen: variant === RAINBOW ? 2 : 3 },
    { clue: color('Red'), touched: 2, seen: 3 },
    { clue: newRankClue(3), touched: 0, seen: 3 },
    ...(more ? [{ clue: color('Blue'), touched: 0, seen: size }] : []),
  ];
  // All copies of these are in teammates' hands, on the stacks or discarded.
  const used = new Set(['0 4', '2 1', '2 2']);
  return Array.from({ length: size }, (_, card) => {
    const mine = clues.filter(({ seen }) => card < seen);
    const allowed = variant.suits.flatMap((_, suitIndex) => variant.ranks.map((rank) => ({ suitIndex, rank }) as KnownCardIdentity))
      .filter(({ suitIndex, rank }) => mine.every(({ clue, touched }) => isCardTouchedByClue(variant, clue, suitIndex, rank) === (touched === card)));
    const possible = allowed.filter(({ suitIndex, rank }) => !used.has(`${suitIndex} ${rank}`));
    const split = (key: 'suitIndex' | 'rank') => {
      const left = [...new Set(possible.map((each) => each[key] as number))];
      return { left, gone: [...new Set(allowed.map((each) => each[key] as number))].filter((each) => !left.includes(each)) };
    };
    return { suits: split('suitIndex'), ranks: split('rank'), clued: mine.some(({ touched }) => touched === card) };
  });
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
  // Kept, so that switching back is quick.
  const sets = new Map<Variant, { cards: Cards; pieces: TablePieces }>();
  const bomb = makeBomb(view.setting, { loose: [view.cards], animals: () => [] });
  view.effects.add(bomb.group);
  const chosen = (name: string) => find<HTMLInputElement>(`input[name=${name}]:checked`).value;
  let game: Game;
  let more = false;
  let known: Known[] = [];
  let marks: Mark[] = [];
  let placed: object | undefined;

  function showMarks(): void {
    for (const mesh of marks.flatMap(({ meshes }) => meshes)) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as MeshBasicNodeMaterial).dispose();
    }
    const [you, ...others] = game.state.hands as unknown as number[][];
    const before = known;
    known = sampleKnown(game.variant, more, you!.length);
    const add = (order: number, mark: Mark) => {
      hands.find(order)!.add(...mark.meshes);
      return mark;
    };
    marks = [
      ...you!.map((order, i) => {
        const mark = add(order, makeMark(game.variant, known[i]!));
        if (more && JSON.stringify(before[i]) !== JSON.stringify(known[i])) mark.arrive();
        return mark;
      }),
      ...others.flatMap((hand, i) => hand.filter((_, place) => (i + place) % 3 === 1).map((order) => add(order, makeMark(game.variant, undefined)))),
    ];
    find('#clue').textContent = more ? 'Start over' : 'Get a blue clue';
  }
  function deal(): void {
    more = false;
    const variant = chosen('variant') === 'rainbow' ? RAINBOW : STANDARD;
    let set = sets.get(variant);
    if (!set) {
      const cards = makeCards(variant);
      sets.set(variant, (set = { cards, pieces: makeTablePieces(variant, cards) }));
    }
    for (const { pieces } of sets.values()) pieces.group.removeFromParent();
    view.cards.add(set.pieces.group);
    game = sampleGame(variant, Number(chosen('players')));
    table.show(game.players.length);
    hands.show({ game, cards: set.cards });
    placed = undefined;
    showMarks();
  }
  find('form').addEventListener('change', ({ target }) => {
    if ((target as HTMLInputElement).name === 'size') document.body.classList.toggle('phone', chosen('size') === 'phone');
    else deal();
  });
  find('#clue').addEventListener('click', () => {
    more = !more;
    showMarks();
  });
  view.onFrame((frame) => {
    if (table.layout !== placed) {
      placed = table.layout;
      bomb.place(table.layout.bomb);
      const shown = { 100: { suitIndex: 0, rank: 1 }, 101: { suitIndex: 2, rank: 1 }, 102: { suitIndex: 2, rank: 2 } } as unknown as Game['shown'];
      sets.get(game.variant)!.pieces.show({ state: { playStacks: [[100], [], [101, 102], [], []] as never, cardsRemainingInTheDeck: 45 - game.players.length * game.state.hands[0]!.length }, shown }, table.layout);
    }
    bomb.update(frame);
    for (const mark of marks) mark.update(frame.delta, frame.still);
  });
  deal();
  find('form').hidden = false;
  Object.assign(window, { stage, view });
}
