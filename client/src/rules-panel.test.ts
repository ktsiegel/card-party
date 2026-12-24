import { getVariantByRecipe } from '@hanabi-live/game';
import { expect, test, vi } from 'vitest';
import '../../vendor/hanabi-live/packages/game/test/testVariants.ts'; // Adds the variants.
import type { Connection } from './connection.ts';
import { showRules } from './rules-panel.ts';

test('shows the rules of the variant being played, and closes when the game is left', () => {
  const make = () => ({ hidden: true, textContent: '', scrollTop: 0, children: [] as unknown[], append(...parts: string[]) { this.textContent = parts.join(''); }, replaceChildren(...parts: { textContent: string }[]) { this.textContent = parts.map((part) => part.textContent).join('\n'); }, listeners: [] as ((event: object) => void)[], addEventListener(type: string, listener: () => void) { if (type === 'click') this.listeners.push(listener); } });
  vi.stubGlobal('document', { createElement: make });
  const [name, title, text, close] = [make(), make(), make(), make()];
  const button = { ...make(), querySelector: () => name };
  const parts: Record<string, object> = { h2: title, '#how-text': text, button: close };
  const dialog = { ...make(), showModal: vi.fn(), close: vi.fn(), querySelector: (selector: string) => parts[selector] };
  let view: object = {};
  let update = () => {};
  const connection = { view: () => view, subscribe: (listener: () => void) => (update = listener) } as unknown as Connection;
  showRules(connection, button as unknown as HTMLElement, dialog as unknown as HTMLDialogElement);
  expect(button.hidden).toBe(true);

  for (const [recipe, rule] of [['r-y-g-b-p', 'five suits'], ['r-y-g-b-p_sudoku', 'any number that no other suit started with']] as const) {
    dialog.close.mockClear();
    view = { game: { variant: getVariantByRecipe(recipe) } };
    update();
    expect(button.hidden).toBe(false);
    expect(name.textContent).toBe(title.textContent);
    expect(text.textContent).toMatch(rule);
    expect(text.textContent.indexOf(rule)).toBeLessThan(text.textContent.indexOf('How Hanabi works'));
    expect(dialog.close).not.toHaveBeenCalled(); // Someone may be reading while others play.
  }
  text.scrollTop = 90;
  const stopPropagation = vi.fn();
  for (const listener of button.listeners) listener({ stopPropagation });
  expect([dialog.showModal.mock.calls.length, text.scrollTop, stopPropagation.mock.calls.length]).toEqual([1, 0, 1]);
  for (const listener of close.listeners) listener({});
  expect(dialog.close).toHaveBeenCalledOnce();

  dialog.close.mockClear();
  view = {};
  update();
  expect([button.hidden, dialog.close.mock.calls.length]).toEqual([true, 1]);
});
