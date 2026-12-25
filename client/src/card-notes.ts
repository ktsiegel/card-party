// Your notes about cards: a popover above a card that shows its note, and a pop-up to write it. index.html has their
// elements, and style.css their style.

import { Vector3 } from 'three/webgpu';
import { cardNames } from './clues.ts';
import type { Connection, Game } from './connection.ts';
import type { Notes } from './notes.ts';
import { CARD } from './scene/cards.ts';
import type { Hands } from './scene/hands.ts';
import type { GameScene } from './scene/scene.ts';

/** How far above a card the popover ends, clear of the arrows there. Those at the cards in front are lower. */
const [ABOVE, ABOVE_FRONT] = [0.72, 0.32];
/** What stays free at the edges of the window, in CSS pixels. */
const MARGIN = 8;

export interface CardNotes {
  /**
   * Shows the note of the card that someone looks at, if it has one. A card that is `picked`, by a tap, a click or the
   * keyboard, also gets a button to write one. Only cards in hands have notes.
   */
  show(order: number | undefined, picked: boolean): void;
  /** Opens the pop-up. Returns false for a card that isn't in a hand. */
  write(order: number): boolean;
}

export function showCardNotes(
  connection: Pick<Connection, 'view' | 'subscribe'>,
  { camera, onFrame }: Pick<GameScene, 'camera' | 'onFrame'>,
  hands: Pick<Hands, 'find'>,
  notes: Notes,
  canvas: HTMLElement,
  popover: HTMLElement,
  dialog: HTMLDialogElement,
): CardNotes {
  const [text, open] = [popover.querySelector('p')!, popover.querySelector('button')!];
  const [title, field] = [dialog.querySelector('h2')!, dialog.querySelector('textarea')!];
  const form = dialog.querySelector('form')!;
  let game: Game | undefined;
  let shown: number | undefined;
  let picked = false;
  /** The card that the pop-up is for. */
  let writing: number | undefined;

  function draw(): void {
    const note = shown === undefined ? '' : notes.of(shown);
    popover.hidden = shown === undefined || !hands.find(shown) || (!note && !picked);
    text.textContent = note;
    text.hidden = !note;
    open.hidden = !picked;
    open.textContent = note ? 'Edit' : 'Add a note';
    follow();
  }

  /** Keeps the popover above its card, as the camera and the cards move. */
  function follow(): void {
    if (popover.hidden) return;
    const card = hands.find(shown!);
    if (!card) {
      popover.hidden = true; // It was played or discarded.
      return;
    }
    const front = (game?.state.hands[game.seat] as readonly number[] | undefined)?.includes(shown!);
    const { x, y } = card.localToWorld(new Vector3(0, CARD.height / 2 + (front ? ABOVE_FRONT : ABOVE), 0)).project(camera);
    const middle = ((x + 1) / 2) * canvas.clientWidth;
    const left = Math.max(MARGIN, Math.min(canvas.clientWidth - popover.offsetWidth - MARGIN, middle - popover.offsetWidth / 2));
    const top = Math.max(MARGIN, ((1 - y) / 2) * canvas.clientHeight - popover.offsetHeight);
    popover.style.translate = `${left}px ${top}px`;
    popover.style.setProperty('--tip', `${middle - left}px`);
  }

  function write(order: number): boolean {
    if (!game || !hands.find(order)) return false;
    writing = order;
    title.textContent = cardNames(game).get(order) ?? '';
    field.value = notes.of(order);
    dialog.showModal();
    field.focus();
    return true;
  }

  // The card stays picked, and typing does nothing to the table.
  for (const part of [popover, dialog]) part.addEventListener('click', (event) => event.stopPropagation());
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  open.addEventListener('click', () => shown !== undefined && write(shown));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (writing !== undefined) notes.write(writing, field.value.trim());
    dialog.close();
  });
  field.addEventListener('keydown', (event) => {
    // Not the Enter that ends a word in a Japanese keyboard, for example.
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });
  dialog.querySelector('.close')!.addEventListener('click', () => dialog.close());

  const update = () => {
    const now = connection.view().game;
    if (now?.metadata !== game?.metadata) dialog.close(); // Another game has other cards.
    game = now;
  };
  notes.subscribe(draw);
  connection.subscribe(update);
  update();
  onFrame(follow);
  return {
    show(order, nowPicked) {
      [shown, picked] = [order, nowPicked];
      draw();
    },
    write,
  };
}
