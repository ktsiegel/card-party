// The waiting room: its code, who is in it, and their animals, until the host starts the game.
// index.html has its elements, and style.css its style.

import { MAX_PLAYERS, MIN_PLAYERS } from '@hanabi-live/game';
import { makeMoveButtons } from './avatar-actions.ts';
import type { Connection, View } from './connection.ts';
import { avatarSchema, type ErrorCode } from './messages.ts';
import { element, isolate } from './element.ts';
import { HATS, makeHatPicker } from './hat-picker.ts';
import { makeSettingPicker } from './setting-picker.ts';
import { isStopped, linkedRoom } from './start-screen.ts';
import { makeVariantPicker } from './variant-picker.ts';

type Room = NonNullable<View['room']>;
type Player = Room['players'][number];
type Animal = Player['avatar'];

const ANIMALS: Record<Animal, string> = {
  penguin: 'Penguin',
  bear: 'Bear',
  bunny: 'Bunny',
  dog: 'Dog',
  reindeer: 'Reindeer',
  tRex: 'T. Rex',
  hippo: 'Hippo',
  sheep: 'Sheep',
  fox: 'Fox',
  cow: 'Cow',
};
const ALONE = 'You need at least one friend here.';
const PROBLEMS: Partial<Record<ErrorCode, string>> = {
  avatarTaken: 'Someone just took that animal. Pick another.',
  notEnoughPlayers: ALONE,
};
/** After removing someone, the next player moves to their place, so a second press soon after would remove them too. */
const REMOVED = 1000;
/** How long the button says that the link is copied. */
const COPIED = 2500;

/**
 * Shows the lobby whenever this browser is in a room without a game. `startOver` runs when the
 * player presses "That's not me".
 */
export function showLobby(connection: Connection, lobby: HTMLElement, startOver: () => void): void {
  const find = <E extends HTMLElement>(selector: string) => lobby.querySelector<E>(selector)!;
  const [title, code, back, welcome] = [find('h1'), find('h1 b'), find('#back'), find('#back span')];
  const [copy, link] = [find('#copy'), find<HTMLInputElement>('#link')];
  const moves = find('#lobby-moves');
  const [animalPicker, waiting] = [find('#animals'), find('#no-place')];
  const [note, begin, sure, away] = [find('#waiting'), find('#begin'), find<HTMLDialogElement>('#sure'), find('#sure h2')];

  const picker = makeVariantPicker(connection, lobby);
  const showSetting = makeSettingPicker(connection, lobby);
  const preview = element('span');
  const showHat = makeHatPicker(connection, lobby, preview);

  let before: View = connection.view();
  /** This page came back to a seat, and didn't ask for a name. */
  let returned = false;
  let problem: string | undefined;

  const seats = Array.from({ length: MAX_PLAYERS }, () => element('li'));
  find('#seats').append(...seats);
  find('#lobby-moves div').append(...makeMoveButtons(connection)); // lobby-moves.ts shows what they do.
  const animals = avatarSchema.options.map((animal) => {
    const button = element('button', picture(animal), ANIMALS[animal]);
    button.setAttribute('type', 'button');
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') !== 'true') {
        connection.send({ type: 'chooseAvatar', avatar: animal });
      }
    });
    return { animal, button };
  });
  find('#animals div').append(...animals.map(({ button }) => button));

  function update(): void {
    const view = connection.view();
    const { status, room, latest } = view;
    if (view.code !== before.code) {
      returned = before.status === 'connecting';
      link.hidden = true;
    }
    if (room !== before.room) {
      problem = undefined;
    }
    if (before.game) {
      returned = false; // They came back to the game, not to the lobby.
    }
    // While the lobby is hidden, the start screen shows the errors. `gameNotStarted` is about a move or a restart
    // from just before everyone came back to the lobby.
    if (!lobby.hidden && latest !== before.latest && latest?.type === 'error' && latest.code !== 'gameNotStarted') {
      problem = PROBLEMS[latest.code] ?? 'Something went wrong. Try again.';
    }
    before = view;

    const appears = lobby.hidden;
    lobby.hidden = !room || !!view.game || isStopped(view) || !!linkedRoom(view);
    if (lobby.hidden || !room) {
      sure.close(); // While it is open, nothing else can be used.
      picker.close();
      showHat(undefined, false);
      return;
    }
    const connected = status === 'connected';
    /** Undefined if they watched the last game, and there is no place for them yet. */
    const you = room.seat === undefined ? undefined : room.players[room.seat];
    code.textContent = view.code!;
    back.hidden = !returned || !you;
    welcome.textContent = `Welcome back, ${you?.name}.`;
    find('#seats').className = room.setting; // At the river they float.
    seats.forEach((seat, i) => showSeat(seat, room, i, remove));
    waiting.hidden = room.watchers.length === 0;
    waiting.textContent = `Waiting for a place: ${room.watchers.map(isolate).join(', ')}`;
    animalPicker.hidden = moves.hidden = !you;
    for (const { animal, button } of animals) {
      const owner = room.players.find(({ avatar, holdsSeat }) => avatar === animal && holdsSeat);
      const taken = owner && owner !== you;
      button.setAttribute('aria-pressed', `${!!owner && owner === you}`);
      button.setAttribute('aria-disabled', `${!!taken || !connected}`);
      button.setAttribute('aria-label', taken ? `${ANIMALS[animal]}, taken by ${owner.name}` : ANIMALS[animal]);
    }

    if (you) putPicture(preview, you.avatar);
    showHat(you, connected);
    picker.show(room, connected);
    showSetting(room, connected);
    const isHost = room.seat === room.host;
    const alone = room.players.filter(({ holdsSeat }) => holdsSeat).length < MIN_PLAYERS;
    const missing = awayFrom(room);
    begin.hidden = !isHost;
    begin.setAttribute('aria-disabled', `${alone || !connected}`);
    say(
      !connected ? 'Reconnecting…'
      : problem ? problem
      : !you ? 'All five places are taken. You get one as soon as it’s free. Until then, you can watch.'
      : !isHost ? `Waiting for ${room.players[room.host]!.name} to start`
      : alone ? ALONE
      : '',
    );
    away.textContent = `Start while ${missing} away?`;
    if (!missing || !isHost || !connected) {
      sure.close();
    }
    if (appears) {
      title.focus(); // The button that led here is gone.
    }
  }

  let removed = -Infinity;
  function remove(name: string): void {
    if (performance.now() - removed >= REMOVED && connection.send({ type: 'removePlayer', name })) {
      removed = performance.now();
      title.focus(); // The button is about to go.
    }
  }

  /** Only a new text, or a screen reader would repeat it. */
  function say(text: string): void {
    if (note.textContent !== text) {
      note.textContent = text;
    }
  }

  const start = () => {
    sure.close();
    connection.send({ type: 'startGame' });
  };
  begin.addEventListener('click', () => {
    const { room } = connection.view();
    if (!room || begin.getAttribute('aria-disabled') === 'true') {
      return;
    }
    if (awayFrom(room)) {
      sure.showModal();
    } else {
      start();
    }
  });
  find('#anyway').addEventListener('click', start);
  find('#wait').addEventListener('click', () => sure.close());
  find('#back button').addEventListener('click', startOver);
  // To the start screen, which still has their name. The room stays for the others, and the code lets them back in.
  find('#exit').addEventListener('click', () => connection.forgetSeat());

  let timer: ReturnType<typeof setTimeout> | undefined;
  copy.addEventListener('click', async () => {
    const invite = `${location.origin}${location.pathname}#${connection.view().code}`;
    try {
      await navigator.clipboard.writeText(invite);
      copy.textContent = 'Link copied';
      clearTimeout(timer);
      timer = setTimeout(() => (copy.textContent = 'Copy invite link'), COPIED);
    } catch {
      // The browser refused, or has no clipboard. Then the player copies it by hand.
      link.value = invite;
      link.hidden = false;
      link.select();
    }
  });

  window.addEventListener('hashchange', update);
  connection.subscribe(update);
  update();
}

/** A place for an animal's picture. They are all in one file, side by side in the order of `avatarSchema`. The file for the river is alike. */
function picture(animal: Animal): HTMLElement {
  const place = element('span');
  putPicture(place, animal);
  return place;
}

function putPicture(place: HTMLElement, animal: Animal): void {
  place.style.setProperty('--nth', `${avatarSchema.options.indexOf(animal)}`);
}

/** Only changes what is new, so that a screen reader says just that. The host can `remove` the others. */
function showSeat(seat: HTMLElement, { players, seat: yours, host }: Room, i: number, remove: (name: string) => void): void {
  // After a minute away, someone's place is open, unless they left during the game. They get it back if they return in time.
  const player = players[i]?.holdsSeat ? players[i] : undefined;
  const tags = player ? [i === yours && 'You', i === host && 'Host', !player.connected && 'Away'].filter(Boolean) : [];
  const removable = !!player && yours === host && i !== yours;
  const shown = JSON.stringify([player, tags, removable]);
  if (seat.dataset.shown === shown) {
    return;
  }
  seat.dataset.shown = shown;
  seat.className = !player ? 'open' : [i === yours && 'you', !player.connected && 'away'].filter(Boolean).join(' ');
  const stand = element('div');
  if (player) {
    const animal = picture(player.avatar);
    animal.setAttribute('role', 'img');
    animal.setAttribute('aria-label', player.hat ? `${ANIMALS[player.avatar]}, ${HATS[player.hat]}` : ANIMALS[player.avatar]);
    stand.append(animal);
  }
  if (removable) {
    const button = element('button', '×');
    button.setAttribute('type', 'button');
    button.setAttribute('aria-label', `Remove ${player.name}`);
    button.setAttribute('title', `Remove ${player.name}`);
    button.addEventListener('click', () => remove(player.name));
    stand.append(button);
  }
  // `bdi` keeps a right-to-left name from reordering the rest.
  const name = player ? element('p', element('bdi', player.name), element('small', tags.join(', '))) : element('p', 'Open');
  seat.replaceChildren(stand, name);
}

/** Such as "Ben is" or "Ben and Cleo are". */
function awayFrom({ players }: Room): string | undefined {
  const names = players.filter(({ connected, holdsSeat }) => !connected && holdsSeat).map(({ name }) => name);
  return names.length === 0 ? undefined : `${new Intl.ListFormat('en').format(names)} ${names.length === 1 ? 'is' : 'are'}`;
}
