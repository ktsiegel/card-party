import { beforeEach, expect, test, vi } from 'vitest';
import type { Connection } from './connection.ts';
import { showFeedback } from './feedback.ts';

function part(parts: Record<string, object> = {}) {
  const listeners: Record<string, ((event: object) => void)[]> = {};
  return {
    hidden: false,
    textContent: '',
    value: '',
    focus: vi.fn(),
    showModal: vi.fn(),
    close: vi.fn(),
    querySelector: (selector: string) => parts[selector],
    querySelectorAll: () => [],
    addEventListener: (type: string, listener: (event: object) => void) => (listeners[type] ??= []).push(listener),
    fire: (type: string) => listeners[type]!.forEach((listener) => listener({ preventDefault() {}, stopPropagation() {} })),
  };
}

const fetch = vi.fn();
let view: object;
let update: () => void;
let page: ReturnType<typeof open>;

function open() {
  const [form, text, note, done] = [part(), part(), part(), part({ button: part() })];
  const buttons = { start: part(), game: part() };
  const dialog = part({ form, textarea: text, '#feedback-note': note, '#feedback-done': done });
  const connection = { view: () => view, subscribe: (listener: () => void) => (update = listener) } as unknown as Connection;
  showFeedback(connection, buttons as unknown as Parameters<typeof showFeedback>[1], dialog as unknown as HTMLDialogElement);
  return { form, text, note, done, buttons, dialog };
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetch.mockReset());
  vi.stubGlobal('navigator', { userAgent: 'Phone' });
  vi.stubGlobal('localStorage', { getItem: () => 'Katherine' });
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  view = {};
  page = open();
});

test('sends the text with the name, variant and device, and thanks the player', async () => {
  expect([page.buttons.start.hidden, page.buttons.game.hidden]).toEqual([false, true]);
  view = { game: { seat: 1, players: ['Ana', 'Ben'], variant: { name: 'Rainbow' } } };
  update();
  expect([page.buttons.start.hidden, page.buttons.game.hidden]).toEqual([true, false]);
  page.buttons.game.fire('click');
  expect(page.dialog.showModal).toHaveBeenCalledOnce();
  page.text.value = 'Nice!';
  fetch.mockResolvedValue({ ok: true, status: 204 });
  page.form.fire('submit');
  page.form.fire('submit'); // An impatient second press.
  await vi.waitFor(() => expect(page.done.hidden).toBe(false));
  expect(fetch).toHaveBeenCalledOnce();
  const [url, { body }] = fetch.mock.calls[0]!;
  expect(url).toBe('/feedback/entries');
  expect(JSON.parse(body)).toEqual({ text: 'Nice!', player: 'Ben', variant: 'Rainbow', device: 'Phone, 390×844' });
  expect([page.form.hidden, page.text.value]).toEqual([true, '']);
});

test.each([[{}, ''], [{ game: { seat: 0, watching: true, players: ['Ana'], variant: { name: 'Rainbow' } } }, 'Rainbow']])('before a game, or while watching, sends the name that the browser remembers', async (now, variant) => {
  view = now;
  page.text.value = 'Hello';
  fetch.mockResolvedValue({ ok: true, status: 204 });
  page.form.fire('submit');
  await vi.waitFor(() => expect(page.done.hidden).toBe(false));
  expect(JSON.parse(fetch.mock.calls[0]![1].body)).toMatchObject({ player: 'Katherine', variant });
});

test('keeps the text if it could not be sent, and says why', async () => {
  page.text.value = ' \n';
  page.form.fire('submit');
  expect(page.note.textContent).toMatch('Write something');
  expect(fetch).not.toHaveBeenCalled();
  page.text.value = 'Hello';
  for (const [answer, problem] of [
    [async () => ({ ok: false, status: 429 }), 'Wait a minute'],
    [async () => ({ ok: false, status: 500 }), 'later'],
    [() => Promise.reject(new TypeError()), 'internet connection'],
  ] as const) {
    fetch.mockImplementation(answer);
    page.form.fire('submit');
    await vi.waitFor(() => expect(page.note.textContent).toMatch(problem));
    expect([page.text.value, page.form.hidden]).toEqual(['Hello', false]);
  }
});
