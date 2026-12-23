import { type Card, printFace } from './cards';

/** Sample discards, by suit then number. With the hands and stacks, they never exceed a real deck. */
const DISCARDS: Card[] = [
  ['red', 1], ['red', 4], ['yellow', 3], ['green', 1], ['blue', 1], ['blue', 1], ['blue', 4], ['purple', 2],
];

/** Fills the panel with small card fronts, with a gap where the suit changes. */
export function showDiscards(panel: HTMLElement): void {
  panel.setAttribute('aria-label', `Discards: ${DISCARDS.map((card) => card.join(' ')).join(', ')}`);
  DISCARDS.forEach((card, i) => {
    const face = printFace(card, 144);
    if (i > 0 && card[0] !== DISCARDS[i - 1]![0]) face.className = 'next-suit';
    panel.querySelector('div')!.append(face);
  });
  panel.hidden = false;
}
