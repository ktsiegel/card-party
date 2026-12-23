import { type Camera, Object3D, Vector3 } from 'three/webgpu';
import { type Bomb, STRIKES } from './bomb';
import type { Cards } from './cards';
import { type Action, type ClueHistory, type Game, MOST_CLUES, type PickCard, PLAYERS, takeTurn } from './clues';
import { showDiscards } from './discards';
import { makeGiver } from './giving';
import type { Players } from './players';
import type { Sample } from './sample';
import type { SuitName } from './suits';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const moving = new Map<Object3D, number>();

function stop(object: Object3D): void {
  cancelAnimationFrame(moving.get(object) ?? 0);
  moving.delete(object);
}

/** Moves something to a place, instead of wherever it was going. */
function glide(object: Object3D, to: Object3D, done?: () => void): void {
  stop(object);
  const from = new Object3D().copy(object, false);
  const start = performance.now();
  const step = (): void => {
    const t = calm.matches ? 1 : Math.min(1, (performance.now() - start) / 550);
    const eased = t * t * (3 - 2 * t);
    object.position.lerpVectors(from.position, to.position, eased);
    object.quaternion.slerpQuaternions(from.quaternion, to.quaternion, eased);
    object.scale.lerpVectors(from.scale, to.scale, eased);
    if (t < 1) {
      moving.set(object, requestAnimationFrame(step));
    } else {
      moving.delete(object);
      done?.();
    }
  };
  step();
}

/** An object's place in the scene, whatever it is attached to. */
function poseOf(object: Object3D): Object3D {
  const pose = new Object3D();
  object.updateWorldMatrix(true, false);
  object.matrixWorld.decompose(pose.position, pose.quaternion, pose.scale);
  return pose;
}

interface Hand {
  /** `open` is whether you can choose a card now. */
  update(game: Game, open: boolean): void;
  /** Closes the gap that a card left, with a new one coming from the draw pile. */
  refill(slot: number, pile: Vector3): void;
}

/** Hovering, tapping or focusing one of your cards outlines it, and offers to play or discard it. The buttons follow it on screen. */
function makeHand(slots: Object3D[], camera: Camera, history: ClueHistory, pickCard: PickCard, onPick: () => void, act: (action: Action) => void): Hand {
  const menu = document.querySelector<HTMLElement>('#card-actions')!;
  const [play, discard] = menu.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];
  const reason = menu.querySelector('small')!;
  /** Unseen buttons that stand for the cards, for the keyboard. */
  const keys = document.querySelector<HTMLElement>('#hand')!;
  const homes = slots.map((slot) => new Object3D().copy(slot, false));
  const point = new Vector3();
  let hand: number[] = [];
  let open = false;
  let chosen = -1;
  let opened = 0;
  /** Clicked, tapped or focused, so it stays open when the mouse moves on. */
  let pinned = false;
  /** Where the mouse is about to move the choice. */
  let next: number | undefined;
  let waiting = 0;
  /** Where the mouse was last, also while it isn't your turn. */
  let mouse: MouseEvent | undefined;

  /** Where a place just in front of the rail is on screen. */
  const onScreen = (x: number): Vector3 => {
    slots[0]!.parent!.localToWorld(point.set(x, 0, 0.15)).project(camera);
    return point.set(((point.x + 1) / 2) * innerWidth, ((1 - point.y) / 2) * innerHeight, 0);
  };
  function follow(): void {
    if (chosen < 0) return;
    // Your animal stands to the left of the first card.
    const least = onScreen(homes[0]!.position.x - 0.4).x;
    const { x, y } = onScreen(homes[chosen]!.position.x);
    const left = Math.min(innerWidth - menu.offsetWidth - 8, Math.max(least, x - menu.offsetWidth / 2));
    menu.style.translate = `${left}px ${Math.min(y + 10, innerHeight - menu.offsetHeight - 8)}px`;
    menu.style.setProperty('--tip', `${x - left}px`);
    requestAnimationFrame(follow);
  }

  function choose(slot: number, pin = false): void {
    clearTimeout(waiting);
    next = undefined;
    pinned = pin;
    if (slot === chosen) return;
    const idle = chosen < 0;
    if (!idle) history.look(hand[chosen]!, false);
    chosen = slot;
    menu.hidden = slot < 0;
    if (slot < 0) return;
    history.look(hand[slot]!, true);
    opened = performance.now();
    if (idle) follow();
  }

  /** Whether the mouse is on its way to the buttons, for example across the corner of the next card. */
  function towardsMenu(from: MouseEvent, { clientX, clientY }: MouseEvent): boolean {
    const { left, right, top } = menu.getBoundingClientRect();
    const down = clientY - from.clientY;
    const x = clientX + ((clientX - from.clientX) * (top - clientY)) / down;
    return down > 0 && x > left && x < right;
  }

  history.onHover = (event, order) => {
    const aiming = chosen >= 0 && !!mouse && towardsMenu(mouse, event);
    mouse = event;
    if (!open || pinned) return;
    const slot = order === undefined ? -1 : hand.indexOf(order);
    const target = (event.target as Element).closest('#card-actions') ? chosen : slot;
    if (target >= 0 && !aiming) return choose(target);
    if (target === next) return;
    clearTimeout(waiting);
    next = target;
    // Time to reach the buttons, or to cross the gap between two cards.
    if (target !== chosen) waiting = setTimeout(() => choose(target), target < 0 ? 220 : 130);
  };

  // At once, rather than on the next frame.
  menu.addEventListener('pointerenter', () => {
    clearTimeout(waiting);
    next = chosen;
  });

  const press = (type: 'play' | 'discard'): void => {
    // Too soon to have been meant for the button.
    if (performance.now() - opened > 200) act({ type, order: hand[chosen]! });
  };
  play.addEventListener('click', () => press('play'));
  discard.addEventListener('click', () => press('discard'));
  addEventListener('click', (event) => {
    if ((event.target as Element).closest('#card-actions, #hand')) return;
    const card = pickCard(event);
    const slot = open && card ? slots.indexOf(card) : -1;
    if (slot >= 0) onPick();
    const again = pinned && slot === chosen && (event as PointerEvent).pointerType === 'touch';
    choose(again ? -1 : slot, slot >= 0 && !again);
  });
  const leave = ({ relatedTarget }: FocusEvent): void => {
    if (!(relatedTarget as Element | null)?.closest('#card-actions, #hand')) choose(-1);
  };
  keys.addEventListener('focusout', leave);
  menu.addEventListener('focusout', leave);
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || chosen < 0) return;
    if (menu.contains(document.activeElement)) (keys.children[chosen] as HTMLElement).focus();
    choose(-1);
  });

  return {
    update(game, now) {
      choose(-1);
      hand = game.hands[0]!;
      open = now;
      discard.disabled = game.clueTokens === MOST_CLUES;
      reason.textContent = discard.disabled ? 'Clues are full' : '';
      slots.forEach((slot, i) => (slot.visible = i < hand.length));
      keys.replaceChildren(
        ...hand.map((_, slot) => {
          const key = document.createElement('button');
          key.type = 'button';
          key.disabled = !open;
          key.textContent = `Your card ${slot + 1}`;
          key.addEventListener('focus', () => choose(slot, true));
          key.addEventListener('click', () => play.focus());
          return key;
        }),
      );
      // The mouse can already be on a card when your turn starts.
      const card = open && mouse && pickCard(mouse);
      if (card) choose(slots.indexOf(card));
    },
    refill(slot, pile) {
      for (let i = slot; i < slots.length; i++) {
        slots[i]!.position.copy(homes[i + 1]?.position ?? pile);
        glide(slots[i]!, homes[i]!);
      }
    },
  };
}

interface Table {
  sample: Sample;
  history: ClueHistory;
  cards: Cards;
  discards: HTMLElement;
  camera: Camera;
  players: Players;
  bomb: Bomb;
  /** Burns the fuse down a step. */
  strike: () => void;
  pickCard: PickCard;
  launch: (color: SuitName) => void;
}

/** Stands in for the server in the look test. You take real turns, and your teammates only pass. */
export function runSample({ sample: { deck, start }, history, cards, discards, camera, players, bomb, strike, pickCard, launch }: Table): void {
  const find = (name: string): Object3D => cards.group.getObjectByName(name)!;
  const slots = start.hands[0]!.map((_, i) => find(`hand 0 ${i}`));
  let game: Game;
  let passing = 0;
  /** The card on its way from your hand. */
  let flying: Object3D | undefined;

  function startTurn(): void {
    const player = game.turn % start.hands.length;
    const over = bomb.strikes === STRIKES;
    players.setTurn(player);
    giver.startTurn(game, over ? 'The bomb blew up. Restart to play again' : player === 0 ? undefined : `${PLAYERS[player]}'s turn`);
    hand.update(game, player === 0 && !over);
    clearTimeout(passing);
    if (player === 0 || over) return;
    passing = setTimeout(() => {
      game = { ...game, turn: game.turn + 1 };
      startTurn();
    }, 1000);
  }

  function show(now: Game): void {
    game = now;
    showDiscards(discards, game.discardStacks.flat().map((order) => deck[order]!));
    cards.setLeft(deck.length - game.drawn);
    history.update(game);
    startTurn();
  }

  /** Turns over the card in a slot and moves it to its stack, or up and away to the discards. */
  function reveal(order: number, slot: Object3D, done: () => void): void {
    const stack = game.playStacks.findIndex((orders) => orders.includes(order));
    const card = (flying = cards.reveal(deck[order]!));
    const from = poseOf(slot);
    card.position.copy(from.position);
    card.quaternion.copy(from.quaternion);
    const to = stack < 0 ? from.clone() : poseOf(find(`stack ${stack}`));
    if (stack < 0) {
      to.position.add(new Vector3(-3, 3.5, -2));
      to.scale.setScalar(0.3);
    }
    glide(card, to, () => {
      card.removeFromParent();
      if (stack >= 0) cards.setTop(deck[order]!);
      done();
    });
  }

  function act(action: Action): void {
    const next = takeTurn(game, deck, action);
    if (!next || game.turn % start.hands.length !== 0 || bomb.strikes === STRIKES) return;
    const slot = 'order' in action ? game.hands[0]!.indexOf(action.order) : -1;
    show(next);
    if (!('order' in action)) return history.preview(next.clues.at(-1), 3000);
    const { type, order } = action;
    reveal(order, slots[slot]!, () => {
      if (type === 'discard') return;
      if (next.playStacks.flat().includes(order)) return launch(deck[order]![0]);
      strike();
      // The third wrong card ends the game.
      if (bomb.strikes === STRIKES) startTurn();
    });
    hand.refill(slot, slots[0]!.parent!.worldToLocal(poseOf(find('pile')).position));
  }

  const giver = makeGiver(history, deck, start.hands.length, act);
  const hand = makeHand(slots, camera, history, pickCard, giver.clear, act);

  function restart(): void {
    if (flying) stop(flying);
    flying?.removeFromParent();
    show(start);
    for (const stack of game.playStacks) cards.setTop(deck[stack.at(-1)!]!);
  }
  // Anything on the page that a restart should put back can listen for this event.
  addEventListener('restart', restart);
  document.querySelector('#confirm-restart button')!.addEventListener('click', () => dispatchEvent(new Event('restart')));
  document.querySelector<HTMLElement>('#corner')!.hidden = false;
  restart();
}
