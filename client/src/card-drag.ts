// Dragging one of your cards onto the stacks, or the bare table behind them, to play it, or onto the discards to discard
// it. Both get a dotted line meanwhile: the stacks from drop-mark.ts, and the discards from style.css.

import type { CardOrder } from '@hanabi-live/game';
import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { CardMoves } from './card-actions.ts';
import type { Connection } from './connection.ts';
import { CARD } from './scene/cards.ts';
import { type DropMark, playArea } from './scene/drop-mark.ts';
import type { Hands } from './scene/hands.ts';
import type { GameScene } from './scene/scene.ts';
import type { Point, TableView } from './scene/table-view.ts';

/** A press that moves less than this, in CSS pixels, is still a click or a tap. For fingers as in pinch-zoom.ts. */
const [CLICK, TAP] = [5, 10];
/**
 * How far above a finger the card is, in CSS pixels, so that you see it. It only gets there as the finger goes up, or a
 * card held over your hand would be on the stacks already.
 */
const ABOVE = 45;
/** How far in front of the camera a held card is, as a share of how far it was, so that it passes in front of the others. */
const CLOSER = 0.94;
/** How far up a card must come before it can be on the stacks, in CSS pixels. Over your hand, its top can already reach them. */
const RISE = 12;
type Move = 'play' | 'discard';
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Drag {
  order: CardOrder;
  pointer: number;
  touch: boolean;
  /** Where it was pressed, and where the pointer is now. */
  from: Point;
  to: Point;
  /** Where the middle of the card was. */
  middle: Point;
  /** How far in front of the camera it is. */
  depth: number;
  /** It has moved enough. */
  begun: boolean;
}

const overlap = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Whether a box and a convex shape overlap: from no side can you see a gap between them. */
function touches({ left, top, right, bottom }: Box, shape: Point[]): boolean {
  const box = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
  const sides = shape.map((corner, i) => {
    const next = shape[(i + 1) % shape.length]!;
    return { x: corner.y - next.y, y: next.x - corner.x };
  });
  return [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...sides].every((side) => {
    const [a, b] = [box, shape].map((points) => points.map(({ x, y }) => x * side.x + y * side.y)) as [number[], number[]];
    return Math.min(...a) < Math.max(...b) && Math.min(...b) < Math.max(...a);
  });
}

/**
 * Lets you drag your cards while `moves` lets you play or discard. Dropped where no part of it is
 * on the stacks, the bare table behind them or the discards, a card goes back to your hand,
 * as it does on Escape or when a second finger comes down. The rest of the page sees nothing of a drag, and no click after it.
 */
export function showCardDrag(
  connection: Pick<Connection, 'view'>,
  { camera, onFrame }: Pick<GameScene, 'camera' | 'onFrame'>,
  hands: Pick<Hands, 'find' | 'carry'>,
  table: Pick<TableView, 'layout'>,
  canvas: HTMLElement,
  moves: CardMoves,
  discards: HTMLElement,
  mark: Pick<DropMark, 'show'>,
): void {
  let drag: Drag | undefined;
  /** Dropped, and waiting there for the server's answer. */
  let dropped: CardOrder | undefined;
  /** The last press became a drag, so its click doesn't count. */
  let dragged = false;

  const onPage = (point: Vector3): Point => {
    const { x, y } = point.project(camera);
    return { x: ((x + 1) / 2) * canvas.clientWidth, y: ((1 - y) / 2) * canvas.clientHeight };
  };
  /** The middle of the card on the page. */
  const middleOf = ({ from, to, middle, touch }: Drag): Point => ({
    x: middle.x + to.x - from.x,
    y: middle.y + to.y - from.y - (touch ? Math.min(ABOVE, Math.max(0, from.y - to.y - TAP)) : 0),
  });
  /** All of the card on the page. It faces the camera while you hold it. */
  function boxOf(held: Drag): Box {
    const { x, y } = middleOf(held);
    const scale = ((canvas.clientHeight / 2) * camera.projectionMatrix.elements[5]! * table.layout.card) / (held.depth * CLOSER);
    const [across, up] = [(CARD.width / 2) * scale, (CARD.height / 2) * scale];
    return { left: x - across, right: x + across, top: y - up, bottom: y + up };
  }
  /** The stacks, or the hole, and the bare table behind. */
  const playShape = (): Point[] => playArea(table.layout, connection.view().game!.variant).map(onPage);

  /** What letting go would do. Any part of the card is enough. */
  function aim(held: Drag): Move | undefined {
    const card = boxOf(held);
    if (overlap(card, discards.getBoundingClientRect())) return 'discard';
    const least = boxOf({ ...held, to: held.from }).top - RISE;
    return touches(card, playShape()) && card.top < least ? 'play' : undefined;
  }

  function showSigns(): void {
    const over = drag?.begun ? aim(drag) : undefined;
    mark.show(drag?.begun ? { layout: table.layout, variant: connection.view().game!.variant, over: over === 'play' } : undefined);
    discards.classList.toggle('drop', !!drag?.begun);
    discards.classList.toggle('refused', !!drag?.begun && !!moves.refusal);
    discards.classList.toggle('over', over === 'discard');
  }

  /** Stops, and leaves the card where it is or sends it back to your hand. */
  function end(back: boolean): void {
    if (!drag) return;
    const { begun, order, pointer } = drag;
    drag = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    canvas.style.cursor = '';
    if (begun && back) hands.carry(order);
    showSigns();
  }

  canvas.addEventListener('pointerdown', (event) => {
    const { pointerId, pointerType, isPrimary, button, clientX: x, clientY: y } = event;
    if (!isPrimary) return end(true); // Two fingers zoom.
    end(true);
    dragged = false;
    const touch = pointerType !== 'mouse';
    // Someone who zoomed the page itself in moves it with a finger.
    if (button !== 0 || (touch && canvas.classList.contains('page-zoomed'))) return;
    const order = moves.at(x, y, touch);
    const card = order === undefined ? undefined : hands.find(order);
    if (order === undefined || !card) return;
    const place = card.getWorldPosition(new Vector3());
    const depth = place.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3()));
    drag = { order, pointer: pointerId, touch, from: { x, y }, to: { x, y }, middle: onPage(place), depth, begun: false };
  });

  canvas.addEventListener('pointermove', (event) => {
    const { pointerId, pointerType, clientX: x, clientY: y } = event;
    if (!drag) {
      if (pointerType === 'mouse') canvas.style.cursor = moves.at(x, y, false) === undefined ? '' : 'grab';
      // The finger that was dragging may still be down.
      else if (dragged) event.stopImmediatePropagation();
      return;
    }
    if (pointerId !== drag.pointer) return;
    drag.to = { x, y };
    if (!drag.begun) {
      if (Math.hypot(x - drag.from.x, y - drag.from.y) < (drag.touch ? TAP : CLICK) || !moves.can(drag.order)) return;
      drag.begun = dragged = true;
      canvas.setPointerCapture(pointerId);
      canvas.style.cursor = 'grabbing';
      moves.close();
      // For the rest of the page the mouse is gone, so nothing stays marked under it.
      document.documentElement.dispatchEvent(new PointerEvent('pointerleave'));
    }
    // Neither the camera nor what is under the mouse follows.
    event.stopImmediatePropagation();
    showSigns();
  }, { capture: true });

  canvas.addEventListener('pointerup', ({ pointerId, clientX: x, clientY: y }) => {
    if (pointerId !== drag?.pointer) return;
    drag.to = { x, y };
    const { begun, order } = drag;
    const move = begun ? aim(drag) : undefined;
    const goes = !!move && !(move === 'discard' && moves.refusal) && moves.can(order) && moves.send(move, order);
    if (goes) dropped = order;
    end(!goes);
  });
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, ({ pointerId }) => pointerId === drag?.pointer && end(true));
  }
  // Before anyone else's listener.
  canvas.addEventListener('click', (event) => dragged && event.stopImmediatePropagation(), { capture: true });
  addEventListener('keydown', ({ key }) => key === 'Escape' && end(true));

  const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
  onFrame(({ delta, still }) => {
    // Refused, or lost with the connection. A card that has left your hand is on its way already.
    if (dropped !== undefined && !moves.sending) {
      hands.carry(dropped);
      dropped = undefined;
    }
    if (!drag?.begun) return false;
    const card = hands.find(drag.order);
    if (!card || !moves.can(drag.order)) {
      end(true);
      return false;
    }
    // Upright, with its back to you as in your hand.
    const { x, y } = middleOf(drag);
    const ray = new Vector3((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2, 0.5).unproject(camera).sub(camera.position);
    const ahead = ray.dot(camera.getWorldDirection(new Vector3()));
    const place = ray.multiplyScalar((drag.depth * CLOSER) / ahead).add(camera.position);
    const pace = still ? 1 : 1 - Math.exp(-25 * delta);
    const turn = card.quaternion.clone().slerp(camera.quaternion.clone().multiply(turned), pace);
    hands.carry(drag.order, new Matrix4().compose(card.position.clone().lerp(place, pace), turn, card.scale));
    showSigns(); // The panels can change, and the camera drifts.
    return true;
  });
}
