// The panel for giving a clue, over the picture. index.html has its elements, and style.css their style.

import { type CardOrder, clueToMsgClue, doesCardMatchClue, getClueCost, getClueName, isCardTouchedByClue, type MsgClue, newColorClue, newRankClue, type PlayerIndex } from '@hanabi-live/game';
import type { Connection, Game, View } from './connection.ts';
import { clueIcon, element, player } from './panels.ts';

/** Windows with room for only one open panel. Matches style.css. */
const CRAMPED = '(max-width: 780px), (max-height: 500px), (max-width: 1150px) and (orientation: landscape)';

/** A clue that the variant has, for one player. */
export interface Choice {
  clue: MsgClue;
  /** The cards it touches. In the blind variants it can be allowed and touch none. */
  touched: CardOrder[];
  /** Whether it matches a card, as the rules require. The team also needs a clue left. */
  allowed: boolean;
}

/** All the variant's clues for a teammate, colors first. In "Duck" and "Cow and Pig" too, their giver knows what each touches. */
export function cluesFor({ state, shown, variant }: Pick<Game, 'state' | 'shown' | 'variant'>, receiver: number): Choice[] {
  return [...variant.clueColors.map(newColorClue), ...variant.clueRanks.map(newRankClue)].map((clue) => {
    const which = (test: typeof doesCardMatchClue) =>
      state.hands[receiver]!.filter((order) => {
        const card = shown[order];
        return card && test(variant, clue, card.suitIndex, card.rank);
      });
    return { clue: clueToMsgClue(clue, variant)!, touched: which(isCardTouchedByClue), allowed: which(doesCardMatchClue).length > 0 };
  });
}

/**
 * Opens the panel at the start of each of your turns, and only says whose turn it is on the others. `point`
 * receives the cards that the picked clue touches, or none, after every change.
 */
export function showGiving(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  panel: HTMLElement,
  point: (orders: readonly CardOrder[]) => void,
): void {
  const find = <Found extends HTMLElement>(selector: string) => panel.querySelector<Found>(selector)!;
  const [note, details, form] = [find('p'), find<HTMLDetailsElement>('details'), find('form')];
  const [people, options, give] = [find<HTMLFieldSetElement>('.people'), find<HTMLFieldSetElement>('.options'), find<HTMLButtonElement>('form button')];
  let game: Game | undefined;
  let handled = connection.view().latest;
  let status: View['status'] | undefined;
  let receiver: PlayerIndex | undefined;
  let picked: number | undefined;
  /** Waiting for the server, so that a second press can't send another move. */
  let sent = false;
  let radios: HTMLInputElement[] = [];

  /** Radio buttons, so that arrow keys work as usual. */
  function radio(name: string, content: Node, pick: () => void): { label: HTMLElement; input: HTMLInputElement } {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.addEventListener('change', () => {
      pick();
      refresh();
    });
    return { label: element('label', input, content), input };
  }

  function startTurn({ state, seat, players, variant }: Game): void {
    const others = players.map((_, i) => ((seat + i) % players.length) as PlayerIndex).slice(1);
    const teammates = others.map((other) => radio('receiver', player(other, game!, ''), () => (receiver = other)));
    people.replaceChildren(...teammates.map(({ label }) => label));
    receiver = picked = undefined;
    if (others.length === 1) {
      receiver = others[0];
      teammates[0]!.input.checked = true;
    }
    // Otherwise every clue would be called "Quack" in "Duck".
    const plain = { ...game!, variant: { ...variant, duck: false, cowAndPig: false } };
    const clues = cluesFor(game!, seat).map(({ clue }, i) => {
      const { label, input } = radio('clue', clueIcon(clue, plain), () => (picked = i));
      label.title = getClueName(clue, plain.variant);
      input.setAttribute('aria-label', label.title);
      return { label, input };
    });
    const labels = clues.map(({ label }) => label);
    const colors = variant.clueColors.length;
    options.replaceChildren(element('div', ...labels.slice(0, colors)), element('div', ...labels.slice(colors)));
    radios = clues.map(({ input }) => input);
    if (state.turn.currentPlayerIndex === seat) {
      details.open = true;
    }
  }

  function refresh(): void {
    const current = game?.state.turn.currentPlayerIndex;
    panel.hidden = current === undefined;
    details.hidden = current !== game?.seat;
    const choices = game && !details.hidden && receiver !== undefined ? cluesFor(game, receiver) : [];
    radios.forEach((input, i) => input.classList.toggle('blocked', choices[i]?.allowed === false));
    const choice = picked === undefined ? undefined : choices[picked];
    const affordable = !!game && game.state.clueTokens >= getClueCost(game.variant);
    people.disabled = options.disabled = !affordable || sent;
    give.disabled = !affordable || sent || !choice?.allowed || connection.view().status !== 'connected';
    point(details.open && affordable && choice ? choice.touched : []);

    if (!game || current === undefined) {
      return;
    }
    const name = (seat: number) => player(seat, game!, 'You');
    const say = (...text: (Node | string)[]) => note.replaceChildren(...text);
    if (details.hidden) say(name(current), '’s turn');
    else if (!affordable) say('Not enough clues left. Discard to get more');
    else if (receiver === undefined) say('Your turn. Pick a player');
    else if (!choice) say('Pick a color or number');
    else if (!choice.allowed) say('None of ', name(receiver), '’s cards match');
    else if (choice.touched.length === 0) say('Touches no cards in this variant');
    else say(`Touches ${choice.touched.length} of `, name(receiver), '’s cards');
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (give.disabled || !game || receiver === undefined || picked === undefined) {
      return;
    }
    const { clue } = cluesFor(game, receiver)[picked]!;
    sent = connection.send({ type: 'move', game: game.number, action: { type: 'clue', receiverIndex: receiver, clue } });
    refresh();
  });
  details.addEventListener('toggle', refresh);

  // Panels with the same name close each other.
  const cramped = matchMedia(CRAMPED);
  const share = () => {
    for (const each of document.querySelectorAll<HTMLDetailsElement>('#panels details')) {
      each.name = cramped.matches ? 'panel' : '';
    }
  };
  cramped.addEventListener('change', share);
  share();

  const update = () => {
    const { game: next, latest, status: now } = connection.view();
    const refused = latest !== handled && latest?.type === 'error';
    handled = latest;
    if (next === game && now === status && !refused) {
      return; // Someone waved, say. Screen readers would read the note again.
    }
    status = now;
    if (refused) {
      sent = false; // It's still your turn.
    }
    if (next !== game) {
      game = next;
      sent = false;
      if (game) {
        startTurn(game);
      }
    }
    refresh();
  };
  connection.subscribe(update);
  update();
}
