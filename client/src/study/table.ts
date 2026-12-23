/**
 * Variant study (C8): the look test's table with the cards, stacks and signs of a curated variant.
 * ?mode=stacks|hole|hidden|unlit&v=recipe&players=4
 */
import {
  CanvasTexture, CircleGeometry, Color, DirectionalLight, Group, Light, Mesh, MeshBasicMaterial, MeshStandardMaterial, type MeshStandardNodeMaterial,
  NeutralToneMapping, type Object3D, PCFShadowMap, PerspectiveCamera, PlaneGeometry, RenderPipeline, Scene, SkinnedMesh, Sprite, SpriteNodeMaterial, SRGBColorSpace, TorusGeometry, Vector3,
} from 'three/webgpu';
import { lights, pass, renderOutput, screenUV, smoothstep, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { makeBomb } from '../look/bomb';
import { makeCards } from '../look/cards';
import { PLAYERS } from '../look/clues';
import { makeDock } from '../look/dock';
import { makeLabel } from '../look/label';
import { layoutFor } from '../look/layout';
import { makePlayers } from '../look/players';
import { sampleGame } from '../look/sample';
import { BODIES, seededRandom, standIn, time, UNREFLECTED } from '../look/shared';
import { TABLE_TOP } from '../look/table';
import { startStage } from '../stage';
import { printCard, START } from './art';
import { copiesOf, lookOf, marksOf, recipeOf, seedOf } from './deck';
import { drawBubble, drawSign, type Said, signOf } from './signs';

const query = new URLSearchParams(location.search);
const recipe = query.get('v') ?? 'r-y-g-b-p';
const mode = query.get('mode') ?? 'stacks';
const count = Number(query.get('players') ?? 4);
const suits = recipeOf(recipe).suits;
/** Each stack's cards from the bottom up, such as "12.7.543..1": one group for each suit. */
const played = (query.get('stacks') ?? '12.1.123..1.12').split('.').map((stack) => [...stack].map(Number));

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const stage = (await startStage(canvas, document.querySelector('#message')!, { forceWebGL: true }))!;
const { renderer } = stage;
renderer.toneMapping = NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
const scene = new Scene();
const camera = new PerspectiveCamera(60, 1, 0.3, 700);
camera.layers.enable(UNREFLECTED);

const setting = makeDock(renderer, camera);
const sample = sampleGame(count);
const cards = makeCards(setting.darkWood, sample.start.hands.map((hand) => hand.map((order) => sample.deck[order]!)));
const players = makePlayers(PLAYERS.slice(0, count), setting.sit);
const bomb = makeBomb({ table: setting.table, square: setting.square, loose: [cards.group], animals: players.solids, landing: setting.landing, still: () => true, onExplode() {}, onReset() {} });
scene.add(setting.group, cards.group, players.group, bomb.group, standIn(new DirectionalLight('#ffffff', 0)));

function face(suit: number, rank: number): MeshStandardMaterial {
  const map = new CanvasTexture(printCard(lookOf(recipe, suit), rank, marksOf(recipe, suit, rank), 384, seedOf(suits[suit]!.id)));
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  // As `printed` in cards.ts.
  map.repeat.set(1 / 0.79, 1 / ((0.79 * 406) / 286));
  map.offset.set(0.5, 0.5);
  return new MeshStandardMaterial({ map, color: new Color().setScalar(0.3), roughness: 0.6, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.7 });
}
const meshAt = (name: string): Mesh => cards.group.getObjectByName(name) as Mesh;
const edge = (meshAt('hand 0 0').material as MeshStandardMaterial[])[1]!;
const back = (meshAt('hand 0 0').material as MeshStandardMaterial[])[0]!;

const giver = 1;
const target = 2;
const said = (query.get('say') ?? 'color') as Said;
// The rest of the variant's own deck, shuffled.
const random = seededRandom(Number(query.get('seed') ?? 4));
const undealt = suits.flatMap((_, suit) =>
  (recipe.includes('updown') ? [1, 2, 3, 4, 5, START] : [1, 2, 3, 4, 5]).flatMap((rank) =>
    Array.from({ length: copiesOf(recipe, suit, rank) - (played[suit]?.includes(rank) ? 1 : 0) }, (): [number, number] => [suit, rank])),
).map((card) => ({ card, at: random() })).sort((one, other) => one.at - other.at).map(({ card }) => card);
const take = (wanted: (card: [number, number]) => boolean): [number, number] => undealt.splice(Math.max(0, undealt.findIndex(wanted)), 1)[0]!;
/** For a clue, the hand it is given to: two of its cards are red and two are 4s. */
const CLUED: [number, number][] = [[0, 4], [3, 2], [0, 1], [1, 4]];
const clued = mode === 'hidden' || mode === 'unlit' ? CLUED.map(([suit, rank]) => take((card) => card[0] === suit && card[1] === rank)) : undefined;
let next = 0;
sample.start.hands.forEach((hand, player) => hand.forEach((_, i) => {
  if (!player) return;
  const suit = next++ % suits.length;
  // One suit after another, so that every suit shows.
  const card = player === target && clued ? clued[i]! : take(([other]) => other === suit);
  meshAt(`hand ${player} ${i}`).material = [face(...card), edge];
}));

function plain(draw: (context: CanvasRenderingContext2D, width: number, height: number) => void, width: number, height: number): CanvasTexture {
  const picture = document.createElement('canvas');
  [picture.width, picture.height] = [width, height];
  draw(picture.getContext('2d')!, width, height);
  const map = new CanvasTexture(picture);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
/** Something flat that faces the camera and is never hidden. */
function sign(map: CanvasTexture, height: number): Sprite {
  const { width, height: tall } = map.image as HTMLCanvasElement;
  const sprite = new Sprite(new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false }));
  // Dimmed, or the glow around bright things washes out its colors.
  sprite.material.color.setScalar(0.62);
  sprite.scale.set((height * width) / tall, height, 1);
  sprite.layers.set(UNREFLECTED);
  sprite.renderOrder = 3;
  return sprite;
}

const old = meshAt('stack 0').parent!.parent!;
const middle = new Group();
old.visible = false;
scene.add(middle);
const SPACING = suits.length > 5 ? 1.05 : 1.09;
if (mode === 'hole') {
  // A well in the middle of the table: cards go in face down, and nothing comes back out.
  const ring = new Mesh(new TorusGeometry(1.18, 0.13, 12, 64), setting.darkWood);
  const rim = new Mesh(new TorusGeometry(1.06, 0.035, 8, 64), new MeshBasicMaterial({ color: new Color('#ffb45c').multiplyScalar(1.3) }));
  const deep = new Mesh(new CircleGeometry(1.1, 64), new MeshBasicMaterial({ map: plain((context, width) => {
    const dark = context.createRadialGradient(width / 2, width * 0.56, 0, width / 2, width / 2, width / 2);
    dark.addColorStop(0, '#000000');
    dark.addColorStop(0.6, '#03040a');
    dark.addColorStop(0.9, '#1a1230');
    dark.addColorStop(1, '#4a2a18');
    context.fillStyle = dark;
    context.fillRect(0, 0, width, width);
  }, 256, 256) }));
  for (const [part, y] of [[deep, 0.012], [ring, 0.03], [rim, 0.1]] as const) {
    part.rotation.x = -Math.PI / 2;
    part.position.y = y;
    part.scale.set(1.55, 0.72, 1);
    part.layers.set(UNREFLECTED);
    middle.add(part);
  }
  [[-0.95, 0.14, 0.02, 1.35, 0.5], [0.95, 0.2, -0.02, 1.2, -0.45]].forEach(([x, y, z, tilt, roll], i) => {
    const card = new Mesh(meshAt('hand 0 0').geometry, [back, edge]);
    card.position.set(x!, y!, z!);
    card.rotation.set(-tilt!, 0, roll!);
    card.scale.setScalar(0.8 - (i % 2) * 0.1);
    card.layers.set(UNREFLECTED);
    card.castShadow = true;
    middle.add(card);
  });
} else {
  played.forEach((stack, suit) => {
    if (suit >= suits.length) return;
    const place = new Group();
    place.position.x = (suit - (suits.length - 1) / 2) * SPACING;
    const size = suits.length > 5 ? 1.2 : 1.25;
    stack.forEach((rank, i) => {
      const card = new Mesh(meshAt('hand 0 0').geometry, [i === stack.length - 1 ? face(suit, rank) : edge, edge]);
      card.rotation.set(-Math.PI / 2, 0, (random() - 0.5) * 0.06);
      card.scale.setScalar(size);
      card.position.set(0, i * 0.025 + 0.015, 0);
      card.castShadow = card.receiveShadow = true;
      card.layers.set(UNREFLECTED);
      place.add(card);
    });
    if (stack.length === 0) {
      // An empty place shows its suit, as a stack that hasn't begun.
      const ghost = new Mesh(new PlaneGeometry(0.79 * size, 1.12 * size), new MeshBasicMaterial({ transparent: true, depthWrite: false, map: plain((context, width, height) => {
        const look = lookOf(recipe, suit);
        context.strokeStyle = context.fillStyle = look.rim ? '#fff3d6' : look.lights[0]![0];
        context.lineWidth = 7;
        context.setLineDash([22, 14]);
        context.beginPath();
        context.roundRect(8, 8, width - 16, height - 16, 20);
        context.stroke();
        context.translate(width / 2, height / 2);
        context.scale(1.3, 1.3);
        context.fill(new Path2D(look.symbol));
      }, 286, 406) }));
      ghost.rotation.x = -Math.PI / 2;
      ghost.position.y = 0.012;
      ghost.layers.set(UNREFLECTED);
      place.add(ghost);
    }
    const order = signOf(recipe, played, suit);
    if (order) {
      const board = new Mesh(new PlaneGeometry(innerWidth < innerHeight ? 0.8 : 1.03, innerWidth < innerHeight ? 0.44 : 0.36), new MeshBasicMaterial({ transparent: true, map: plain((context, width, height) => drawSign(context, width, height, order, lookOf(recipe, suit).lights[0]![0], innerWidth < innerHeight), 515, innerWidth < innerHeight ? 260 : 180) }));
      // Leaning back like a name card, so that it faces the camera.
      board.rotation.x = -0.85;
      // In a tall window there is room behind the stacks. In a wide one it covers a card's lower corner.
      if (innerWidth < innerHeight) board.position.set(0, 0.15, -0.93);
      else board.position.set(0, 0.2, 0.95);
      board.layers.set(UNREFLECTED);
      place.add(board);
    }
    middle.add(place);
  });
}

const bright = new MeshBasicMaterial({ color: new Color('#ffc83d').multiplyScalar(1.8) });
function lightUp(card: Mesh): void {
  const outline = new Mesh(card.geometry, bright);
  outline.scale.set(1.11, 1.08, 0.5);
  outline.layers.set(UNREFLECTED);
  card.add(outline);
}
const bubbles: [Object3D, number, number][] = [];
if (mode === 'hidden' || mode === 'unlit') {
  const bubble = sign(plain((context, width, height) => drawBubble(context, width, height, said), 640, 400), camera.aspect < 1 ? 1.5 : 1.6);
  scene.add(bubble);
  bubbles.push([bubble, giver, 0]);
}
if (mode === 'hidden') for (const i of said === 'cow' ? [0, 2] : [0, 3]) lightUp(meshAt(`hand ${target} ${i}`));
if (mode === 'unlit') {
  // One dashed line around the whole hand: the clue fits something in it, but nobody says what.
  const hand = meshAt(`hand ${target} 0`).parent!;
  const wide = sample.start.hands[target]!.length * 0.9 + 0.2;
  const line = new Mesh(new PlaneGeometry(wide, 1.42), new MeshBasicMaterial({ transparent: true, depthWrite: false, map: plain((context, width, height) => {
    for (const [color, thick] of [['#0a0f26', 26], ['#ffffff', 13]] as const) {
      context.strokeStyle = color;
      context.lineWidth = thick;
      context.setLineDash([44, 30]);
      context.beginPath();
      context.roundRect(18, 18, width - 36, height - 36, 40);
      context.stroke();
    }
  }, 1100, Math.round((1100 * 1.42) / wide)) }));
  line.position.set(0, 0.72, 0.12);
  line.layers.set(UNREFLECTED);
  hand.add(line);
}

const quiet = makeLabel(3);
if (mode === 'hole') {
  quiet.write(query.get('note') ?? '14');
  scene.add(quiet.sprite);
}
const unknown = makeLabel(2);
if (mode === 'hole') {
  unknown.write('?', true);
  unknown.resize(0.3);
  scene.add(unknown.sprite);
}

const forAnimals: Light[] = [];
scene.traverse((object) => { if (object instanceof Light && !object.userData.standIn) forAnimals.push(object); });
const animalLights = lights(forAnimals);
players.group.traverse((object) => { if (object instanceof SkinnedMesh) (object.material as MeshStandardNodeMaterial).lightsNode = animalLights; });

const seen = pass(scene, camera).getTextureNode('output');
const lit = seen.rgb.add(bloom(seen, 0.36, 0.66, 0.9).rgb);
const spill = lit.r.sub(lit.b.max(0.75)).max(0).mul(0.3).add(lit.b.sub(lit.r.max(0.75)).max(0).mul(0.28));
const graded = lit.add(vec3(0, spill, 0)).mul(smoothstep(0.35, 0.95, screenUV.sub(0.5).length()).mul(0.55).oneMinus());
const pipeline = new RenderPipeline(renderer);
pipeline.outputColorTransform = false;
pipeline.outputNode = vec4(renderOutput(vec4(graded, 1)).rgb, 1);

const { width, height } = stage.resize()!;
camera.aspect = width / height;
const layout = layoutFor(camera.aspect, count);
setting.arrange(layout);
cards.arrange(layout);
cards.setLeft(22);
bomb.place(layout.bomb.x, TABLE_TOP, layout.bomb.z, layout.bomb.size);
const { up, across } = layout.view;
camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
camera.updateProjectionMatrix();
const pixel = (2 * Math.max(up, across / camera.aspect)) / height;
players.arrange(layout, pixel);
middle.position.set(0, TABLE_TOP, layout.stacks + (mode === 'hole' ? 0.15 : 0));
middle.scale.setScalar(layout.card);
quiet.resize(0.42);
quiet.sprite.position.set(0, TABLE_TOP + 0.1, layout.stacks + 0.2);
unknown.sprite.position.set(layout.bomb.x, TABLE_TOP + layout.bomb.size, layout.bomb.z + layout.bomb.size);
layout.players.forEach(({ x, z }, i) => BODIES[i]!.set(x, z, players.group.children[i]!.children[0]!.scale.y * 0.56, 2));
for (const [bubble, player] of bubbles) {
  const { x, z } = layout.players[player]!;
  bubble.position.set(x + (camera.aspect < 1 ? 1.2 : 2.3), camera.aspect < 1 ? 3.3 : 3.25, z + 0.8);
}
camera.position.set(0, layout.camera.y, layout.camera.z);
camera.lookAt(new Vector3(0, layout.camera.aim, -4));
camera.updateMatrixWorld();

let frame = 0;
await renderer.setAnimationLoop(() => {
  time.value = 3 + frame / 60;
  setting.update(time.value, camera);
  players.update(time.value, true);
  bomb.update(1 / 60);
  pipeline.render();
  // The first frames print the card backs.
  if (++frame === 7) document.title = 'ready';
});
