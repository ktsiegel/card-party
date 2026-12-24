import { afterEach, expect, test, vi } from 'vitest';
import { stopPullToRefresh } from './pull-to-refresh.ts';

afterEach(() => vi.unstubAllGlobals());

test('stops a pull at the top, and leaves scrolling and zooming alone', () => {
  const page = new EventTarget();
  const viewport = { scale: 1 };
  vi.stubGlobal('document', page);
  vi.stubGlobal('visualViewport', viewport);
  stopPullToRefresh();
  /** Whether the browser is kept from handling a finger that moves this far. */
  const stopped = (x: number, y: number, { scrollTop = 0, fingers = 1 } = {}) => {
    const send = (type: string, clientX: number, clientY: number) => {
      const event = new Event(type, { cancelable: true });
      const target = { scrollTop: 0, parentElement: { scrollTop, parentElement: null } };
      Object.defineProperties(event, { touches: { value: Array(fingers).fill({ clientX, clientY }) }, target: { value: target } });
      page.dispatchEvent(event);
      return event.defaultPrevented;
    };
    send('touchstart', 100, 100);
    return send('touchmove', 100 + x, 100 + y);
  };
  expect(stopped(2, 20)).toBe(true);
  expect(stopped(0, 2)).toBe(false); // A tap.
  expect(stopped(2, -20)).toBe(false);
  expect(stopped(20, 2)).toBe(false);
  expect(stopped(2, 20, { scrollTop: 50 })).toBe(false);
  expect(stopped(2, 20, { fingers: 2 })).toBe(false);
  viewport.scale = 2;
  expect(stopped(2, 20)).toBe(false);
});
