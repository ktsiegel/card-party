// In small windows, the clues and the turns are tabs of one panel. index.html has its elements, and style.css its style.

/** Where they are tabs, as in style.css. In larger windows the two lists are side by side, and each folds up by itself. */
const TABBED = '(max-width: 1239px), (max-height: 500px)';
type Tab = 'clues' | 'turns';

/**
 * Switches between the lists in `box`, and folds them up. Answers a function that shows the clues while they are those of
 * one card or player, and then goes back to what was there before.
 */
export function makeHistoryTabs(box: HTMLElement): (filtering: boolean) => void {
  const [clues, turns, fold] = box.querySelectorAll('#history-tabs button') as unknown as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement];
  const lists = { clues: box.querySelector<HTMLDetailsElement>('#clues')!, turns: box.querySelector<HTMLDetailsElement>('#turns')! };
  /** The one that was chosen last, also while they are folded up. */
  let chosen: Tab = 'turns';
  let open = true;
  /** How far the turns were from their end when the clues of a card took their place. */
  let fromEnd: number | undefined;

  function show(tab = open ? chosen : undefined): void {
    if (tab) box.dataset.tab = tab;
    else delete box.dataset.tab;
    clues.setAttribute('aria-pressed', `${tab === 'clues'}`);
    turns.setAttribute('aria-pressed', `${tab === 'turns'}`);
    fold.setAttribute('aria-expanded', `${!!tab}`);
  }
  function choose(tab: Tab, nowOpen = true): void {
    [chosen, open, fromEnd] = [tab, nowOpen, undefined];
    show();
    // A list forgets where it was while it is hidden.
    lists[tab].scrollTop = lists[tab].scrollHeight;
  }
  clues.addEventListener('click', () => choose('clues'));
  turns.addEventListener('click', () => choose('turns'));
  fold.addEventListener('click', () => choose(chosen, !box.dataset.tab));

  // There is no heading to unfold a list that was folded up in a larger window.
  const tabbed = matchMedia(TABBED);
  const unfold = () => {
    if (tabbed.matches) lists.clues.open = lists.turns.open = true;
  };
  tabbed.addEventListener('change', unfold);
  unfold();
  show();

  return (filtering) => {
    if (filtering) {
      const { scrollHeight, scrollTop } = lists.turns;
      if (box.dataset.tab === 'turns') fromEnd = scrollHeight - scrollTop;
      box.style.setProperty('--kept', `${box.offsetHeight}px`);
      show('clues');
    } else {
      box.style.removeProperty('--kept');
      show();
      if (fromEnd !== undefined) lists.turns.scrollTop = lists.turns.scrollHeight - fromEnd;
      fromEnd = undefined;
    }
  };
}
