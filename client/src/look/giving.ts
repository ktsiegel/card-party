import type { Card } from './cards';
import { type Clue, type ClueChoice, type ClueHistory, CRAMPED, DECK, describe, describeCards, type Game, makeClue, PLAYERS, replay, suitIcon, TURNS } from './clues';
import { SUIT_NAMES } from './suits';

/** The ten things a clue can say. */
export const CHOICES: Omit<ClueChoice, 'target'>[] = [
  ...SUIT_NAMES.map((_, value) => ({ type: 'color' as const, value })),
  ...[1, 2, 3, 4, 5].map((value) => ({ type: 'rank' as const, value })),
];

/** The clues you could give a player, in the order of CHOICES. Those that touch no card can't be sent. */
export const cluesFor = (game: Game, deck: readonly Card[], target: number): Clue[] =>
  game.clueTokens === 0 ? [] : CHOICES.map((choice) => makeClue(game, deck, 0, { ...choice, target }));

export interface Giver {
  /** Call when a turn starts. The panel opens on each of your turns, and is away on the others. */
  startTurn(game: Game, yours: boolean): void;
}

/** The panel for giving a clue, and the count of clues left. `send` receives each clue you give. */
export function makeGiver(history: ClueHistory, deck: readonly Card[], send: (choice: ClueChoice) => void): Giver {
  const form = document.querySelector<HTMLFormElement>('#giver')!;
  const toggle = form.querySelector('button')!;
  const note = form.querySelector('p')!;
  const [people, options] = form.querySelectorAll('fieldset') as unknown as [HTMLFieldSetElement, HTMLFieldSetElement];
  const give = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const tokens = document.querySelector<HTMLElement>('#tokens')!;
  const cramped = matchMedia(CRAMPED);
  let game: Game;
  let clue: Clue | undefined;

  /** Radio buttons, so arrow keys and picking only one work as usual. */
  const addOption = (parent: HTMLElement, name: string, value: number): HTMLLabelElement => {
    const label = document.createElement('label');
    label.innerHTML = `<input type="radio" name="${name}" value="${value}"><span></span>`;
    parent.append(label);
    return label;
  };
  PLAYERS.forEach((player, i) => {
    if (i > 0) addOption(people, 'player', i).lastElementChild!.textContent = player;
  });
  const labels = CHOICES.map(({ type, value }, i) => {
    const label = addOption(options, 'choice', i);
    label.lastElementChild!.innerHTML = type === 'color' ? suitIcon(value) : `<b>${value}</b>`;
    return label;
  });

  const picked = (name: string): number => Number(form.querySelector<HTMLInputElement>(`[name=${name}]:checked`)?.value ?? -1);

  function refresh(): void {
    const target = picked('player');
    let choice = picked('choice');
    const clues = target < 0 ? [] : cluesFor(game, deck, target);
    let problem = '';
    labels.forEach((label, i) => {
      const input = label.querySelector('input')!;
      const none = clues[i]?.list.length === 0;
      const { type, value } = CHOICES[i]!;
      label.title = none ? `${PLAYERS[target]} has ${describeCards(clues[i]!)}` : '';
      input.setAttribute('aria-label', (type === 'color' ? SUIT_NAMES[value]! : String(value)) + (none ? ` (${label.title})` : ''));
      input.disabled = none;
      if (none && i === choice) {
        input.checked = false;
        choice = -1;
        problem = label.title;
      }
    });
    const empty = game.clueTokens === 0;
    people.disabled = options.disabled = empty;
    clue = clues[choice];
    give.disabled = !clue;
    if (empty) problem = 'No clues left. Discard to get one back';
    note.textContent =
      problem || (clue ? `Tells ${PLAYERS[target]} about ${describeCards(clue)}` : target < 0 ? 'Pick a player' : 'Pick a color or number');
    history.preview(form.classList.contains('folded') ? undefined : clue);
  }

  function fold(folded: boolean): void {
    form.classList.toggle('folded', folded);
    toggle.setAttribute('aria-expanded', String(!folded));
    if (!folded && cramped.matches) history.fold(true);
    refresh();
  }

  form.addEventListener('input', refresh);
  form.addEventListener('reset', () => setTimeout(refresh));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!clue) return;
    const given = clue;
    const { type, value } = CHOICES[picked('choice')]!;
    send({ type, target: given.target, value });
    if (game.clueTokens > 0) note.textContent = describe(given);
    people.querySelector('input')!.focus();
  });
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') form.reset();
    // The page's own shortcuts, such as Space for a firework, shouldn't run while choosing.
    event.stopPropagation();
  });
  options.addEventListener('click', (event) => {
    const reason = (event.target as Element).closest('label')?.title;
    if (!reason) return;
    for (const input of options.querySelectorAll('input')) input.checked = false;
    refresh();
    note.textContent = reason;
  });
  toggle.addEventListener('click', () => fold(!form.classList.contains('folded')));
  document.querySelector('#clues > button')!.addEventListener('click', () => {
    if (cramped.matches) fold(true);
  });

  return {
    startTurn(now, yours) {
      game = now;
      tokens.querySelector('b')!.textContent = String(game.clueTokens);
      tokens.querySelectorAll('i').forEach((mark, i) => mark.classList.toggle('spent', i >= game.clueTokens));
      tokens.setAttribute('aria-label', `${game.clueTokens} of 8 clues left`);
      form.hidden = !yours;
      for (const input of form.querySelectorAll('input')) input.checked = false;
      fold(!yours);
    },
  };
}

/** Stands in for the server in the look test. It stays your turn, and restarting brings the sample back. */
export function runSample(history: ClueHistory): void {
  let game: Game;
  const update = (now: Game): void => {
    game = now;
    history.update(game);
    giver.startTurn(game, true);
  };
  const giver = makeGiver(history, DECK, (choice) => {
    const clue = makeClue(game, DECK, 0, choice);
    update({ ...game, clues: [...game.clues, clue], clueTokens: game.clueTokens - 1 });
    history.preview(clue, 3000);
  });
  // Anything on the page that a restart should put back can listen for this event.
  addEventListener('restart', () => update(replay(DECK, TURNS)));
  document.querySelector('#confirm-restart button')!.addEventListener('click', () => dispatchEvent(new Event('restart')));
  document.querySelector<HTMLElement>('#corner')!.hidden = false;
  update(replay(DECK, TURNS));
}
