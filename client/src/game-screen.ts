// A game: puts its state on the table, and its panels and buttons over the picture. index.html has their elements.

import { CardStatus } from '@hanabi-live/game';
import { showAvatarActions } from './avatar-actions.ts';
import { showCardActions } from './card-actions.ts';
import { showCardDrag } from './card-drag.ts';
import { showCardNotes } from './card-notes.ts';
import { showClues } from './clues.ts';
import type { Connection, Game, View } from './connection.ts';
import { followName, showDing } from './ding.ts';
import { isOver, isWon, showEnding, strikesOf } from './ending.ts';
import { showGiving } from './giving.ts';
import { makeHistoryTabs } from './history-tabs.ts';
import type { Avatar, AvatarAction, Hat } from './messages.ts';
import { makeNotes } from './notes.ts';
import { isAway, isBlindPlay, landingTime, showPanels, showTurns } from './panels.ts';
import { pastOf, showPast } from './past.ts';
import { makePinchZoom } from './pinch-zoom.ts';
import { makeQueue, showQueue } from './queue.ts';
import { makeRehearsal, PLAYERS } from './rehearsal.ts';
import { showRestart } from './restart.ts';
import { showRules } from './rules-panel.ts';
import { MOVES } from './scene/animals/moves.ts';
import { makeSeats } from './scene/animals/seats.ts';
import { makeBomb, STRIKES } from './scene/bomb/bomb.ts';
import { type Cards, makeCards } from './scene/cards.ts';
import { makeClueArrows } from './scene/clue-arrows.ts';
import { makeDropMark } from './scene/drop-mark.ts';
import { LIFETIME, makeFireworks, RISE } from './scene/fireworks.ts';
import { makeHands, type Seen, seatFrom, WAIT } from './scene/hands.ts';
import type { Layout } from './scene/layout.ts';
import { makeNoteTags } from './scene/note-tags.ts';
import { makePointer } from './scene/pointer.ts';
import { TRIAL } from './scene/quality.ts';
import { makeRain } from './scene/rain.ts';
import { makeSnowballs } from './scene/snowball.ts';
import type { GameScene } from './scene/scene.ts';
import type { Panel } from './scene/setting.ts';
import { makeTableFlip } from './scene/table-flip.ts';
import { makeTablePieces, type TablePieces } from './scene/table-pieces.ts';
import { makeTableView } from './scene/table-view.ts';
import { showSnowball } from './snowball.ts';
import { soundOf, type Sounds } from './sound.ts';
import { isStopped, linkedRoom } from './start-screen.ts';
import { turnTime } from './turn-times.ts';
import { onViewingAngle } from './viewing-angle.ts';
import { onlookersOf, showChooser, showWatching } from './watching.ts';
import { LAST, makeWinShow } from './win-show.ts';

/** How long the note about a refused move stays, in milliseconds. */
const NOTE = 6000;
/** How long the end of the game waits, in seconds, so that everyone sees the last firework and the cheers first, or the bomb and the first tears after it. */
const [FIREWORK, BLAST] = [4.5, 6.5];
/** Seconds from the blast until everyone sobs, once the fire is out of the way. */
const SHOCK = 1.2;
/**
 * After a score that isn't perfect, everyone is angry and then says nope: how many seconds until the second starts, and until
 * the score. The hippo is the slowest, and is just done with each by then.
 */
const [ANGER, SULK] = [3.7, 6.6];
/** The trumpet for a lost card, so that the music of the end doesn't start over it. */
const TRUMPET = 2.4;
/** Without a game, the table is laid as in the lobby's design. `sky` makes room for the screens above it on a phone. */
const LOBBY = { players: PLAYERS, sky: 4.2 };

/** What one part of the page sees of the connection, which can be later than it happens. */
function makeFeed() {
  let view: View = { status: 'connecting' };
  const listeners = new Set<() => void>();
  return {
    view: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show(next: View): void {
      if (next === view) return;
      view = next;
      for (const listener of listeners) {
        try {
          listener();
        } catch (error) {
          console.error(error); // One broken panel must not stop the others, or the picture.
        }
      }
    },
  };
}

/** Everyone with their animal, clockwise from you. The room can have the order of the next game already, so this goes by name. */
function animalsOf({ players, seat }: Game, room: View['room']): { avatar: Avatar; hat: Hat | undefined; name: string }[] {
  const names = [...players.slice(seat), ...players.slice(0, seat)];
  return names.flatMap((name) => {
    const player = room?.players.find((each) => each.name === name);
    return player ? { avatar: player.avatar, hat: player.hat, name } : [];
  });
}

/** The suit whose stack a card completed, or -1. */
const suitCompletedBy = ({ state, variant }: Game, order: number): number =>
  state.playStacks.findIndex((stack) => stack.length === variant.stackSize && stack.at(-1) === order);

/**
 * The cards of the latest moves that lowered the best score that was still possible: the last of their kind, and still
 * needed. Only those that everyone saw, so none that went into the hole.
 */
const lostBetween = (last: Game, { state, shown }: Game): number[] =>
  state.discardStacks.flat().filter((order) => {
    const card = shown[order];
    return card && !last.state.discardStacks.flat().includes(order) && last.state.cardStatus[card.suitIndex]?.[card.rank] === CardStatus.Critical;
  });

/** Who played the wrong card that brought so many strikes. */
function strikerOf({ state }: Game, strikes: number): number | undefined {
  const wrong = state.log.filter((entry) => entry.type === 'play' && entry.action.type === 'misplay')[strikes - 1];
  return wrong?.type === 'play' ? wrong.action.playerIndex : undefined;
}

/** Seconds until an animal that throws a snowball has its paws in the snow. */
const SCOOP = 0.45;

/** Shows the game whenever this browser is in one, and a table without cards otherwise. Call it once per page. */
export function showGame(connection: Connection, scene: GameScene, canvas: HTMLCanvasElement, sounds: Sounds): void {
  const find = <E extends HTMLElement>(id: string) => document.querySelector<E>(`#${id}`)!;
  const [discards, giving, trouble] = [find('discards'), find('giving'), find('trouble')];
  const [turns, clues] = [find<HTMLDetailsElement>('turns'), find<HTMLDetailsElement>('clues')];
  const history = find('history');
  const panels = [discards, clues, turns, giving];
  const lobby = find('lobby');
  const note = find('restart-note');
  /** Where the panel for giving a clue was on your last turn. */
  let asked: { left: number; top: number; right: number; bottom: number } | undefined;

  // Each adds a step to the frame, in this order: the camera, the animals, what moves, then the bomb below.
  const table = makeTableView(scene);
  const seats = makeSeats(scene, table);
  const fireworks = makeFireworks(scene);
  const winShow = makeWinShow(fireworks);
  const hands = makeHands(scene, table, land);
  const pointer = makePointer(scene, (order) => hands.find(order) ?? set?.pieces.find(order));
  const clueArrows = makeClueArrows(scene, hands, pointer);
  const notes = makeNotes(connection);
  const noteTags = makeNoteTags(hands, notes);
  const dropMark = makeDropMark();
  scene.cards.add(dropMark.group);
  const bomb = makeBomb(scene.setting, { loose: [scene.cards], animals: seats.solids });
  scene.effects.add(bomb.group);
  const flip = makeTableFlip(scene, bomb.group, seats.solids);
  const rain = makeRain(scene);
  const snowballs = makeSnowballs(scene, seats, (sound) => sounds.play(`snowball-${sound}`));
  const rehearse = makeRehearsal(scene, table, seats);

  /** Who has just played a wrong card in the snow, where the snowman throws something at them once the bomb is quiet. */
  let scolded: number | undefined;
  let dodging: ReturnType<typeof showSnowball> | undefined;

  /** The game as it is now, at once. */
  const now = makeFeed();
  /** The one on the table, at once, for your own moves. It can be from an earlier turn, see `lookBack`. */
  const laid = makeFeed();
  /** Without the discards that haven't left the picture yet. Those that the bomb blows up with the table never do. */
  const landed = makeFeed();
  /** Only a game that is over, once nothing moves any more. */
  const ended = makeFeed();
  const unfinished: View = { status: 'connected' };

  /** The one on the table: `live`, or `past` while the player looks back. */
  let game: Game | undefined;
  let live: Game | undefined;
  let past: Game | undefined;
  /** What the seats show, as text to compare. */
  let seated = '[]';
  /** The same of those who watch. */
  let onlooking = '[]';
  /** The same for the lobby. */
  let rehearsed = '[]';
  /** Kept for the next game of the same variant. */
  let set: { recipe: string; cards: Cards; pieces: TablePieces } | undefined;
  /** The layout that the bomb and the pieces have their places in. */
  let layout: Layout | undefined;
  /** Where the lobby's animals float, as text to compare. */
  let floating = '[]';
  /** Seconds at the full rate that a new game still gets, see `TRIAL`. */
  let trial = 0;
  /** Seconds that the end of the game still waits. */
  let wait = 0;
  /** Seconds that the firework of a completed stack, or those for a win, still burn. */
  let burning = 0;
  /** Where discards were last in the picture, by their order. */
  const seen = new Map<number, Seen>();
  /** Cards that will be missed once they land in the discards. */
  let lost: number[] = [];
  /** The game ended while this browser watched, short of the highest score but without a blast. Everyone's anger is still to come. */
  let sad = false;
  /** They have shown it since, and the music that comes with the score is still to come. */
  let sulking = false;
  /** The bomb was struck for the last time, and hasn't blown up yet. */
  let blast = false;
  /** What everyone is about to do by themselves over the end of the game, and how many seconds after what comes before it. */
  let feelings: { action: AvatarAction; seconds: number }[] = [];
  /** Whose time is shown, by their seat. */
  let timed: number | undefined;
  let handled: View['latest'];
  /** A move is on its way to the server. */
  let moving = false;
  let refused = false;
  let forgetting: ReturnType<typeof setTimeout> | undefined;
  /** Where those are who are about to jump, as someone else flips the table. */
  let startled: number[] = [];
  /** Someone prefers reduced motion. */
  let still = false;
  /** How many seconds everyone walked to their places for, when they were last seated. */
  let walking = 0;

  /** Like the connection's own, for moves. */
  function sendMove(message: Parameters<Connection['send']>[0]): boolean {
    if (flip.running) return false; // That game is over.
    moving = connection.send(message);
    refuse(false);
    return moving;
  }

  function refuse(yes: boolean): void {
    clearTimeout(forgetting);
    if (yes) forgetting = setTimeout(() => refuse(false), NOTE);
    refused = yes;
    report();
  }

  /** Only a new text, or a screen reader would repeat it. */
  function report(): void {
    const text =
      !game ? ''
      : connection.view().status !== 'connected' ? 'Reconnecting…'
      : refused ? 'That move didn’t go through. Try again.'
      : '';
    if (trouble.textContent !== text) trouble.textContent = text;
  }

  function cardsFor({ variant }: Game): Cards {
    if (set?.recipe !== variant.recipe) {
      hands.show();
      set?.pieces.group.removeFromParent();
      set?.pieces.dispose();
      set?.cards.together.removeFromParent();
      set?.cards.dispose();
      const cards = makeCards(variant);
      set = { recipe: variant.recipe, cards, pieces: makeTablePieces(variant, cards) };
      scene.cards.add(set.pieces.group);
      // Not with the cards, as the bomb takes copies of all that is there.
      scene.effects.add(cards.together);
    }
    return set.cards;
  }

  function showPieces(): void {
    if (!set) return;
    set.pieces.group.visible = !!game;
    if (game) set.pieces.show(game, table.layout, hands.leaving);
  }

  function land(order: number, from: Seen): void {
    showPieces();
    if (!game) return;
    if (game.state.discardStacks.some((stack) => stack.some((each) => each === order))) {
      // From here, the panels show it on its way.
      seen.set(order, from);
      const time = landingTime();
      sounds.play('card-discard', time);
      if (lost.includes(order)) sounds.play('danger-discard', time);
      wait = Math.max(wait, time + (lost.includes(order) ? TRUMPET : 0.5));
      return;
    }
    sounds.play('card-play');
    const suit = suitCompletedBy(game, order);
    if (suit < 0) return;
    wait = FIREWORK;
    burning = LIFETIME;
    // Not while another stack is still to be completed. A wrong card may still wait for the bomb.
    const last = game.state.log.findLast((entry) => entry.type === 'play');
    if (isWon(game) && last?.action.order === order && !game.state.playStacks.flat().some((each) => hands.leaving.has(each))) {
      winShow.start(game.variant, suit);
      feelings = [{ action: 'yay', seconds: RISE }];
      burning += LAST;
      if (scene.setting.celebrate) sounds.celebrate();
      else for (const each of ['win-fireworks', 'win-music'] as const) sounds.play(each);
    } else {
      fireworks.launch(game.variant, suit);
      if (scene.setting.celebrate) sounds.celebrate();
      else sounds.play('firework');
    }
  }

  /** What is heard at once when moves come in, and what will be once their cards land. */
  function hear(last: Game, next: Game): void {
    if (next.state.cardsRemainingInTheDeck < last.state.cardsRemainingInTheDeck) sounds.play('card-draw', WAIT / 1000);
    const news = next.state.log.slice(last.state.log.length);
    if (news.some(({ type }) => type === 'clue')) sounds.play('clue');
    if (news.some(isBlindPlay)) sounds.play('blind');
    lost.push(...lostBetween(last, next));
    // Where wrong cards are hidden, everyone still sees when too few were played.
    sad ||= news.some((entry) => entry.type === 'gameOver' && entry.endCondition !== 'strikeout' && entry.score < next.variant.maxScore);
  }

  /**
   * Giving a clue waits until a completed stack's firework is out, from the moment that its last card is played. On phones,
   * the other panels don't take its room meanwhile.
   */
  function makeWay(): void {
    const watching = burning > 0 || (!!game && [...hands.leaving.keys()].some((order) => suitCompletedBy(game!, order) >= 0));
    clueing.hold(watching);
    find('panels').classList.toggle('low', watching);
  }

  let shown: { view: View; leaving: string } | undefined;
  function showLanded(): void {
    const view = laid.view();
    const leaving = [...hands.leaving.keys()].join();
    if (view === shown?.view && leaving === shown.leaving) return;
    shown = { view, leaving };
    if (!game || !leaving) return landed.show(view);
    const discardStacks = game.state.discardStacks.map((stack) => stack.filter((order) => !hands.leaving.has(order))) as readonly unknown[] as Game['state']['discardStacks'];
    landed.show({ ...view, game: { ...game, state: { ...game.state, discardStacks } } });
  }

  /** Where the lobby's animals lie on the water, in a setting where they float, and where more could. */
  function findFloating(): Panel[] {
    const places = scene.setting.sit && !lobby.hidden ? lobby.querySelectorAll('#seats div') : [];
    return Array.from(places, (place) => {
      const { left, right, bottom, height } = place.getBoundingClientRect();
      // As if it isn't scrolled, or the table would move along.
      const end = Math.round(bottom + lobby.scrollTop);
      // As high as the dark water under them in style.css.
      return { left: Math.round(left), right: Math.round(right), top: Math.round(end - height * 0.35), bottom: end };
    });
  }

  /** The moon and the fireworks keep clear of the panels. */
  function layTable(): void {
    fireworks.arrange(game ? panels.filter(({ hidden }) => !hidden).map((panel) => panel.getBoundingClientRect()).filter(({ width }) => width) : []);
    if (!game) {
      const places = findFloating();
      floating = JSON.stringify(places);
      return table.show(LOBBY.players, { sky: LOBBY.sky, floating: places });
    }
    // The panels change with every turn, but the moon stays: it keeps clear of the most room
    // that the sides take, and of giving a clue.
    if (!giving.hidden && !giving.querySelector('details')!.hidden) {
      // Also what is above it on a phone.
      const { left, right, bottom } = giving.getBoundingClientRect();
      asked = { left, right, bottom, top: discards.getBoundingClientRect().top };
    }
    const height = parseFloat(getComputedStyle(history).maxHeight);
    const lists = [clues, turns].map((list) => list.getBoundingClientRect()).filter(({ width }) => width);
    // In large windows the clues and the turns are side by side. In others one of them shows, or only their tabs.
    const shown = lists.length ? lists : [history.getBoundingClientRect()];
    const { left, top, right } = discards.getBoundingClientRect();
    const sides = [
      { left, top, right, bottom: top + height },
      { left: Math.min(...shown.map((list) => list.left)), top, right: Math.max(...shown.map((list) => list.right)), bottom: top + height },
    ];
    find('panels').classList.toggle('five', game.players.length === 5);
    table.show(game.players.length, { panels: asked ? [...sides, asked] : sides, watching: !!game.watching });
  }

  /**
   * Whoever restarts a game that isn't over flips the table. Until all has come down, the old game stays on the page, and
   * then the new one is dealt. Nobody sees it in a hidden tab, or with reduced motion.
   */
  function flipTable(player: number): void {
    note.classList.remove('flipped');
    if (!game || isOver(live) || bomb.strikes === STRIKES || still || document.hidden) return;
    const by = seatFrom(game.seat, player, game.players.length);
    const stand = table.layout.players[by];
    if (!stand || table.layout.players.length !== game.players.length) return;
    // Whatever was still moving is in its place first.
    hands.skip();
    showLanded();
    pinch.showWhole();
    flip.start(stand, table.layout);
    layout = table.layout;
    clueArrows.show(undefined);
    noteTags.show(undefined);
    // The arrow points at whoever did it.
    seats.setTurn(by);
    seats.play(by, 'flip');
    note.classList.add('flipped');
    startled = everyone().filter((place) => place !== by);
    sounds.play('table-flip');
  }

  /** The table is whole again, and shows what has happened since. */
  function endFlip(): void {
    if (!flip.running) return;
    flip.stop();
    startled = [];
    update(true);
  }

  /** After a flip, the new game is dealt even if someone who didn't see the flip has moved in it already. */
  function update(flipped = false): void {
    const view = connection.view();
    // The start screen is there instead.
    const next = isStopped(view) || linkedRoom(view) ? undefined : view.game;
    if (flip.running) {
      if (next && view.status === 'connected') return;
      return endFlip();
    }
    const restarted = view.latest !== handled && view.latest?.type === 'restarted' ? view.latest : undefined;
    if (moving && view.latest !== handled && view.latest?.type === 'error') {
      moving = false;
      refuse(true);
    }
    handled = view.latest;
    if (next !== live) {
      // It got lost with the connection, which came back to the same turn.
      const vanished = moving && !!next && next.number === live?.number && next.state.turn.turnNum === live.state.turn.turnNum;
      moving = refused = false;
      if (vanished) refuse(true);
      // Also after coming back to the same game.
      const another = next?.metadata !== live?.metadata;
      if (past && (another || isOver(next))) {
        // Back to before the last move first, so that everyone sees the end.
        past = undefined;
        lay(live);
      }
      if (!another && live && next) hear(live, next);
      const dealt = !!next && next.number !== live?.number && (flipped || next.state.turn.turnNum === 0);
      live = next;
      lay(past ?? live, dealt);
      if (another) {
        wait = burning = 0;
        lost = [];
        sad = sulking = false;
        sounds.hush();
        // Tells everyone that a new game has started, also after a restart, which looks much the same.
        if (dealt) sounds.play('deal', walking);
        seats.rest();
        winShow.stop();
        layTable();
        pinch.showWhole();
        if (game) {
          pinch.showHint();
          trial = TRIAL;
        }
      }
    }
    if (!game && JSON.stringify(findFloating()) !== floating) layTable();
    const animals = seatAll();
    const others = game ? onlookersOf(view.room) : [];
    if (JSON.stringify(others) !== onlooking) seats.watch(others);
    onlooking = JSON.stringify(others);
    seats.setAway(animals.flatMap(({ name }, i) => ((i > 0 || game!.watching) && isAway(name, view.room) ? i : [])));
    const coming = game ? [] : (view.room?.players.map(({ avatar, hat }) => ({ avatar, hat })) ?? []);
    if (JSON.stringify(coming) !== rehearsed) rehearse(coming);
    rehearsed = JSON.stringify(coming);
    const current = game?.state.turn.currentPlayerIndex ?? undefined;
    seats.setTurn(game && current !== undefined ? seatFrom(game.seat, current, game.players.length) : undefined);
    report();
    makeWay();
    now.show({ ...view, game: live });
    laid.show({ ...view, game });
    if (restarted) flipTable(restarted.seat);
  }

  /** The places of all animals in the picture: the players, and then those who watch. */
  const everyone = (): number[] => [...(game?.players ?? []), ...onlookersOf(connection.view().room)].map((_, place) => place);

  /** Seats everyone who plays. With `walk`, whoever has another place now goes there first, which takes `walking` seconds. */
  function seatAll(walk = false): ReturnType<typeof animalsOf> {
    const animals = game ? animalsOf(game, connection.view().room) : [];
    if (JSON.stringify(animals) !== seated) walking = seats.show(animals, walk);
    seated = JSON.stringify(animals);
    return animals;
  }

  /** Puts a game on the table. What is new in the same one moves there, and another one is in place at once, unless it is `dealt` now. */
  function lay(next: Game | undefined, dealt = false): void {
    if (next === game) return;
    const another = next?.metadata !== game?.metadata;
    game = next;
    if (another) {
      seen.clear();
      blast = false;
      feelings = [];
      rain.stop();
      snowballs.stop();
      scolded = undefined;
      bomb.show(game ? strikesOf(game) : 0); // First, as this also puts a broken table back.
    }
    bomb.secret = !!game?.variant.throwItInAHole;
    // The blast shakes the camera more from close by.
    if (game && bomb.strikes < STRIKES && strikesOf(game) === STRIKES) pinch.showWhole();
    walking = 0;
    if (dealt) seatAll(!still && !document.hidden);
    hands.show(game && { game, cards: cardsFor(game) }, dealt ? walking : undefined);
    clueArrows.show(game);
    noteTags.show(game);
    showPieces();
  }

  /** Shows the table as it was after so many turns, or as it is now. Moves that come in meanwhile wait, but not the last one. */
  function lookBack(turns?: number): void {
    past = live && turns !== undefined && turns < live.earlier.length ? pastOf(live, turns) : undefined;
    lay(past ?? live);
    update();
    showLanded();
  }

  /** Nothing of the last move is still to be seen, and the bomb is quiet. */
  const isCalm = (): boolean => !bomb.burning && !hands.moving && (!game || bomb.strikes >= strikesOf(game));

  scene.onFrame((frame) => {
    still = frame.still;
    if (flip.over || (flip.running && (still || table.layout !== layout))) endFlip();
    if (table.layout !== layout) {
      layout = table.layout;
      bomb.place(layout.bomb);
      showPieces();
    }
    // First the bomb, and then the wrong card goes to the discards, unless it blows up with the table.
    const calm = !bomb.burning && !hands.moving;
    const due = !!game && bomb.strikes < strikesOf(game);
    if (calm && due) {
      bomb.strike();
      sounds.play('fuse');
      blast = bomb.strikes === STRIKES;
      if (blast) wait = BLAST;
      scolded = scene.setting.snowballs && !isOver(game!) ? strikerOf(game!, bomb.strikes) : undefined;
    } else if (calm && bomb.strikes < STRIKES) {
      hands.discardWrong();
      if (game && scolded !== undefined) {
        snowballs.throwFromAside(seatFrom(game.seat, scolded, game.players.length));
        sounds.play('snowball-scoop', SCOOP);
        scolded = undefined;
      }
    }
    dodging?.warn(snowballs.comesAt(0));
    const moving = bomb.update(frame) || flip.running;
    flip.update(frame);
    if (startled.length && flip.heaved) {
      for (const place of startled) seats.play(place, 'startle');
      startled = [];
    }
    if (blast && bomb.exploded) {
      sounds.play(scene.setting.dry ? 'explosion-dry' : 'explosion');
      blast = false;
      feelings = [{ action: 'sob', seconds: SHOCK }];
    } else if (feelings[0] && (feelings[0].seconds -= frame.delta) <= 0) {
      const { action } = feelings.shift()!;
      act(action, everyone(), action === 'sob');
    }
    scene.camera.position.add(bomb.shake).add(flip.shake);

    showLanded();
    const time = game && timed !== undefined ? turnTime(now.view(), timed) : undefined;
    seats.setTime(time === undefined ? undefined : { seat: seatFrom(game!.seat, timed!, game!.players.length), time });
    winShow.update(frame);
    wait -= frame.delta;
    burning -= frame.delta;
    makeWay();
    queue.tick();
    // The end waits while someone looks back, and once it is there, style.css hides it.
    if (past) return;
    const settled = isOver(game) && calm && !due && (bomb.strikes === STRIKES || !hands.leaving.size) && wait <= 0;
    if (settled && sad) {
      feelings = [{ action: 'angry', seconds: 0 }, { action: 'nope', seconds: ANGER }];
      wait = SULK;
      sad = false;
      sulking = true;
    }
    const done = settled && wait <= 0;
    ended.show(done ? now.view() : unfinished);
    if (done && sulking) sounds.play('imperfect-end');
    if (done) sulking = false;
    trial -= frame.delta;
    return moving || trial > 0;
  });

  /**
   * Makes the animals in some places act, with a sound that they share only once. `long` makes it last twice as long, and the sound comes again.
   * Once all of them cry, the sky does too, for as long.
   */
  function act(action: AvatarAction, places: number[], long = false): void {
    for (const place of places) seats.play(place, action, long);
    if (action === 'sob' && seats.allCry()) rain.pour(bomb.exploded, long);
    const { room } = connection.view();
    const animals = game ? [...animalsOf(game, room), ...onlookersOf(room)] : [];
    for (const sound of new Set(places.map((place) => soundOf(action, animals[place]?.avatar)))) {
      if (!sound) continue;
      sounds.play(sound);
      if (long) sounds.play(sound, MOVES[action].end);
    }
  }

  const pinch = makePinchZoom(scene, table, canvas, find('whole-table'), find('pinch-hint'));
  const queue = makeQueue(now, sendMove, () => flip.running || !!past || !isCalm() || hands.leaving.size > 0 || wait > 0);
  const player = { ...laid, send: sendMove };
  const cardMoves = showCardActions(player, scene, hands, canvas, find('hand'), find('card-actions'), queue);
  showCardDrag(laid, scene, hands, table, canvas, cardMoves, discards, dropMark);
  showPanels(landed, discards, find('clues-left'), seen);
  showTurns(now, turns);
  showPast(laid, now, find('past'), turns, lookBack);
  const cardNotes = showCardNotes(landed, scene, hands, notes, canvas, find('card-note'), find<HTMLDialogElement>('write-note'));
  const people = {
    at(x: number, y: number, reach?: number) {
      const place = seats.at(x, y, reach);
      return game && place !== undefined ? (game.seat + place) % game.players.length : undefined;
    },
    highlight: (who: number | undefined) => seats.setPicked(game && who !== undefined ? seatFrom(game.seat, who, game.players.length) : undefined),
    time: (who: number | undefined) => void (timed = who),
  };
  showClues(landed, clues, turns, discards, canvas, pointer, hands.empathize, people, cardNotes, makeHistoryTabs(history));
  notes.subscribe(() => noteTags.show(game));
  const clueing = showGiving(player, giving, find<HTMLButtonElement>('queue-move'), pointer.point, queue);
  showQueue(queue, now, scene, hands, canvas, find('queued'), find('next-tag'));
  const bell = find<HTMLButtonElement>('ding');
  showDing({ ...now, send: connection.send }, bell, find('dinged'), sounds);
  // Not while you look back, as the name of another player is lit then.
  followName(bell, scene, seats, () => {
    const current = past ? undefined : game?.state.turn.currentPlayerIndex;
    return game && typeof current === 'number' ? seatFrom(game.seat, current, game.players.length) : undefined;
  });
  showAvatarActions({ ...now, send: connection.send }, find<HTMLDetailsElement>('moves'), (place, action) => act(action, [place]));
  dodging = showSnowball({ ...now, send: connection.send }, find<HTMLDetailsElement>('moves'), canvas, people, (place, to) => {
    snowballs.throwAt(place, to);
    sounds.play('snowball-scoop', SCOOP);
  }, (place) => seats.play(place, 'duck'));
  // Another tab may have the seat now, which this one doesn't know while it isn't connected or shows the start screen.
  const leave = () => {
    if (game && connection.view().status === 'connected') connection.forgetSeat();
  };
  showWatching(now, find('watching'), leave);
  showChooser({ ...now, send: connection.send }, find<HTMLDialogElement>('choose-animal'), leave);
  showRules(now, find('how'), find<HTMLDialogElement>('how-panel'));
  showRestart({ ...now, send: connection.send }, find('restart'), find('play-again'), find<HTMLDialogElement>('confirm-restart'), note);
  showEnding(ended, find<HTMLDialogElement>('ending'), find('leave'), leave);

  const sizes = new ResizeObserver(layTable);
  for (const panel of panels) sizes.observe(panel);
  document.addEventListener('visibilitychange', () => document.hidden && endFlip());
  window.addEventListener('hashchange', () => update());
  window.addEventListener('resize', () => {
    asked = undefined;
    layTable();
  });
  onViewingAngle(layTable);
  connection.subscribe(() => update());
  layTable();
  update();
}
