import { beforeEach, expect, test, vi } from 'vitest';
import type { Connection } from './connection.ts';

function part(parts: Record<string, object> = {}, inputs: object[] = []) {
  const listeners: Record<string, ((event: object) => void)[]> = {};
  return {
    hidden: false,
    showModal: vi.fn(),
    close: vi.fn(),
    querySelector: (selector: string) => parts[selector],
    querySelectorAll: () => inputs,
    addEventListener: (type: string, listener: (event: object) => void) => (listeners[type] ??= []).push(listener),
    fire: (type: string) => listeners[type]!.forEach((listener) => listener({ stopPropagation() {} })),
  };
}

let saved: Record<string, string>;
beforeEach(() => {
  vi.resetModules(); // As after a reload.
  saved = {};
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => (saved[key] = value) });
});

async function open() {
  const { showOptions } = await import('./options.ts');
  const angle = await import('./viewing-angle.ts');
  const [high, low] = ['high', 'low'].map((value) => Object.assign(part(), { value, checked: false })) as [any, any];
  const close = part();
  const background = Object.assign(part(), { checked: false });
  const dialog = part({ '.close': close, 'input[name="background"]': background }, [high, low]);
  const sounds = { background: () => true, setBackground: vi.fn() };
  const buttons = { start: part(), game: part() };
  let view: object = {};
  let update = () => {};
  const connection = { view: () => view, subscribe: (listener: () => void) => (update = listener) } as unknown as Connection;
  showOptions(connection, sounds, buttons as unknown as Parameters<typeof showOptions>[2], dialog as unknown as HTMLDialogElement);
  const play = () => {
    view = { game: {} };
    update();
  };
  return { ...angle, high, low, background, sounds, close, dialog, buttons, play };
}

test('the viewing angle changes at once, and is remembered', async () => {
  const { high, low, close, dialog, buttons, play, viewingAngle, onViewingAngle } = await open();
  expect([buttons.start.hidden, buttons.game.hidden]).toEqual([false, true]);
  play();
  expect([buttons.start.hidden, buttons.game.hidden]).toEqual([true, false]);
  buttons.game.fire('click');
  expect(dialog.showModal).toHaveBeenCalledOnce();
  expect([high.checked, low.checked]).toEqual([true, false]);
  const changed = vi.fn();
  onViewingAngle(changed);
  low.fire('change');
  expect(viewingAngle()).toBe('low');
  expect(changed).toHaveBeenCalledOnce();
  close.fire('click');
  expect(dialog.close).toHaveBeenCalledOnce();

  vi.resetModules();
  const after = await open();
  after.buttons.start.fire('click');
  expect([after.high.checked, after.low.checked]).toEqual([false, true]);
});

test('the background sound can be turned off and on', async () => {
  const { background, sounds, buttons } = await open();
  buttons.start.fire('click');
  expect(background.checked).toBe(true);
  for (const on of [false, true]) {
    background.checked = on;
    background.fire('change');
    expect(sounds.setBackground).toHaveBeenLastCalledWith(on);
  }
});

test('works for this visit where storage is blocked', async () => {
  const fail = () => {
    throw new Error('blocked');
  };
  vi.stubGlobal('localStorage', { getItem: fail, setItem: fail });
  const { low, viewingAngle } = await open();
  expect(viewingAngle()).toBe('high');
  low.fire('change');
  expect(viewingAngle()).toBe('low');
});
