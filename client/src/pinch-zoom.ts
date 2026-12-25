// Pinching the table on a phone or tablet. index.html has the button and the hint, and style.css their style.

import { useStorage } from './connection.ts';
import type { GameScene } from './scene/scene.ts';
import type { Point, TableView } from './scene/table-view.ts';

const HINTED_KEY = 'hanabi-pinch-hinted';
/** How long the hint shows, in milliseconds, unless someone pinches before. */
const HINT_TIME = 8000;
/** A finger that moves less than this, in CSS pixels, is still tapping. */
const TAP = 10;

export interface PinchZoom {
  /** Says that you can pinch, once on each phone or tablet. Call it when a game starts. */
  showHint(): void;
  /** Goes back to the whole table, as the button does. Call it when someone leaves a game. */
  showWhole(): void;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Two fingers on the canvas zoom, and one looks around. The canvas gets a `click` only for a tap. Only touches
 * count, so a mouse or a trackpad does nothing new.
 */
export function makePinchZoom({ onFrame }: Pick<GameScene, 'onFrame'>, table: TableView, canvas: HTMLElement, button: HTMLElement, hint: HTMLElement): PinchZoom {
  /** Where each finger on the canvas is. */
  const fingers = new Map<number, Point>();
  /** Since the first of them came down, they did more than tap. */
  let moved = false;
  let returning = false;
  const pageZoomed = () => (visualViewport?.scale ?? 1) > 1.01;

  canvas.addEventListener('pointerdown', ({ pointerId, pointerType, isPrimary, clientX, clientY }) => {
    if (isPrimary) {
      fingers.clear();
      moved = false;
    }
    if (pointerType !== 'touch' || pageZoomed()) return;
    fingers.set(pointerId, { x: clientX, y: clientY });
    if (fingers.size > 1) {
      moved = hint.hidden = true;
      returning = false;
    }
  });
  canvas.addEventListener('pointermove', ({ pointerId, clientX, clientY }) => {
    const from = fingers.get(pointerId);
    if (!from) return;
    const to = { x: clientX, y: clientY };
    if (!moved && distance(from, to) < TAP) return;
    const [a, b] = [...fingers.values()];
    fingers.set(pointerId, to);
    // The picture follows from here, without a jump.
    if (!moved) {
      moved = true;
      returning = false;
    } else if (!b) table.look(1, from, to);
    else {
      const [c, d] = [...fingers.values()];
      const middle = (one: Point, other: Point) => ({ x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 });
      table.look(Math.max(1, distance(c!, d!)) / Math.max(1, distance(a!, b)), middle(a!, b), middle(c!, d!));
    }
  });
  const lift = ({ pointerId }: PointerEvent) => fingers.delete(pointerId);
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  // Before anyone else's listener.
  canvas.addEventListener('click', (event) => moved && event.stopImmediatePropagation(), { capture: true });
  const letBrowserZoom = () => canvas.classList.toggle('page-zoomed', pageZoomed());
  letBrowserZoom(); // The page can still be zoomed in after a reload.
  visualViewport?.addEventListener('resize', letBrowserZoom);

  const showWhole = () => {
    returning = true;
  };
  button.addEventListener('click', showWhole);
  onFrame(({ delta, still, viewport }) => {
    if (returning) {
      const middle = { x: viewport.width / 2, y: viewport.height / 2 };
      table.look(still ? 0 : Math.exp(-6 * delta), middle, middle);
    }
    if (table.zoom === 1) returning = false;
    button.hidden = table.zoom === 1;
    return returning || (moved && fingers.size > 0);
  });

  return {
    showHint() {
      if (!matchMedia('(pointer: coarse)').matches || useStorage((storage) => storage.getItem(HINTED_KEY))) return;
      useStorage((storage) => storage.setItem(HINTED_KEY, 'yes'));
      hint.hidden = false;
      setTimeout(() => (hint.hidden = true), HINT_TIME);
    },
    showWhole,
  };
}
