import { Mesh, PerspectiveCamera } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { showCardNotes } from './card-notes.ts';

vi.mock('./clues.ts', () => ({ cardNames: () => new Map([[1, 'Your card 1'], [2, 'Your card 2']]) }));

function part(parts: Record<string, object> = {}) {
  const listeners: Record<string, ((event: object) => void)[]> = {};
  return {
    hidden: false, textContent: '', value: '', clientWidth: 1000, clientHeight: 800, offsetWidth: 200, offsetHeight: 40,
    style: { translate: '', setProperty() {} },
    focus: vi.fn(), showModal: vi.fn(), close: vi.fn(), requestSubmit: vi.fn(),
    querySelector: (selector: string) => parts[selector],
    addEventListener: (type: string, listener: (event: object) => void) => (listeners[type] ??= []).push(listener),
    fire: (type: string, more = {}) => listeners[type]!.forEach((listener) => listener({ preventDefault() {}, stopPropagation() {}, ...more })),
  };
}

function setUp() {
  const [text, button, title, field, form, cancel] = [part(), part(), part(), part(), part(), part()];
  const popover = part({ p: text, button });
  const dialog = part({ h2: title, textarea: field, form, '.close': cancel });
  form.requestSubmit.mockImplementation(() => form.fire('submit'));
  const cards = new Map([1, 2, 3].map((order) => [order, new Mesh()]));
  for (const card of cards.values()) card.position.set(0, 0, -5);
  const written = new Map<number, string>();
  const listeners: (() => void)[] = [];
  const notes = {
    of: (order: number) => written.get(order) ?? '',
    write: (order: number, note: string) => (written.set(order, note), listeners.forEach((listener) => listener())),
    subscribe: (listener: () => void) => void listeners.push(listener),
  };
  const newGame = (watching = false) => ({ game: { metadata: {}, seat: 1, watching, state: { hands: [[3], [1, 2]] } } });
  let view: object = newGame();
  let [update, step] = [() => {}, () => {}];
  const connection = { view: () => view, subscribe: (listener: () => void) => (update = listener) };
  const scene = { camera: new PerspectiveCamera(), onFrame: (next: () => void) => (step = next) };
  const { show } = showCardNotes(connection as never, scene as never, { find: (order) => cards.get(order) }, notes, part() as never, popover as never, dialog as never);
  return {
    text, button, title, field, form, cancel, popover, dialog, cards, written, show,
    write: (order: number) => (show(order, true), button.fire('click')),
    step: () => step(),
    restart: (watching?: boolean) => ((view = newGame(watching)), update()),
  };
}

test('a note shows above its card, and a picked card has a button to write one', () => {
  const { popover, text, button, written, show, cards, step } = setUp();
  show(1, false);
  expect(popover.hidden).toBe(true);
  show(1, true);
  expect([popover.hidden, text.hidden, button.hidden, button.textContent]).toEqual([false, true, false, 'Add a note']);
  written.set(1, 'red or green');
  show(1, false);
  expect([popover.hidden, text.textContent, button.hidden]).toEqual([false, 'red or green', true]);
  show(1, true);
  expect(button.textContent).toBe('Edit');

  const [left, top] = popover.style.translate.split(' ').map(parseFloat) as [number, number];
  expect(left).toBeCloseTo(400);
  expect(top + 40).toBeLessThan(400);
  // At the edge of the window.
  cards.get(1)!.position.x = -50;
  step();
  expect(parseFloat(popover.style.translate)).toBe(8);

  cards.delete(1); // Played.
  step();
  expect(popover.hidden).toBe(true);
  show(undefined, false);
  expect(popover.hidden).toBe(true);
});

test('only your own cards have notes, and none while you watch', () => {
  const { popover, written, show, restart } = setUp();
  written.set(3, 'she knows');
  show(3, true);
  expect(popover.hidden).toBe(true);
  show(1, true);
  expect(popover.hidden).toBe(false);
  restart(true);
  show(1, true);
  expect(popover.hidden).toBe(true);
});

test('the pop-up saves with its button or Enter, and not with Cancel', () => {
  const { title, field, form, cancel, dialog, written, write, button, text } = setUp();
  write(3); // Someone else's.
  expect(dialog.showModal).not.toHaveBeenCalled();
  write(2);
  expect(title.textContent).toBe('Your card 2');
  field.value = ' a red one ';
  form.fire('submit');
  expect(written.get(2)).toBe('a red one');

  write(1);
  expect([title.textContent, field.value]).toEqual(['Your card 1', '']);
  field.value = 'not 5';
  field.fire('keydown', { key: 'Enter', shiftKey: true });
  field.fire('keydown', { key: 'Enter', isComposing: true });
  expect(written.has(1)).toBe(false);
  field.fire('keydown', { key: 'Enter' });
  expect([written.get(1), text.textContent]).toEqual(['not 5', 'not 5']);

  button.fire('click');
  expect(field.value).toBe('not 5');
  field.value = 'something else';
  dialog.close.mockClear();
  cancel.fire('click');
  expect([written.get(1), dialog.close.mock.calls.length]).toEqual(['not 5', 1]);
});

test('the pop-up closes when another game starts', () => {
  const { dialog, write, restart } = setUp();
  write(1);
  dialog.close.mockClear();
  restart();
  expect(dialog.close).toHaveBeenCalledOnce();
});
