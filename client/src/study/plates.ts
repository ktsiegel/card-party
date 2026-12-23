/** Variant study (C8): the pictures of card treatments. ?plate=frame&labels=0&size=large|small */
import { printCard } from './art';
import { CLUE_COLORS, clueColorsOf, clueRanksOf, lookOf, marksOf, recipeOf, seedOf } from './deck';

type Shown = [recipe: string, suit: number, rank: number, label: string];
const five = (suffix: string): string => `r-y-g-b-${suffix}`;
export const PLATES: Record<string, Shown[]> = {
  suit: [
    [five('p-t_2crit'), 5, 3, 'Teal'], [five('p-bk'), 5, 2, 'Black'], [five('pi'), 4, 4, 'Lagoon (Pink)'], [five('br'), 4, 5, 'Brown'], [five('or'), 4, 1, 'Orange'],
    [five('ra'), 4, 3, 'Rainbow'], [five('wh'), 4, 2, 'White'], [five('om'), 4, 4, 'Omni'], [five('nu'), 4, 5, 'Null'], [five('pr'), 4, 3, 'Prism'],
  ],
  frame: [
    [five('p'), 0, 1, 'Plain edge: red only'], [five('p_1ra'), 0, 1, 'Every color'], [five('p_1wh'), 0, 1, 'No color'],
    [five('ra'), 4, 3, 'Rainbow 3'], [five('wh'), 4, 3, 'White 3'], [five('pr'), 4, 3, 'Prism 3: green only'], [five('pr'), 4, 4, 'Prism 4: blue only'],
  ],
  stamp: [
    [five('pi'), 4, 4, 'Every number'], [five('br'), 4, 4, 'No number'], [five('p_1pi'), 1, 1, '2, 3, 4 or 5'], [five('p_5br'), 1, 5, 'No number'],
    [five('p_1de'), 0, 1, 'Only “2”'], [five('p_1de'), 3, 1, 'Only “5”'], [five('p_5de'), 2, 5, 'Only “3”'],
  ],
  family: [
    ...['Berry', 'Navy', 'Sky', 'Ice', 'Aqua', 'Ocean'].map((label, i): Shown => ['berry-navy-sky-iceea-aquaea-oceanea', i, [1, 4, 2, 3, 5, 2][i]!, label]),
    ...['Tomato', 'Mahogany', 'Carrot'].map((label, i): Shown => ['tomato-mahogany-carrot-berry-navy-sky', i, [3, 1, 4][i]!, label]),
    ['tomato-mahogany-emerald-olive-berry-navy', 2, 2, 'Emerald'], ['tomato-mahogany-emerald-olive-berry-navy', 3, 5, 'Olive'],
  ],
  dual: [
    ...['Red + yellow', 'Red + purple', 'Yellow + green', 'Green + blue', 'Blue + purple'].map((label, i): Shown => ['peach-cardinal-lime-cyan-indigo', i, [1, 4, 2, 3, 5][i]!, label]),
    ['peach-tangerine-magenta-violet-lime-jungle', 2, 2, 'Sun twin'], ['peach-tangerine-magenta-violet-lime-jungle', 3, 2, 'Moon twin'],
  ],
  copies: [
    [five('p-t_2crit'), 1, 2, 'Only one 2'], [five('p-bk'), 5, 4, 'Only one'], [five('p-t_1scarce'), 2, 1, 'Two, not three'], [five('p.rev'), 4, 5, 'Three, not one'], [five('p-ra.dark'), 5, 3, 'Dark rainbow'], [five('p-pi.dark'), 5, 2, 'Dark lagoon'],
  ],
  swap: [[five('or'), 4, 2, 'Orange suit'], [five('p_1or'), 2, 1, 'Orange-Ones'], [five('p_5or'), 3, 5, 'Orange-Fives'], [five('p-or.dark'), 5, 3, 'Dark orange']],
  start: [[five('p-t_updown'), 0, 7, 'Red'], [five('p-t_updown'), 1, 7, 'Yellow'], [five('p-t_updown'), 3, 7, 'Blue'], [five('p-t_updown'), 5, 7, 'Teal'], [five('p-t_updown'), 3, 1, 'Blue 1']],
  mixed: [
    [five('p-om.dark'), 5, 2, 'Every clue, one copy'], [five('p-nu.dark'), 5, 3, 'No clue, one copy'], [five('p-brra.dark'), 5, 4, 'Every color, no number, one copy'],
    [five('p-whpi.dark'), 5, 1, 'Every number, no color, one copy'], [five('p-pr.dark'), 5, 5, 'Purple only, one copy'], [five('p_1om'), 4, 1, 'Every clue'], [five('p_5nu'), 0, 5, 'No clue'],
  ],
};

const query = new URLSearchParams(location.search);
const labels = query.get('labels') !== '0';
document.head.insertAdjacentHTML('beforeend', `<style>
  body { background: #1b120c; color: #f4ead8; font: 600 15px/1.3 system-ui, sans-serif; display: inline-block; padding: 16px; }
  .row { display: flex; gap: 14px; margin: 0 0 14px; }
  figure { margin: 0; text-align: center; }
  figcaption { margin-top: 8px; text-wrap: balance; }
  .large { flex-wrap: wrap; max-width: 1180px; justify-content: center; gap: 18px 16px; }
  .large figure { width: 176px; }
  .gray { filter: grayscale(1); }
  #panel { width: 36rem; display: grid; gap: 14px; }
  .set p { margin: 0 0 6px; }
  .set div { display: flex; gap: 5px; margin-bottom: 5px; padding: 8px; border-radius: 10px; background: rgb(6 11 26 / 0.85); }
  .set span { display: grid; place-items: center; min-width: 38px; height: 38px; padding: 0 5px; border-radius: 7px; background: rgb(255 255 255 / 0.1); }
  .set b { display: grid; grid-auto-flow: column; gap: 7px; align-items: center; min-width: 26px; height: 26px; border-radius: 5px; background: #f4ead8; color: #060b1a; font: 800 17px/26px system-ui; text-align: center; justify-content: center; }
  .set b small { font-size: 13px; font-weight: 700; padding-right: 7px; }
  .set b big { font-size: 15px; padding-left: 7px; }
  .set svg { width: 26px; height: 26px; border-radius: 5px; fill: #fff; stroke: #000; stroke-width: 9; paint-order: stroke; padding: 2px; box-sizing: border-box; }
</style>`);

function show([recipe, suit, rank, label]: Shown, width: number, named: boolean): HTMLElement {
  const figure = document.createElement('figure');
  const face = printCard(lookOf(recipe, suit), rank, marksOf(recipe, suit, rank), 384, seedOf(recipeOf(recipe).suits[suit]!.id));
  // Shrunk by halves, as the graphics card does with its smaller copies of a texture.
  const target = Math.round(width * devicePixelRatio);
  let from = face;
  while (from.width > target) {
    const to = document.createElement('canvas');
    to.width = Math.max(target, from.width / 2);
    to.height = Math.round((to.width * 406) / 286);
    const context = to.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(from, 0, 0, to.width, to.height);
    from = to;
  }
  from.style.cssText = `display:block;width:${width}px;border-radius:${width * 0.08}px`;
  figure.append(from);
  if (named) figure.append(Object.assign(document.createElement('figcaption'), { textContent: label }));
  return figure;
}

/** The buttons that a clue giver has in each variant, in the style of the look test's panel. */
function buttons(): HTMLElement {
  const panel = Object.assign(document.createElement('div'), { id: 'panel' });
  const sets: [string, string][] = [['Standard game', five('p')], ['Odds and Evens', five('p_oe')], ['Pink-Ones: no “1”', five('p_1pi')], ['Rainbow: no rainbow button', five('ra')], ['Extremely Ambiguous: blue only', 'berry-navy-sky-iceea-aquaea-oceanea']];
  for (const [title, recipe] of sets) {
    const set = Object.assign(document.createElement('div'), { className: 'set' });
    const colors = clueColorsOf(recipe).map((name) => `<span><svg viewBox="-75 -75 150 150" style="background:${CLUE_COLORS[name]!.fill}"><path d="${CLUE_COLORS[name]!.symbol}"/></svg></span>`);
    const numbers = recipe.endsWith('_oe') ? ['<span><b><big>1 3 5</big><small>odd</small></b></span>', '<span><b><big>2 4</big><small>even</small></b></span>'] : clueRanksOf(recipe).map((rank) => `<span><b>${rank}</b></span>`);
    set.innerHTML = `${labels ? `<p>${title}</p>` : ''}<div>${[...colors, ...numbers].join('')}</div>`;
    panel.append(set);
  }
  return panel;
}

const plate = query.get('plate')!;
if (plate === 'buttons') document.body.append(buttons());
else if (query.get('size') === 'small') {
  for (const width of [70, 35]) {
    for (const gray of [false, true]) {
      const row = Object.assign(document.createElement('div'), { className: `row${gray ? ' gray' : ''}` });
      row.append(...PLATES[plate]!.map((card) => show(card, width, false)));
      document.body.append(row);
    }
  }
} else {
  const row = Object.assign(document.createElement('div'), { className: 'row large' });
  // Four and three look better than six and one.
  if (PLATES[plate]!.length === 7) row.style.maxWidth = '760px';
  row.append(...PLATES[plate]!.map((card) => show(card, 176, labels)));
  document.body.append(row);
}
document.title = 'ready';
