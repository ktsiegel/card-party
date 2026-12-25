// The panel for giving a clue, over the picture. index.html has its elements, and style.css their style.

import { type CardOrder, clueToMsgClue, doesCardMatchClue, getClueCost, getClueName, isCardTouchedByClue, type MsgClue, newColorClue, newRankClue, type PlayerIndex } from '@hanabi-live/game';
import { type Connection, type Game, isYou, type View } from './connection.ts';
import { element } from './element.ts';
import { clueIcon, isAway, player } from './panels.ts';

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

export interface Giving {
  /** While true, it only says that it's your turn, so that everyone can watch what the last move set off. */
  hold(on: boolean): void;
}

/**
 * Opens the panel at the start of each of your turns, and only says whose turn it is on the others. `point`
 * receives the cards that the picked clue touches, or none, after every change.
 */
export function showGiving(
  connection: Pick<Connection, 'view' | 'subscribe' | 'send'>,
  panel: HTMLElement,
  point: (orders: readonly CardOrder[]) => void,
): Giving {
  const find = <Found extends HTMLElement>(selector: string) => panel.querySelector<Found>(selector)!;
  const [note, details, form] = [find('p'), find<HTMLDetailsElement>('details'), find('form')];
  const [people, options, give] = [find<HTMLFieldSetElement>('.people'), find<HTMLFieldSetElement>('.options'), find<HTMLButtonElement>('form button')];
  let game: Game | undefined;
  let handled = connection.view().latest;
  let status: View['status'] | undefined;
  /** Whose turn it is has lost their connection. */
  let away = false;
  let receiver: PlayerIndex | undefined;
  let picked: number | undefined;
  /** Waiting for the server, so that a second press can't send another move. */
  let sent = false;
  let held = false;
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

  function startTurn(now: Game): void {
    const { state, seat, players, variant } = now;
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
    if (isYou(now, state.turn.currentPlayerIndex)) {
      details.open = true;
    }
  }

  function refresh(): void {
    // Looking back takes its place.
    const current = game?.past === undefined ? game?.state.turn.currentPlayerIndex : undefined;
    panel.hidden = current === undefined;
    const yourTurn = !!game && isYou(game, current);
    details.hidden = held || !yourTurn;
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
    if (!yourTurn) say(name(current), away ? '’s turn (away)' : '’s turn');
    else if (held) say('Your turn');
    else if (!affordable) say('Not enough clues left. Discard to get more.');
    else if (receiver === undefined) say(); // The open panel says enough.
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

  const update = () => {
    const { game: next, latest, status: now, room } = connection.view();
    const refused = latest !== handled && latest?.type === 'error';
    handled = latest;
    const current = next?.state.turn.currentPlayerIndex;
    const gone = !!next && typeof current === 'number' && isAway(next.players[current]!, room);
    if (next === game && now === status && gone === away && !refused) {
      return; // Someone waved, say. Screen readers would read the note again.
    }
    status = now;
    away = gone;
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
  return {
    hold(on) {
      if (on === held) return;
      held = on;
      refresh();
    },
  };
}
