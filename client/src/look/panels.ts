/** Where the panels that lie over the scene are, in CSS pixels, so that what matters in it can keep clear of them. */
export function panels(): DOMRect[] {
  const shown = [...document.querySelectorAll('#discards, #setting, #counts, #giver, #clues')].map((panel) => panel.getBoundingClientRect());
  return shown.filter(({ width }) => width > 0);
}
