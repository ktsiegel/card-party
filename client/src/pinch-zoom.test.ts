import { beforeEach, expect, test, vi } from 'vitest';
import { makePinchZoom } from './pinch-zoom.ts';
import type { Frame } from './scene/setting.ts';

/** The little of an element that is used here. */
class FakeElement {
  hidden = true;
  readonly classList = { toggle: vi.fn() };
  private readonly listeners: { type: string; listener: (event: object) => void }[] = [];
  addEventListener(type: string, listener: (event: object) => void, { capture = false } = {}) {
    this.listeners[capture ? 'unshift' : 'push']({ type, listener });
  }
  send(type: string, event = {}) {
    let stopped = false;
    const stopImmediatePropagation = () => (stopped = true);
    for (const added of this.listeners) if (added.type === type && !stopped) added.listener({ ...event, stopImmediatePropagation });
  }
}

const phone = { matches: true };
let canvas: FakeElement;
let button: FakeElement;
let hint: FakeElement;
let page: FakeElement & { scale: number };
let table: { zoom: number; look: ReturnType<typeof vi.fn> };
/** Another part's listener, which was there first. */
const onClick = vi.fn();
let frame: (still?: boolean) => boolean | void;
const make = () => {
  [canvas, button, hint] = [new FakeElement(), new FakeElement(), new FakeElement()];
  canvas.addEventListener('click', onClick);
  table = { zoom: 1, look: vi.fn((factor: number) => (table.zoom = Math.min(4, Math.max(1, table.zoom * factor)))) };
  const onFrame = (step: (frame: Frame) => boolean | void) => {
    frame = (still = false) => step({ delta: 1 / 60, still, viewport: { width: 400, height: 800 } } as Frame);
  };
  return makePinchZoom({ onFrame }, table as never, canvas as never, button as never, hint as never);
};
const touch = (type: string, pointerId: number, clientX = 0, clientY = 0, pointerType = 'touch') =>
  canvas.send(`pointer${type}`, { pointerId, clientX, clientY, pointerType, isPrimary: pointerId === 1 });
/** Whether a click gets through to the rest of the page. */
const clicks = () => {
  onClick.mockClear();
  canvas.send('click');
  return onClick.mock.calls.length > 0;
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
  touch('move', 1, 300, 100, 'mouse');
  expect(table.look).not.toHaveBeenCalled();
  // As it can be after a reload.
  page.scale = 2;
  make();
  expect(canvas.classList.toggle).toHaveBeenLastCalledWith('page-zoomed', true);
  touch('down', 1, 100, 100);
  touch('move', 1, 200, 100);
  touch('move', 1, 300, 100);
  expect(table.look).not.toHaveBeenCalled();
  page.scale = 1;
  page.send('resize');
  expect(canvas.classList.toggle).toHaveBeenLastCalledWith('page-zoomed', false);
});

test('the button glides back to the whole table, or goes at once with reduced motion', () => {
  table.zoom = 3;
  button.send('click');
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

test('a tap does not stop the way back, but a drag or a second finger does', () => {
  const stopsAfter = (touches: () => void) => {
    table.zoom = 3;
    button.send('click');
    touches();
    frame(true);
    return table.zoom > 1;
  };
  expect(stopsAfter(() => (touch('down', 1), touch('up', 1)))).toBe(false);
  expect(stopsAfter(() => (touch('down', 1), touch('move', 1, 50)))).toBe(true);
  expect(stopsAfter(() => (touch('down', 1), touch('down', 2)))).toBe(true);
});

test('a finger that was never lifted is forgotten at the next first touch', () => {
  touch('down', 1, 100, 100);
  touch('down', 2, 200, 100);
  touch('down', 1, 100, 100);
  touch('move', 1, 120, 100);
  touch('move', 1, 130, 100);
  expect(table.look.mock.calls).toEqual([[1, { x: 120, y: 100 }, { x: 130, y: 100 }]]);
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

test('frames come smoothly while fingers look around, and on the way back', () => {
  expect(frame()).toBe(false);
  touch('down', 1, 100, 100);
  expect(frame()).toBe(false); // Perhaps only a tap.
  touch('down', 2, 200, 100);
  touch('move', 2, 300, 100);
  expect(frame()).toBe(true);
  touch('up', 1);
  touch('up', 2);
  expect(frame()).toBe(false);
  button.send('click');
  expect(frame()).toBe(true);
});
