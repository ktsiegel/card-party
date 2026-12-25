import { Box2, CanvasTexture, Color, Group, Mesh, MeshBasicNodeMaterial, Raycaster, Sprite, SpriteNodeMaterial, SRGBColorSpace, Vector2, Vector3 } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { ON_SHEET } from './card-sheets';
import { CARD } from './cards';
import type { GameScene } from './scene';
import { time, UNREFLECTED } from './shared';

export interface Pointer {
  /**
   * Points at the cards that a clue would touch, wherever they are from now on, until the next call. None stops it.
   * It waits while `look` points at something.
   */
  point(orders: readonly number[]): void;
  /** Points at what the player looks up in the clue history: the cards of a clue, or one picked card. None stops it. */
  look(orders: readonly number[], how?: How): void;
  /**
   * Which of these cards is at a point of the page, in CSS pixels. If none is, the nearest one no further than `reach`,
   * as a finger is wider than a card on a phone.
   */
  at(orders: readonly number[], x: number, y: number, reach?: number): number | undefined;
  /** Another arrow at this card would be in the way: it is pointed at, or the cards of a clue are. */
  covers(order: number): boolean;
}

type How = 'clued' | 'picked';

/** How far an outline sticks out. */
const RIM = 0.045;

/** Moves an arrow up and down, but the scene's clock stands still for someone who prefers reduced motion. */
export const bobbing = vec3(0, time.mul(5).sin().mul(0.04), 0);

/** A picture of an arrow, almost as tall as the picture. */
export function drawPointer(color: string, up = false, hollow = false): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  if (up) context.setTransform(1, 0, 0, -1, 0, 128);
  const arrow = new Path2D('M 46,12 H 82 V 58 H 112 L 64,116 L 16,58 H 46 Z');
  const dark = '#1a0d04';
  context.lineJoin = 'round';
  context.lineWidth = 20;
  context.strokeStyle = dark;
  context.stroke(arrow);
  context.lineWidth = 8;
  context.fillStyle = hollow ? dark : color;
  context.strokeStyle = color;
  context.fill(arrow);
  context.stroke(arrow);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return map;
}

/** Hollow arrows are for cards on a stack. */
function arrowMaterial(up: boolean, color: string, hollow = false): SpriteNodeMaterial {
  const map = drawPointer(color, up, hollow);
  const material = new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
  material.positionNode = bobbing;
  return material;
}

/** Outlines cards, with an arrow at each. `find` gives a card in the scene by its order in the deck, if it is there. */
export function makePointer({ camera, onFrame }: GameScene, find: (order: number) => Mesh | undefined): Pointer {
  const [gold, white] = ['#ffd23e', '#ffffff'];
  const bright = new MeshBasicNodeMaterial({ color: new Color('#ffc83d').multiplyScalar(1.8) });
  const soft = new MeshBasicNodeMaterial({ color: white });
  const arrows = {
    clued: { down: arrowMaterial(false, gold), up: arrowMaterial(true, gold), stack: arrowMaterial(true, gold, true) },
    picked: { down: arrowMaterial(false, white), up: arrowMaterial(true, white), stack: arrowMaterial(true, white) },
  };
  const marks: { group: Group; outline: Mesh; arrow: Sprite }[] = [];
  let pointed: readonly number[] = [];
  let looked: readonly number[] = [];
  let shown: readonly number[] = [];
  let how: How = 'clued';

  function attach({ group, outline, arrow }: (typeof marks)[number], card: Mesh): void {
    const facing = card.getWorldDirection(new Vector3());
    const place = facing.y > 0.9 ? 'stack' : facing.z < 0 ? 'up' : 'down';
    // A slightly larger copy of the card inside it, so that only its rim shows.
    outline.geometry = card.geometry;
    outline.material = how === 'clued' && place !== 'stack' ? bright : soft;
    // Arrows for your cards and the stacks come from below, where they cover no card's face.
    arrow.material = arrows[how][place];
    arrow.scale.setScalar(how === 'picked' ? 0.6 : 0.42); // A finger hides more than a mouse does.
    arrow.position.y = (CARD.height / 2 + 0.36) * (place === 'down' ? 1 : -1);
    card.add(group);
  }

  // Cards change as the game goes on, so they are looked up again each time. A mark leaves with its card.
  let picture = { width: 1, height: 1 };
  onFrame(({ viewport }) => {
    picture = viewport;
    marks.forEach((mark, i) => {
      const card = i < shown.length ? find(shown[i]!) : undefined;
      if (card) attach(mark, card); // Each time, as a card can turn on its way.
    });
  });

  function update(): void {
    shown = looked.length ? looked : pointed;
    for (const { group } of marks) group.removeFromParent();
    while (marks.length < shown.length) {
      const [group, outline, arrow] = [new Group(), new Mesh(), new Sprite()];
      outline.scale.set(1 + (RIM * 2) / CARD.width, 1 + (RIM * 2) / CARD.height, 0.5);
      for (const part of [outline, arrow]) part.layers.set(UNREFLECTED);
      marks.push({ group: group.add(outline, arrow), outline, arrow });
    }
  }

  const raycaster = new Raycaster();
  for (const layer of [UNREFLECTED, ON_SHEET]) raycaster.layers.enable(layer);
  return {
    covers: (order) => shown.length > 0 && ((looked.length ? how : 'clued') === 'clued' || shown.includes(order)),
    point(orders) {
      pointed = orders;
      update();
    },
    look(orders, nextHow = 'clued') {
      [looked, how] = [orders, nextHow];
      update();
    },
    at(orders, x, y, reach = 0) {
      const cards = orders.flatMap((order) => ({ order, card: find(order)! })).filter(({ card }) => card);
      for (const { card } of cards) card.updateWorldMatrix(true, false); // It may have moved since the last frame.
      raycaster.setFromCamera(new Vector2((x / picture.width) * 2 - 1, 1 - (y / picture.height) * 2), camera);
      const hit = raycaster.intersectObjects(cards.map(({ card }) => card), false)[0]?.object;
      if (hit) return cards.find(({ card }) => card === hit)!.order;

      const point = new Vector2(x, y);
      const onPage = (card: Mesh, across: number, up: number): Vector2 => {
        const seen = card.localToWorld(new Vector3((across * CARD.width) / 2, (up * CARD.height) / 2, 0)).project(camera);
        return new Vector2(((seen.x + 1) / 2) * picture.width, ((1 - seen.y) / 2) * picture.height);
      };
      const near = cards.flatMap(({ order, card }) => {
        const corners = [-1, 1].flatMap((across) => [-1, 1].map((up) => onPage(card, across, up)));
        const inReach = reach > 0 && new Box2().setFromPoints(corners).distanceToPoint(point) <= reach;
        return inReach ? { order, distance: onPage(card, 0, 0).distanceTo(point) } : [];
      });
      return near.sort((a, b) => a.distance - b.distance)[0]?.order;
    },
  };
}
