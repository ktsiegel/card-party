// The variant in the lobby, and the list that the host picks it from. index.html has their elements, and style.css their style.

import type { Connection, View } from './connection.ts';
import { element } from './element.ts';
import { describe, VARIANT_GROUPS } from './variants.ts';

export interface VariantPicker {
  show(room: NonNullable<View['room']>, connected: boolean): void;
  /** Closes the list, if it is open. */
  close(): void;
}

export function makeVariantPicker(connection: Connection, lobby: HTMLElement): VariantPicker {
  const find = <E extends HTMLElement>(selector: string) => lobby.querySelector<E>(selector)!;
  const [title, current] = [find('#rules-title'), find('#variant')];
  const [name, line] = [find('#variant b'), find('#variant small')];
  const [list, search, none] = [find<HTMLDialogElement>('#variants'), find<HTMLInputElement>('#find'), find('#none')];
  const scroller = find('#variant-list');

  const groups = VARIANT_GROUPS.map(({ label, variants }) => {
    const options = variants.map(({ recipe, name, line }) => {
      const button = element('button', element('b', name), element('span', line));
      button.setAttribute('type', 'button');
      button.addEventListener('click', () => {
        connection.send({ type: 'chooseVariant', variant: recipe });
        list.close();
      });
      return { recipe, button, text: `${name} ${label} ${line}`.toLowerCase() };
    });
    return { options, section: element('section', element('h3', label), ...options.map(({ button }) => button)) };
  });
  const all = groups.flatMap(({ options }) => options);
  scroller.append(...groups.map(({ section }) => section));

  /** Shows those with every word. */
  function filter(): void {
    const words = search.value.toLowerCase().split(/\s+/);
    for (const { options, section } of groups) {
      for (const { button, text } of options) {
        button.hidden = !words.every((word) => text.includes(word));
      }
      section.hidden = options.every(({ button }) => button.hidden);
    }
    none.textContent = all.every(({ button }) => button.hidden) ? 'No variant matches. Try a shorter word.' : '';
  }

  search.addEventListener('input', () => {
    filter();
    scroller.scrollTop = 0; // The first match can be above what was in view.
  });
  find('#variants-close').addEventListener('click', () => list.close());
  current.addEventListener('click', () => {
    const { room, status } = connection.view();
    if (!room || room.seat !== room.host || status !== 'connected') {
      return;
    }
    search.value = '';
    filter();
    list.showModal();
    // Not the search, which would open a phone's keyboard over the list.
    const chosen = all.find(({ recipe }) => recipe === room.variant)?.button;
    chosen?.focus({ preventScroll: true });
    chosen?.scrollIntoView({ block: 'center' });
  });

  return {
    show({ players, seat, host, variant }, connected) {
      const isHost = seat === host;
      const about = describe(variant);
      title.textContent = isHost ? 'Variant' : `${players[host]!.name}’s variant`;
      name.textContent = about.name;
      line.textContent = about.line;
      // Not `disabled`, which would lose the keyboard's place.
      current.setAttribute('aria-disabled', `${!isHost}`);
      for (const { recipe, button } of all) {
        button.setAttribute('aria-pressed', `${recipe === variant}`);
      }
      if (!isHost || !connected) {
        list.close();
      }
    },
    close: () => list.close(),
  };
}
