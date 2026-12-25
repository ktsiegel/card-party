import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { makeHistoryTabs } from './history-tabs.ts';

/** The little of the DOM that the tabs use. */
const makeButton = () => {
  const button = new EventTarget();
  const attributes: Record<string, string> = {};
  return Object.assign(button, { attributes, setAttribute: (name: string, value: string) => (attributes[name] = value) });
};
const makeList = () => ({ open: false, scrollTop: 0, scrollHeight: 500 });

const media = Object.assign(new EventTarget(), { matches: true });
beforeEach(() => {
  media.matches = true;
  vi.stubGlobal('matchMedia', () => media);
});
afterEach(() => vi.unstubAllGlobals());

function open() {
  const [buttons, clues, turns, kept] = [[makeButton(), makeButton(), makeButton()], makeList(), makeList(), new Map<string, string>()];
  const box = {
    dataset: { tab: 'turns' } as { tab?: string },
    offsetHeight: 260,
    style: { setProperty: (name: string, value: string) => kept.set(name, value), removeProperty: (name: string) => kept.delete(name) },
    querySelectorAll: () => buttons,
    querySelector: (id: string) => (id === '#clues' ? clues : turns),
  };
  const filter = makeHistoryTabs(box as never);
  const [toClues, toTurns, fold] = buttons.map((button) => () => button.dispatchEvent(new Event('click'))) as unknown as [() => void, () => void, () => void];
  const said = () => buttons.map(({ attributes }) => attributes['aria-pressed'] ?? attributes['aria-expanded']);
  return { box, clues, turns, kept, filter, toClues, toTurns, fold, said };
}

test('starts with the turns, and each tab shows its newest', () => {
  const { box, clues, turns, toClues, toTurns, said } = open();
  expect([box.dataset.tab, said()]).toEqual(['turns', ['false', 'true', 'true']]);
  toClues();
  expect([box.dataset.tab, said(), clues.scrollTop]).toEqual(['clues', ['true', 'false', 'true'], 500]);
  toTurns();
  expect([box.dataset.tab, turns.scrollTop]).toEqual(['turns', 500]);
});

test('folds up, and a tab or the arrow unfolds it', () => {
  const { box, toClues, toTurns, fold, said } = open();
  toClues();
  fold();
  expect([box.dataset.tab, said()]).toEqual([undefined, ['false', 'false', 'false']]);
  fold();
  expect(box.dataset.tab).toBe('clues');
  fold();
  toTurns();
  expect(box.dataset.tab).toBe('turns');
});

test('the clues of a card take the place of the turns, which are as they were afterwards', () => {
  const { box, turns, kept, filter } = open();
  turns.scrollTop = 120;
  filter(true);
  expect([box.dataset.tab, kept.get('--kept')]).toEqual(['clues', '260px']);
  [turns.scrollTop, turns.scrollHeight] = [0, 530]; // Hidden, it forgets where it was, and someone made a move.
  filter(false);
  expect([box.dataset.tab, turns.scrollTop, kept.size]).toEqual(['turns', 150, 0]);
});

test('a tab that is chosen meanwhile stays, and a folded list folds up again', () => {
  const { box, turns, filter, toTurns, fold } = open();
  turns.scrollTop = 120;
  filter(true);
  toTurns();
  filter(false); // The same click ends it, see clues.ts.
  expect([box.dataset.tab, turns.scrollTop]).toEqual(['turns', 500]);
  fold();
  filter(true);
  expect(box.dataset.tab).toBe('clues');
  filter(false);
  expect(box.dataset.tab).toBeUndefined();
});

test('lists that were folded up side by side are open as tabs', () => {
  media.matches = false;
  const { clues, turns } = open();
  expect([clues.open, turns.open]).toEqual([false, false]);
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  expect([clues.open, turns.open]).toEqual([true, true]);
});
