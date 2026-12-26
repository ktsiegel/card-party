// Keeps the page connected to the server, and works out the current game from what it sends.

import {
  addVariant,
  type GameMetadata,
  type GameState,
  gameReducer,
  getDefaultMetadata,
  getInitialGameState,
  type KnownCardIdentity,
  type NumPlayers,
  type PlayerIndex,
  toGameAction,
  type Variant,
} from '@hanabi-live/game';
import { type ClientMessage, readServerMessage, seatTokenSchema, type ServerMessage } from './messages.ts';

type Received<Type extends ServerMessage['type']> = Extract<ServerMessage, { type: Type }>;

export interface Game {
  /** Goes in `move`, `restart` and `returnToLobby` messages. */
  readonly number: number;
  /** Yours. If you are only `watching`, it is the player that you see the table from. For whether it is you, use `isYou`. */
  readonly seat: PlayerIndex;
  /** You joined during the game. You see every hand, and can't do anything but move your animal. */
  readonly watching?: boolean;
  /** Names, by seat. Other people typed them: show them only with `textContent` or on a canvas. */
  readonly players: readonly string[];
  readonly variant: Variant;
  /** What hanabi-live's rules functions need besides the state. Its player names are made up. */
  readonly metadata: GameMetadata;
  /**
   * The hands, stacks, discards, clues and so on, from hanabi-live's rules. Cards are numbers, in
   * the order they were drawn. For what a card is, use `shown`: `state.deck` also names your own
   * cards once their clues leave one possibility.
   */
  readonly state: GameState;
  /**
   * What the server said each card is, by number. Your own cards are missing until you play or
   * discard them. In Throw It in a Hole, those you played can stay missing.
   */
  readonly shown: Readonly<Partial<Record<number, KnownCardIdentity>>>;
  /** What this browser knew before each turn, from the deal on. The first is after 0 turns. */
  readonly earlier: readonly Pick<Game, 'state' | 'shown'>[];
  /** Only while the player looks back, see past.ts: this is the game as it was after so many turns. */
  readonly past?: number;
}

/** Whether a seat is the one of the player at this browser. */
export const isYou = ({ seat: yours, watching }: Pick<Game, 'seat' | 'watching'>, seat: number | undefined): boolean => !watching && seat === yours;

export interface View {
  /**
   * `connecting` is also after a drop, when the rest of the view stays as it was. After the last
   * two, the page stops trying and must be reloaded.
   */
  readonly status: 'connecting' | 'connected' | 'openedElsewhere' | 'outdated';
  readonly code?: string | undefined;
  readonly room?: Received<'room'> | undefined;
  readonly game?: Game | undefined;
  /** How long it had been each player's turn in `game`, by seat, in milliseconds, and when that was by this browser's clock. */
  readonly turnTimes?: { readonly times: readonly number[]; readonly at: number } | undefined;
  /**
   * The last thing that happened, already part of `game`. Animate `gameEvents`, but not
   * `gameStarted`, which can be a whole history. A refused move is an `error`.
   *
   * It stays the same object when something else changes, such as `room`. So in the listener,
   * compare it with the last one you handled.
   */
  readonly latest?:
    | Received<'gameStarted' | 'gameEvents' | 'avatarAction' | 'watcherAction' | 'snowball' | 'duck' | 'dinged' | 'restarted' | 'returnedToLobby' | 'error'>
    | undefined;
}

export interface Connection {
  /** The current view. It is replaced, never changed. */
  view(): View;
  /** Calls the listener after every change, once per message. Returns a function that stops it. */
  subscribe(listener: () => void): () => void;
  /** Returns false, and sends nothing, unless `status` is `connected`. */
  send(message: Exclude<ClientMessage, { type: 'reconnect' }>): boolean;
  /** For "that's not me": gives up this browser's seat for good, and connects again without one. */
  forgetSeat(): void;
}

const TOKEN_KEY = 'hanabi-seat-token';
const FIRST_WAIT = 1000;
const LONGEST_WAIT = 15_000;
/** How long a connection must last before the waits start again from the first. */
const STABLE_AFTER = 30_000;
/** The server sends something at least every 10 seconds. After this long without, it can't be reached. */
const SILENCE = 25_000;
/** The same after sending something that it always answers, so that a move doesn't seem to vanish. */
const ANSWER = 5000;
const ANSWERED: readonly ClientMessage['type'][] = ['startGame', 'move', 'restart', 'returnToLobby', 'removePlayer'];
/** After this long without a word, a page that is seen again doubts its connection. What came meanwhile arrives within `CATCH_UP`. */
const [DOUBT, CATCH_UP] = [12_000, 2000];
const NO_SEAT = { code: undefined, room: undefined, game: undefined };

/**
 * Connects, and returns to this browser's seat if it has one. Only tests may give an address: one
 * from a link could send the token to a stranger.
 */
export function connect(
  url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/socket`,
): Connection {
  let view: View = { status: 'connecting' };
  const listeners = new Set<() => void>();
  /** Secret: whoever has it has the seat. */
  let token = seatTokenSchema.safeParse(useStorage((storage) => storage.getItem(TOKEN_KEY))).data;
  /** The only socket that is listened to. */
  let socket: WebSocket | undefined;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  /** By the clock, as a sleeping phone can stop the other timers. */
  let lastHeard = 0;
  /** The seat is back, but not yet what is in the room. */
  let returning = false;
  /** When this connection was ready to use. */
  let readySince: number | undefined;

  function update(changes: Partial<View>): void {
    view = { ...view, ...changes };
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        console.error(error); // One broken screen must not stop the others.
      }
    }
  }

  function open(): void {
    const opened = new WebSocket(url);
    socket = opened;
    listen();
    opened.onmessage = ({ data }) => {
      if (socket === opened) {
        listen();
        receive(data);
      }
    };
    opened.onclose = () => {
      if (socket === opened) {
        lose();
      }
    };
  }

  /** Waits for the next message. A dead connection can stay open for minutes without a word. */
  function listen(): void {
    lastHeard = Date.now();
    expectWithin(SILENCE);
  }

  function expectWithin(milliseconds: number): void {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(lose, milliseconds);
  }

  function lose(): void {
    retry();
    update({ status: 'connecting' });
  }

  /** A hidden tab waits, as it could take the seat back from the tab in use. */
  function openWhenVisible(): void {
    if (document.hidden) {
      document.addEventListener('visibilitychange', openWhenVisible, { once: true });
    } else {
      open();
    }
  }

  /** Also cancels a retry. */
  function close(): void {
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    document.removeEventListener('visibilitychange', openWhenVisible);
    const closing = socket;
    socket = undefined;
    closing?.close();
  }

  function retry(leastWait = 0): void {
    close();
    if (readySince !== undefined && performance.now() - readySince >= STABLE_AFTER) {
      failures = 0;
    }
    readySince = undefined;
    // Random, so that everyone doesn't come back at the same moment after the server restarts.
    const wait = Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** failures) * (0.5 + Math.random() / 2);
    failures++;
    retryTimer = setTimeout(openWhenVisible, leastWait + wait);
  }

  function receive(data: unknown): void {
    let changes: Partial<View> | undefined;
    try {
      const message = typeof data === 'string' ? readServerMessage(data) : undefined;
      if (message?.type === 'alive') {
        return;
      }
      changes = message && handle(message);
    } catch (error) {
      console.error(error); // The rules can't apply the events.
    }
    if (!changes) {
      close();
      changes = { status: 'outdated' };
    }
    update(changes);
  }

  /** What a message changes in the view. */
  function handle(message: Exclude<ServerMessage, { type: 'alive' }>): Partial<View> {
    switch (message.type) {
      case 'hello':
        if (token !== undefined) {
          socket?.send(JSON.stringify({ type: 'reconnect', token } satisfies ClientMessage));
          return {}; // Not `connected` until the server gives the seat back.
        }
        readySince = performance.now();
        return { status: 'connected' };
      case 'joined': {
        const { code, token: newToken } = message;
        token = newToken;
        useStorage((storage) => storage.setItem(TOKEN_KEY, newToken));
        readySince ??= performance.now();
        returning = true;
        const otherRoom = code !== view.code && NO_SEAT;
        return { status: 'connected', ...otherRoom, code };
      }
      case 'room': {
        // A game would have come first. So if this page still shows one, the others went back to the lobby meanwhile.
        const ended = returning && { game: undefined };
        returning = false;
        return { room: message, ...ended };
      }
      case 'gameStarted':
        returning = false;
        return { game: startGame(message), turnTimes: undefined, latest: message };
      case 'gameEvents':
        if (!view.game) {
          throw new Error('Received events without a game.');
        }
        return { game: applyEvents(view.game, message.events), latest: message };
      case 'turnTimes':
        return { turnTimes: { times: message.times, at: Date.now() } };
      case 'avatarAction':
      case 'watcherAction':
      case 'snowball':
      case 'duck':
      case 'dinged':
      case 'restarted':
        return { latest: message };
      case 'returnedToLobby':
        return { game: undefined, latest: message };
      case 'error':
        return handleError(message);
    }
  }

  function handleError(error: Received<'error'>): Partial<View> {
    if (error.code === 'openedElsewhere') {
      close();
      return { status: 'openedElsewhere', latest: error };
    }
    const reconnecting = view.status === 'connecting';
    if (error.code === 'seatNotFound' || error.code === 'removed' || (reconnecting && error.code === 'invalidMessage')) {
      forgetToken();
      readySince ??= performance.now();
      return { status: 'connected', ...NO_SEAT, latest: error };
    }
    if (reconnecting) {
      retry((error.retryAfterSeconds ?? 0) * 1000); // The server can't give the seat back now.
    }
    return { latest: error };
  }

  function forgetToken(): void {
    useStorage((storage) => {
      // Another tab may have stored a newer seat.
      if (storage.getItem(TOKEN_KEY) === token) {
        storage.removeItem(TOKEN_KEY);
      }
    });
    token = undefined;
  }

  function send(message: ClientMessage): boolean {
    if (view.status !== 'connected' || socket?.readyState !== WebSocket.OPEN) {
      return false;
    }
    socket.send(JSON.stringify(message));
    if (ANSWERED.includes(message.type)) expectWithin(ANSWER);
    return true;
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && socket && Date.now() - lastHeard > DOUBT) expectWithin(CATCH_UP);
  });
  openWhenVisible();
  return {
    view: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send,
    forgetSeat() {
      if (view.code) {
        send({ type: 'leaveRoom' }); // Otherwise the server keeps the seat for a minute.
      }
      close();
      forgetToken();
      failures = 0;
      readySince = undefined;
      open();
      update({ status: 'connecting', ...NO_SEAT, latest: undefined });
    },
  };
}

/** Undefined if storage is full or blocked. Then the token is only in memory, and a reload loses the seat. */
export function useStorage<Result>(use: (storage: Storage) => Result): Result | undefined {
  try {
    return use(localStorage);
  } catch {
    return undefined;
  }
}

function startGame(message: Received<'gameStarted'>): Game {
  const { game, players, seat, events } = message;
  const variant = addVariant(message.variant);
  const metadata: GameMetadata = {
    // The server also uses hanabi-live's default options.
    ...getDefaultMetadata(players.length as NumPlayers, variant.recipe),
    ourPlayerIndex: seat,
  };
  const start: Game = {
    number: game,
    seat: seat ?? 0,
    watching: seat === undefined,
    players,
    variant,
    metadata,
    state: getInitialGameState(metadata),
    shown: {},
    earlier: [],
  };
  return applyEvents(start, events);
}

/** The events that begin what a player's turn does. */
const TURNS: readonly Received<'gameEvents'>['events'][number]['type'][] = ['play', 'misplay', 'discard', 'clue'];

function applyEvents(game: Game, events: Received<'gameEvents'>['events']): Game {
  let { state } = game;
  const shown = { ...game.shown };
  const earlier = [...game.earlier];
  for (const event of events) {
    if (TURNS.includes(event.type)) earlier.push({ state, shown: { ...shown } });
    state = gameReducer(state, toGameAction(event), 'seat', game.metadata);
    if ('identity' in event) {
      shown[event.order] = event.identity;
    }
  }
  return { ...game, state, shown, earlier };
}
