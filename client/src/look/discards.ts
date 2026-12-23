import { type Card, printFace } from './cards';

/** Fills the panel with small card fronts, grouped by suit. */
export function showDiscards(panel: HTMLElement, cards: Card[]): void {
  // At the size they are shown, so that they stay sharp.
  const pixels = Math.round(44 * Math.max(1, devicePixelRatio));
  panel.setAttribute('aria-label', `Discards: ${cards.map((card) => card.join(' ')).join(', ')}`);
  const suits = [...new Set(cards.map(([name]) => name))].map((suit) => {
    const group = document.createElement('span');
    group.append(...cards.filter(([name]) => name === suit).map((card) => printFace(card, pixels)));
    return group;
  });
  panel.querySelector('div')!.replaceChildren(...suits);
  panel.hidden = false;
}
