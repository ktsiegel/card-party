// Dragging one of your cards onto the stacks to play it, or onto the discards to discard it. index.html has the elements
// that show where to drop it, and style.css their style.

import type { CardOrder } from '@hanabi-live/game';
import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { CardMoves } from './card-actions.ts';
import type { Connection } from './connection.ts';
import { CARD } from './scene/cards.ts';
import type { Hands } from './scene/hands.ts';
import type { GameScene } from './scene/scene.ts';
import { playArea } from './scene/table-pieces.ts';
import type { Point, TableView } from './scene/table-view.ts';

/** A press that moves less than this, in CSS pixels, is still a click or a tap. For fingers as in pinch-zoom.ts. */
const [CLICK, TAP] = [5, 10];
/** How far up a card must have come before you can play it, in its own heights and in CSS pixels. The stacks are close to your hand. */
const [RISE, LEAST_RISE] = [0.5, 24];
/** How far above a finger the card is, in CSS pixels, so that you see it. */
const ABOVE = 45;
/** How far in front of the camera a held card is, as a share of how far it was, so that it passes in front of the others. */
const CLOSER = 0.88;
/** How much further than the stacks and the discards you can drop a card, in CSS pixels, and the least height for the discards. */
const [AROUND, LEAST] = [16, 110];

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
  /** How far in front of the camera it is, and how high on the page. */
  depth: number;
  height: number;
  /** It has moved enough. */
  begun: boolean;
}

const inside = ({ x, y }: Point, { left, top, right, bottom }: Box): boolean => x > left && x < right && y > top && y < bottom;

/**
 * Lets you drag your cards while `moves` lets you play or discard. Dropped anywhere else, a card goes back to your hand,
 * as it does on Escape or when a second finger comes down. The rest of the page sees nothing of a drag, and no click after it.
 */
export function showCardDrag(
  connection: Pick<Connection, 'view'>,
  { camera, onFrame }: Pick<GameScene, 'camera' | 'onFrame'>,
  hands: Pick<Hands, 'find' | 'carry'>,
  table: Pick<TableView, 'layout'>,
  canvas: HTMLElement,
  moves: CardMoves,
  { discards, ...signs }: { discards: HTMLElement; play: HTMLElement; discard: HTMLElement },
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
  const middleOf = ({ from, to, middle, touch, begun }: Drag): Point => ({
    x: middle.x + to.x - from.x,
    y: middle.y + to.y - from.y - (touch && begun ? ABOVE : 0),
  });

  function places(): Record<Move, Box> {
    const corners = playArea(table.layout, connection.view().game!.variant).map(onPage);
    const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
    const panel = discards.getBoundingClientRect();
    return {
      play: { left: Math.min(...xs) - AROUND, right: Math.max(...xs) + AROUND, top: Math.min(...ys) - AROUND, bottom: Math.max(...ys) },
      discard: { left: panel.left - AROUND, right: panel.right + AROUND, top: panel.top - AROUND, bottom: Math.max(panel.bottom + AROUND, panel.top + LEAST) },
    };
  }

  /** What letting go would do. */
  function aim(held: Drag, { play, discard }: Record<Move, Box>): Move | undefined {
    const at = middleOf(held);
    // In a corner of the page, the finger or the mouse can be there before the card.
    if (inside(at, discard) || inside(held.to, discard)) return 'discard';
    if (held.from.y - held.to.y < Math.max(held.height * RISE, LEAST_RISE)) return undefined;
    // Its lower half on the stacks is enough.
    const near = { ...play, top: play.top - held.height / 2 };
    return inside(at, near) || inside(held.to, near) ? 'play' : undefined;
  }

  function showSigns(): void {
    const now = drag?.begun ? places() : undefined;
    const over = now && aim(drag!, now);
    for (const move of ['play', 'discard'] as const) {
      const sign = signs[move];
      sign.hidden = !now;
      if (!now) continue;
      const { left, top, right, bottom } = now[move];
      sign.style.translate = `${left}px ${top}px`;
      sign.style.width = `${right - left}px`;
      sign.style.height = `${bottom - top}px`;
      const refusal = move === 'discard' ? moves.refusal : '';
      sign.classList.toggle('refused', !!refusal);
      sign.classList.toggle('over', over === move && !refusal);
      const text = refusal || (over === move ? `Let go to ${move}` : move === 'play' ? 'Play' : 'Discard');
      const label = sign.querySelector('b')!;
      if (label.textContent !== text) label.textContent = text;
    }
    discards.classList.toggle('under', over === 'discard');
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
    const edge = (up: number) => onPage(card.localToWorld(new Vector3(0, (CARD.height / 2) * up, 0))).y;
    const depth = place.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3()));
    drag = { order, pointer: pointerId, touch, from: { x, y }, to: { x, y }, middle: onPage(place), depth, height: edge(-1) - edge(1), begun: false };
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
    const move = begun ? aim(drag, places()) : undefined;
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
    if (!drag?.begun) return;
    const card = hands.find(drag.order);
    if (!card || !moves.can(drag.order)) return end(true);
    // Upright, with its back to you as in your hand.
    const { x, y } = middleOf(drag);
    const ray = new Vector3((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2, 0.5).unproject(camera).sub(camera.position);
    const ahead = ray.dot(camera.getWorldDirection(new Vector3()));
    const place = ray.multiplyScalar((drag.depth * CLOSER) / ahead).add(camera.position);
    const pace = still ? 1 : 1 - Math.exp(-25 * delta);
    const turn = card.quaternion.clone().slerp(camera.quaternion.clone().multiply(turned), pace);
    hands.carry(drag.order, new Matrix4().compose(card.position.clone().lerp(place, pace), turn, card.scale));
    showSigns(); // The panels can change, and the camera drifts.
  });
}
