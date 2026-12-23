import { type Card, printFace } from './cards';

/** Sample discards, by suit then number. With the hands and stacks, they never exceed a real deck. */
const DISCARDS: Card[] = [
  ['red', 1], ['red', 4], ['yellow', 3], ['green', 1], ['blue', 1], ['blue', 1], ['blue', 4], ['purple', 2],
];

/** Fills the panel with small card fronts, grouped by suit. */
export function showDiscards(panel: HTMLElement): void {
  // At the size they are shown, so that they stay sharp.
  const pixels = Math.round(44 * Math.max(1, devicePixelRatio));
  panel.setAttribute('aria-label', `Discards: ${DISCARDS.map((card) => card.join(' ')).join(', ')}`);
  for (const suit of new Set(DISCARDS.map(([name]) => name))) {
    const group = document.createElement('span');
    group.append(...DISCARDS.filter(([name]) => name === suit).map((card) => printFace(card, pixels)));
    panel.querySelector('div')!.append(group);
  }
  panel.hidden = false;
}
