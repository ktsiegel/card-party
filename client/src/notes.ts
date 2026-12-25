// What you write down about cards. Only this browser has it: it never goes to the server, so nobody else sees it.

import { getCardsPerHand } from '@hanabi-live/game';
import * as z from 'zod';
import { type Connection, type Game, useStorage } from './connection.ts';

const KEY = 'hanabi-notes';
const savedSchema = z.object({ game: z.string(), notes: z.record(z.string(), z.string()) });

export interface Notes {
  /** By the card's order in the deck. Empty if there is none. */
  of(order: number): string;
  /** Without text, the card has no note any more. */
  write(order: number, text: string): void;
  /** Calls the listener after every change. */
  subscribe(listener: () => void): void;
}

/**
 * The same for as long as a game lasts, also after a reload, and different for any other game. Its number isn't, as that
 * starts again when the server does. So this goes by the cards that everyone else was dealt.
 */
export function gameKey({ players, seat, watching, metadata, shown }: Game): string {
  const count = getCardsPerHand(metadata.options);
  const dealt = players.flatMap((_, holder) =>
    holder === seat && !watching ? [] : Array.from({ length: count }, (_, i) => shown[holder * count + i]).map((card) => `${card?.suitIndex}-${card?.rank}`),
  );
  return JSON.stringify([players, seat, !!watching, dealt.join()]);
}

/** The notes of the current game. They are kept until you write one in another game. */
export function makeNotes({ view }: Pick<Connection, 'view'>): Notes {
  const listeners: (() => void)[] = [];
  let metadata: Game['metadata'] | undefined;
  let game = '';
  let notes: Record<string, string> = {};

  /** Each start of a game has its own metadata, also after coming back to one. */
  function load(): void {
    const now = view().game;
    if (now?.metadata === metadata) return;
    metadata = now?.metadata;
    const key = now ? gameKey(now) : '';
    if (key === game) return;
    [game, notes] = [key, {}];
    const saved = useStorage((storage) => savedSchema.parse(JSON.parse(storage.getItem(KEY)!)));
    if (saved?.game === game) notes = saved.notes;
  }

  return {
    of(order) {
      load();
      return notes[order] ?? '';
    },
    write(order, text) {
      load();
      if (!game) return;
      const { [order]: _, ...others } = notes;
      notes = text.trim() ? { ...others, [order]: text } : others;
      useStorage((storage) => storage.setItem(KEY, JSON.stringify({ game, notes })));
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => void listeners.push(listener),
  };
}
