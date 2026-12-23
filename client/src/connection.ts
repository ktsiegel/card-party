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
import { type ClientMessage, readServerMessage, type ServerMessage } from './messages.ts';

type Received<Type extends ServerMessage['type']> = Extract<ServerMessage, { type: Type }>;

export interface Game {
  /** Goes in `move` and `restart` messages. */
  readonly number: number;
  readonly seat: PlayerIndex;
  /** Names, by seat. */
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
  /** What the server said each card is, by number. Your own cards are missing until they're played. */
  readonly shown: Readonly<Partial<Record<number, KnownCardIdentity>>>;
}

export interface View {
  /**
   * `connecting` is also after a drop, when the rest of the view stays as it was. The last two are
   * final: the page must be reloaded.
   */
  readonly status: 'connecting' | 'connected' | 'openedElsewhere' | 'outdated';
  readonly code?: string | undefined;
  readonly room?: Received<'room'> | undefined;
  readonly game?: Game | undefined;
  /**
   * The last thing that happened, already part of `game`. It's a new object each time. Animate
   * `gameEvents`, but not `gameStarted`, which can be a whole history. A refused move is an `error`.
   */
  readonly latest?:
    | Received<'gameStarted' | 'gameEvents' | 'avatarAction' | 'restarted' | 'error'>
    | undefined;
}

export interface Connection {
  /** The current view. It is replaced, never changed. */
  view(): View;
  /** Calls the listener after every change, once per message. Returns a function that stops it. */
  subscribe(listener: () => void): () => void;
  /** Returns false, and sends nothing, unless `status` is `connected`. */
  send(message: Exclude<ClientMessage, { type: 'reconnect' }>): boolean;
}

const TOKEN_KEY = 'hanabi-seat-token';
const FIRST_WAIT = 1000;
const LONGEST_WAIT = 15_000;

/** Connects, and returns to this browser's seat if it has one. */
export function connect(url: string): Connection {
  let view: View = { status: 'connecting' };
  const listeners = new Set<() => void>();
  /** Secret: whoever has it has the seat. */
  let token = localStorage.getItem(TOKEN_KEY);
  /** The only socket that is listened to. */
  let socket: WebSocket | undefined;
  let failures = 0;

  function update(changes: Partial<View>): void {
    view = { ...view, ...changes };
    for (const listener of listeners) {
      listener();
    }
  }

  function open(): void {
    const opened = new WebSocket(url);
    socket = opened;
    opened.onmessage = ({ data }) => {
      if (socket === opened) {
        receive(data);
      }
    };
    opened.onclose = () => {
      if (socket === opened) {
        retry();
        update({ status: 'connecting' });
      }
    };
  }

  function close(): void {
    const closing = socket;
    socket = undefined;
    closing?.close();
  }

  function retry(leastWait = 0): void {
    close();
    // Random, so that everyone doesn't come back at the same moment after the server restarts.
    const wait = Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** failures) * (0.5 + Math.random() / 2);
    failures++;
    setTimeout(open, leastWait + wait);
  }

  function receive(data: unknown): void {
    let changes: Partial<View> | undefined;
    try {
      const message = typeof data === 'string' ? readServerMessage(data) : undefined;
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
  function handle(message: ServerMessage): Partial<View> {
    switch (message.type) {
      case 'hello':
        if (token !== null) {
          socket?.send(JSON.stringify({ type: 'reconnect', token } satisfies ClientMessage));
          return {}; // Not `connected` until the server gives the seat back.
        }
        failures = 0;
        return { status: 'connected' };
      case 'joined': {
        ({ token } = message);
        localStorage.setItem(TOKEN_KEY, token);
        failures = 0;
        const { code } = message;
        const otherRoom = code !== view.code && { room: undefined, game: undefined };
        return { status: 'connected', code, ...otherRoom };
      }
      case 'room':
        return { room: message };
      case 'gameStarted':
        return { game: startGame(message), latest: message };
      case 'gameEvents':
        if (!view.game) {
          throw new Error('Received events without a game.');
        }
        return { game: applyEvents(view.game, message.events), latest: message };
      case 'avatarAction':
      case 'restarted':
        return { latest: message };
      case 'error':
        return handleError(message);
    }
  }

  function handleError(error: Received<'error'>): Partial<View> {
    if (error.code === 'openedElsewhere') {
      close();
      return { status: 'openedElsewhere', latest: error };
    }
    if (error.code === 'seatNotFound') {
      // Another tab may have stored a newer seat.
      if (localStorage.getItem(TOKEN_KEY) === token) {
        localStorage.removeItem(TOKEN_KEY);
      }
      token = null;
      return { status: 'connected', code: undefined, room: undefined, game: undefined, latest: error };
    }
    if (view.status === 'connecting') {
      retry((error.retryAfterSeconds ?? 0) * 1000); // The server can't give the seat back now.
    }
    return { latest: error };
  }

  open();
  return {
    view: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(message) {
      if (view.status !== 'connected' || socket?.readyState !== WebSocket.OPEN) {
        return false;
      }
      socket.send(JSON.stringify(message));
      return true;
    },
  };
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
    seat,
    players,
    variant,
    metadata,
    state: getInitialGameState(metadata),
    shown: {},
  };
  return applyEvents(start, events);
}

function applyEvents(game: Game, events: Received<'gameEvents'>['events']): Game {
  let { state } = game;
  const shown = { ...game.shown };
  for (const event of events) {
    state = gameReducer(state, toGameAction(event), 'seat', game.metadata);
    if ('identity' in event) {
      shown[event.order] = event.identity;
    }
  }
  return { ...game, state, shown };
}
