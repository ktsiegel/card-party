/** Where the panels at the top of the picture are, in CSS pixels, so that what matters in it can keep clear of them. */
export function panels(): DOMRect[] {
  const shown = [...document.querySelectorAll('#discards, #counts, #giver, #clues')].map((panel) => panel.getBoundingClientRect());
  return shown.filter(({ width }) => width > 0);
}
