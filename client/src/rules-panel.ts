// The Rules button, which names the variant being played, and the panel with its rules. index.html has their elements,
// and style.css their style.

import type { Connection, Game } from './connection.ts';
import { element } from './element.ts';
import { BASICS, rulesOf } from './variant-rules.ts';

/** Lets any player read the rules at any time of a game. */
export function showRules(connection: Pick<Connection, 'view' | 'subscribe'>, button: HTMLElement, dialog: HTMLDialogElement): void {
  const [title, text] = [dialog.querySelector('h2')!, dialog.querySelector<HTMLElement>('#how-text')!];
  let variant: Game['variant'] | undefined;
  const update = () => {
    const { game } = connection.view();
    button.hidden = !game;
    if (!game) dialog.close();
    if (!game || game.variant === variant) return;
    variant = game.variant;
    const { name, changes } = rulesOf(variant);
    button.querySelector('small')!.textContent = title.textContent = name;
    // The variant comes first, as it wins where the two differ.
    text.replaceChildren(
      ...changes.map((change) => element('p', change)),
      element('h3', 'How Hanabi works'),
      element('p', 'Where this differs from the rules above, those count.'),
      ...BASICS.flatMap((basic) => [element('h4', basic.title), element('p', basic.text)]),
    );
  };
  // The clues of a card that someone looked up stay, so that they can read the rules about them.
  for (const type of ['click', 'keydown'] as const) {
    for (const part of [button, dialog]) part.addEventListener(type, (event) => event.stopPropagation());
  }
  button.addEventListener('click', () => {
    dialog.showModal();
    text.scrollTop = 0;
  });
  dialog.querySelector('button')!.addEventListener('click', () => dialog.close());
  connection.subscribe(update);
  update();
}
