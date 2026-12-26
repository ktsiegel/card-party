import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { View } from './connection.ts';
import { RETRY, showUpdateBanner } from './update-banner.ts';

const page = (build: string) => new Response(`<head><meta charset="utf-8" /><meta name="build" content="${build}">`);
const fetch = vi.fn();
const reload = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetch.mockReset().mockImplementation(async () => page('one')));
  vi.stubGlobal('location', { reload: reload.mockReset() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(current: string | undefined = 'one') {
  const button = () => {
    let click = () => {};
    return { addEventListener: (_: string, listener: () => void) => (click = listener), click: () => click() };
  };
  const text = { textContent: '' };
  const [refresh, dismiss] = [button(), button()];
  const banner = { hidden: true, addEventListener() {}, querySelector: (selector: string) => ({ p: text, '.refresh': refresh, '.dismiss': dismiss })[selector] };
  let status: View['status'] = 'connecting';
  let listener = () => {};
  showUpdateBanner({ view: () => ({ status }), subscribe: (l) => ((listener = l), () => {}) }, banner as never, current);
  const become = async (next: View['status']) => {
    status = next;
    listener();
    await vi.advanceTimersByTimeAsync(0);
  };
  const reconnect = async () => {
    await become('connecting');
    await become('connected');
  };
  return { banner, text, refresh, dismiss, become, reconnect };
}

test('it shows once the server comes back with another page, and refreshes', async () => {
  const { banner, text, refresh, become, reconnect } = open();
  await become('connected');
  await become('connected'); // Any other message.
  expect([banner.hidden, fetch.mock.calls.length]).toEqual([true, 1]);
  await reconnect(); // The connection dropped, or only the server changed.
  expect([banner.hidden, text.textContent]).toEqual([true, '']);
  fetch.mockImplementation(async () => page('two'));
  await reconnect();
  expect([banner.hidden, text.textContent]).toEqual([false, 'Refresh to get new changes.']);
  await become('connecting');
  expect(banner.hidden).toBe(false);
  refresh.click();
  expect(reload).toHaveBeenCalledOnce();
});

test('once dismissed, it only comes back for the next update', async () => {
  fetch.mockImplementation(async () => page('two'));
  const { banner, dismiss, reconnect } = open();
  await reconnect();
  dismiss.click();
  expect(banner.hidden).toBe(true);
  await reconnect();
  expect(banner.hidden).toBe(true);
  fetch.mockImplementation(async () => page('three'));
  await reconnect();
  expect(banner.hidden).toBe(false);
});

test('it asks again if no page came', async () => {
  fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(page('two'));
  const { banner, become } = open();
  await become('connected');
  await vi.advanceTimersByTimeAsync(RETRY);
  expect([banner.hidden, fetch.mock.calls.length]).toEqual([true, 2]);
  await vi.advanceTimersByTimeAsync(RETRY);
  expect([banner.hidden, fetch.mock.calls.length]).toEqual([false, 3]);
  await vi.advanceTimersByTimeAsync(RETRY * 3);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('it leaves it to the start screen once the page has stopped, and never looks without a build', async () => {
  fetch.mockImplementation(async () => page('two'));
  const { banner, become } = open();
  await become('connected');
  await become('outdated');
  expect(banner.hidden).toBe(true);
  fetch.mockClear();
  await open('').reconnect();
  expect(fetch).not.toHaveBeenCalled();
});
