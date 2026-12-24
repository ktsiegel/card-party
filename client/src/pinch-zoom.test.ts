import { beforeEach, expect, test, vi } from 'vitest';
import { makePinchZoom } from './pinch-zoom.ts';
import type { Frame } from './scene/setting.ts';

/** The little of an element that is used here. */
class FakeElement {
  hidden = true;
  readonly classList = { toggle: vi.fn() };
  readonly listeners = new Map<string, (event: object) => void>();
  addEventListener(type: string, listener: (event: object) => void) {
    this.listeners.set(type, listener);
  }
}

const phone = { matches: true };
let canvas: FakeElement;
let button: FakeElement;
let hint: FakeElement;
let page: FakeElement & { scale: number };
let table: { zoom: number; look: ReturnType<typeof vi.fn> };
let frame: (still?: boolean) => void;
const make = () => {
  [canvas, button, hint] = [new FakeElement(), new FakeElement(), new FakeElement()];
  table = { zoom: 1, look: vi.fn((factor: number) => (table.zoom = Math.min(4, Math.max(1, table.zoom * factor)))) };
  const onFrame = (step: (frame: Frame) => void) => {
    frame = (still = false) => step({ delta: 1 / 60, still, viewport: { width: 400, height: 800 } } as Frame);
  };
  return makePinchZoom({ onFrame }, table as never, canvas as never, button as never, hint as never);
};
const touch = (type: string, pointerId: number, clientX = 0, clientY = 0, pointerType = 'touch') =>
  canvas.listeners.get(`pointer${type}`)!({ pointerId, clientX, clientY, pointerType, isPrimary: pointerId === 1 });
/** Whether a click gets through to the rest of the page. */
const clicks = () => {
  const stopImmediatePropagation = vi.fn();
  canvas.listeners.get('click')!({ stopImmediatePropagation });
  return !stopImmediatePropagation.mock.calls.length;
};

beforeEach(() => {
  vi.useFakeTimers();
  page = Object.assign(new FakeElement(), { scale: 1 });
  vi.stubGlobal('visualViewport', page);
  vi.stubGlobal('matchMedia', () => phone);
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  phone.matches = true;
  make();
});

test('two fingers zoom around the point between them, and the one that stays looks around from where it is', () => {
  touch('down', 1, 100, 100);
  touch('down', 2, 200, 100);
  touch('move', 2, 300, 100);
  expect(table.look).toHaveBeenLastCalledWith(2, { x: 150, y: 100 }, { x: 200, y: 100 });
  frame();
  expect(button.hidden).toBe(false);
  touch('up', 1, 100, 100);
  expect(table.look).toHaveBeenCalledTimes(1);
  touch('move', 2, 310, 105);
  expect(table.look).toHaveBeenLastCalledWith(1, { x: 300, y: 100 }, { x: 310, y: 105 });
  touch('up', 2);
  expect(clicks()).toBe(false);
});

test('a tap gets through at once, also from a finger that trembles, but a drag is no tap', () => {
  touch('down', 1, 100, 100);
  touch('move', 1, 105, 104);
  touch('up', 1);
  expect(clicks()).toBe(true);
  expect(table.look).not.toHaveBeenCalled();
  touch('down', 1, 100, 100);
  touch('move', 1, 120, 100);
  touch('move', 1, 125, 100);
  touch('cancel', 1);
  expect(table.look.mock.calls).toEqual([[1, { x: 120, y: 100 }, { x: 125, y: 100 }]]);
  expect(clicks()).toBe(false);
  // Nor does it stop a mouse.
  touch('down', 1, 0, 0, 'mouse');
  expect(clicks()).toBe(true);
});

test('a mouse does nothing, and nor do fingers while the page itself is zoomed in', () => {
  touch('down', 1, 100, 100, 'mouse');
  touch('move', 1, 200, 100, 'mouse');
  page.scale = 2;
  page.listeners.get('resize')!({});
  expect(canvas.classList.toggle).toHaveBeenLastCalledWith('page-zoomed', true);
  touch('down', 1, 100, 100);
  touch('move', 1, 200, 100);
  expect(table.look).not.toHaveBeenCalled();
});

test('the button glides back to the whole table, or goes at once with reduced motion', () => {
  table.zoom = 3;
  button.listeners.get('click')!({});
  frame();
  expect(table.zoom).toBeLessThan(3);
  expect(table.zoom).toBeGreaterThan(2);
  frame(true);
  expect(table.zoom).toBe(1);
  expect(button.hidden).toBe(true);
  table.look.mockClear();
  frame();
  expect(table.look).not.toHaveBeenCalled();
});

test('letting go near the whole table goes back to it', () => {
  for (const [zoom, back] of [[1.05, true], [1.5, false]] as const) {
    table.zoom = zoom;
    touch('down', 1);
    touch('up', 1);
    frame(true);
    expect(table.zoom === 1).toBe(back);
  }
});

test('the hint shows once, only on a phone or tablet, until a pinch or for a while', () => {
  phone.matches = false;
  make().showHint();
  expect(hint.hidden).toBe(true);
  phone.matches = true;
  make().showHint();
  expect(hint.hidden).toBe(false);
  vi.runAllTimers();
  expect(hint.hidden).toBe(true);
  make().showHint();
  expect(hint.hidden).toBe(true);

  vi.stubGlobal('localStorage', undefined); // Blocked.
  make().showHint();
  expect(hint.hidden).toBe(false);
  touch('down', 1);
  touch('down', 2);
  expect(hint.hidden).toBe(true);
});
