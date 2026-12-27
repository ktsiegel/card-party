//! Rooms and the seats in them, in memory.
//!
//! A `Connection` is the proof that a browser has a seat. Only `create`, `join` and `reconnect` make
//! one. During a game, the code and the name of a player who is disconnected give their seat to whoever
//! joins with them, so that friends can come back from another browser. That is a choice: someone who
//! knows both could take the seat instead. Nobody can take the seat of a player who is connected.
//!
//! In the lobby, a player who disconnects still holds their seat for `HOLD`, for example while their
//! phone reconnects. After that, their place looks open to the others. They can come back with their
//! token, but a new player can take their name or, if the room is full, their place, anyone can swap
//! avatars with them, and the game starts without them. After the start, every player is kept.
//!
//! Every start and restart shuffles the seats, because seat 0 always starts. So a seat number is only
//! good until the next one: look it up from the `Connection` each time.
//!
//! Any player can end the game and take everyone back to the lobby. Then the rules of the lobby apply
//! again, so someone who has been away for longer than `HOLD` doesn't hold their seat any more.
//!
//! Someone who joins during a game watches it. The next start or restart deals them in, as long as they
//! are connected and there is a seat, in the order in which they joined. Back in the lobby they get a
//! place in the same way. If all are taken, they wait for one, and watch the next game if none opens.
//! They hold their place among the watchers like a seat in the lobby.
//!
//! The host is the player who joined first, of those who hold their seat. So if the host leaves the
//! lobby, the next player takes over after `HOLD`, until the host comes back. During a game, the host
//! means nothing. If the server restarts during a game, the order of joining becomes the seat order.
//! The host can remove anyone from the lobby. Their token is gone, but they can join again.
//!
//! A room is only deleted while nobody is connected: a lobby after `EMPTY_LOBBY`, a finished game
//! after `EMPTY_FINISHED` and an unfinished one after `EXPIRY`. If there are `MAX_ROOMS`, an
//! empty room makes way for a new one: a lobby if there is one, or else a finished game, or else an
//! unfinished one. Of those, it is the one that has been empty the longest.
//!
//! A room's saves are deleted just before the room, so it can't come back. Every deploy restarts the
//! server. Then `restore` rebuilds all saved rooms and games, and everyone reconnects with their tokens.
//! They hold their place in a lobby for `HOLD` from the restart. Going back to the lobby deletes only the
//! saved game. If a game can't be rebuilt, its players are back in the lobby.
//!
//! What the callers, `live` and `socket`, take care of:
//! - One lock holds the `Rooms` and its `SavedGames`. They are used in `spawn_blocking`, as saving
//!   blocks. A new game is saved inside `deal`, and each move while still holding the lock.
//! - Messages are put in each connection's queue before the lock is released. Otherwise the events
//!   of a move could overtake `gameStarted`.
//! - A panic while holding the lock leaves every room usable, so a poisoned lock is still used.
//!   Otherwise one bad game would stop all the others.
//! - Every minute, `Rooms::delete_expired` runs, and then `SavedGames::delete_expired`, also if the
//!   first one fails. That second one is for saves without a room, such as damaged ones.
//! - `disconnect` is always called when a connection ends, also when its task fails. Otherwise its
//!   player would look connected, and the room would stay, until the server restarts.
//! - `seat_watchers` and then `save` run before `room` is sent.
//! - `room` is sent again when `HOLD` has passed since a `disconnect` or `restore`, as the host may have
//!   changed. The room can be gone by then.
//! - A browser plays one game at a time. If it creates or joins another room, `leave` is called on
//!   its old `Connection`. After `disconnect`, the old room could still deal them in.
//! - After a start or restart, everyone is sent `room` and then `gameStarted`, as the seats have
//!   changed. For `restarted`, the player's seat is looked up before calling `restart`.
//! - `join` limits guesses at codes. Don't answer in any other way whether a code exists.

use crate::join_limiter::{Blocked, JoinLimiter};
use crate::limits::{Allowance, Limit};
use crate::messages::{
    Avatar, CODE_ALPHABET, ErrorCode, Hat, MAX_WATCHERS, Name, Place, Recipe, RoomCode, RoomPlayer,
    SeatToken, ServerMessage, Setting, Watcher,
};
use crate::saved_games::{self, EXPIRY, SavedGame, SavedGames, SavedRoom, SavedSeat, TokenHash};
use crate::variants::CuratedVariant;
use hanabi_protocol::{DEFAULT_VARIANT_RECIPE, MAX_PLAYERS, MIN_PLAYERS, PlayerIndex};
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant, SystemTime};
use unicode_normalization::UnicodeNormalization;

/// With this many rooms, one guess at a code is right with a chance of 1 in 887,000.
pub const MAX_ROOMS: usize = 1000;
/// How long a lobby is kept with nobody connected, so that friends can be slow to open a link.
pub const EMPTY_LOBBY: Duration = Duration::from_secs(60 * 60);
/// How long a finished game is kept with nobody connected.
pub const EMPTY_FINISHED: Duration = Duration::from_secs(10 * 60);
/// How long a player who disconnects still holds their seat in the lobby.
pub const HOLD: Duration = Duration::from_secs(60);
/// How long after a start, or an attempt to restart, the game can be restarted. Going back to the lobby never waits.
pub const RESTART_COOLDOWN: Duration = Duration::from_secs(5);
/// How often the players of a room, all together, can ding someone. `ding.ts` waits as long.
const DINGS: Limit = Limit {
    burst: 1,
    refill: Duration::from_secs(30),
};

const AVATARS: [Avatar; 10] = [
    Avatar::Penguin,
    Avatar::Bear,
    Avatar::Bunny,
    Avatar::Dog,
    Avatar::Reindeer,
    Avatar::TRex,
    Avatar::Hippo,
    Avatar::Sheep,
    Avatar::Fox,
    Avatar::Cow,
];

/// Why something wasn't done.
#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    Because(ErrorCode),
    /// Too many attempts. Try again after this long.
    For(Duration),
}

impl From<ErrorCode> for Refused {
    fn from(code: ErrorCode) -> Self {
        Self::Because(code)
    }
}

impl From<Blocked> for Refused {
    fn from(blocked: Blocked) -> Self {
        Self::For(blocked.retry_after)
    }
}

impl From<Refused> for ServerMessage {
    fn from(refused: Refused) -> Self {
        match refused {
            Refused::For(wait) => Self::too_many_attempts(wait),
            Refused::Because(code) => Self::Error {
                code,
                retry_after_seconds: None,
            },
        }
    }
}

type Result<T> = std::result::Result<T, Refused>;

/// Never used again for another connection.
pub type ConnectionId = u64;

/// A browser's hold on its seat or its place among the watchers, until that reconnects from another page.
pub struct Connection {
    code: RoomCode,
    id: ConnectionId,
}

impl Connection {
    pub fn code(&self) -> &RoomCode {
        &self.code
    }

    pub fn id(&self) -> ConnectionId {
        self.id
    }
}

/// What a new game needs from its room.
pub struct NewGame {
    pub variant: CuratedVariant,
    pub setting: Setting,
    /// The players, by seat.
    pub seats: Vec<SavedSeat>,
}

#[derive(Clone)]
struct Player {
    name: Name,
    /// No two players in a room have the same one, nor a watcher who has `chosen` theirs. For other
    /// watchers this means nothing, and they get one with their seat.
    avatar: Avatar,
    /// Only matters for those who watch.
    chosen: bool,
    /// It stays on when they pick another animal.
    hat: Option<Hat>,
    token: TokenHash,
    /// `None` while they are disconnected.
    connection: Option<ConnectionId>,
    /// When they last joined or disconnected.
    left: Instant,
    /// Goes up with each player who joins.
    joined: u64,
}

impl Player {
    /// Someone from a save, who is disconnected.
    fn restored(seat: SavedSeat, joined: u64, now: Instant) -> Self {
        Self {
            name: seat.name,
            avatar: seat.avatar,
            chosen: seat.chosen,
            hat: seat.hat,
            token: seat.token,
            connection: None,
            left: now,
            joined,
        }
    }

    /// As a player.
    fn saved(&self) -> SavedSeat {
        SavedSeat {
            name: self.name.clone(),
            avatar: self.avatar,
            hat: self.hat,
            token: self.token.clone(),
            chosen: false,
        }
    }

    fn saved_watcher(&self) -> SavedSeat {
        SavedSeat {
            chosen: self.chosen,
            ..self.saved()
        }
    }

    /// Takes the animal away from a watcher who had chosen it.
    fn give_up(&mut self, avatar: Avatar) {
        self.chosen &= self.avatar != avatar;
    }

    fn holds_seat(&self, now: Instant) -> bool {
        self.connection.is_some() || now.saturating_duration_since(self.left) < HOLD
    }
}

struct Game<G> {
    /// When it started, or when the last attempt to restart it failed.
    last_deal: Instant,
    state: G,
}

/// `G` is a running game.
pub struct Room<G> {
    /// In seat order. In the lobby, that is the order of joining.
    players: Vec<Player>,
    /// Those who watch, in the order of joining.
    watchers: Vec<Player>,
    variant: CuratedVariant,
    setting: Setting,
    game: Option<Game<G>>,
    /// The number of the last game, also once the room is back in the lobby, so that a late message
    /// for an old game is never taken for one about a new game. The first is 1, also after the server
    /// restarts.
    number: u32,
    /// When the last connected player left. Only matters while nobody is connected.
    emptied: Instant,
    /// Of all players together, so that nobody is dinged by one after the other.
    dings: Allowance,
}

impl<G> Room<G> {
    /// Everyone who is connected, to send them messages.
    pub fn connections(&self) -> impl Iterator<Item = (ConnectionId, Place)> {
        let seats = (0..).map(|seat| Place::Seat(index(seat)));
        let players = self.players.iter().zip(seats);
        let watchers = self
            .watchers
            .iter()
            .map(|watcher| (watcher, Place::Watching));
        let everyone = players.chain(watchers);
        everyone.filter_map(|(player, place)| Some((player.connection?, place)))
    }

    /// The `room` message for a connection in this place.
    pub fn message_to(&self, id: ConnectionId, place: Place, now: Instant) -> ServerMessage {
        let mut message = self.message(place, now);
        if let ServerMessage::Room { watcher, .. } = &mut message {
            let mut shown = self.watchers.iter().filter(|w| w.holds_seat(now));
            *watcher = shown.position(|watcher| watcher.connection == Some(id));
        }
        message
    }

    /// Like `message_to`, but it doesn't say which watcher the recipient is.
    fn message(&self, place: impl Into<Place>, now: Instant) -> ServerMessage {
        let player = |player: &Player| RoomPlayer {
            name: player.name.clone(),
            avatar: player.avatar,
            hat: player.hat,
            connected: player.connection.is_some(),
            holds_seat: self.game.is_some() || player.holds_seat(now),
        };
        let watcher = |watcher: &Player| Watcher {
            name: watcher.name.clone(),
            avatar: watcher.chosen.then_some(watcher.avatar),
            hat: watcher.hat,
        };
        let recipe = self.variant.engine_variant().recipe.clone();
        let watchers = self.watchers.iter().filter(|w| w.holds_seat(now));
        ServerMessage::Room {
            seat: match place.into() {
                Place::Seat(seat) => Some(seat),
                Place::Watching => None,
            },
            players: self.players.iter().map(player).collect(),
            watchers: watchers.map(watcher).collect(),
            watcher: None,
            host: index(self.host(now)),
            variant: Recipe::try_from(recipe).expect("the tests check every recipe"),
            setting: self.setting,
        }
    }

    /// The current game and its number, which is the one to send in `gameStarted`.
    pub fn game(&self) -> Option<(u32, &G)> {
        self.game.as_ref().map(|game| (self.number, &game.state))
    }

    /// Whether a snowball can hit this player: there is a game in the snow, with them in it.
    pub fn has_snow_at(&self, player: PlayerIndex) -> bool {
        let playing = self.game.is_some() && player.index() < self.players.len();
        playing && self.setting == Setting::Snow
    }

    fn host(&self, now: Instant) -> usize {
        let holds_seat = |player: &Player| player.holds_seat(now);
        self.players.iter().position(holds_seat).unwrap_or(0)
    }

    fn place(&self, connection: &Connection) -> Result<Place> {
        let place = self.connections().find(|(id, _)| *id == connection.id);
        Ok(place.ok_or(ErrorCode::OpenedElsewhere)?.1)
    }

    /// Refuses those who only watch.
    fn seat(&self, connection: &Connection) -> Result<usize> {
        match self.place(connection)? {
            Place::Seat(seat) => Ok(seat.index()),
            Place::Watching => Err(ErrorCode::InvalidMessage.into()),
        }
    }

    /// Any animal that no player has, and no watcher has chosen, for a new player.
    fn free_avatar(players: &[Player], watchers: &[Player]) -> Avatar {
        let mut avatars = AVATARS;
        avatars.sort_by_cached_key(|_| random_bytes::<8>());
        let is_free = |avatar: &Avatar| {
            let chosen = watchers.iter().filter(|watcher| watcher.chosen);
            players.iter().chain(chosen).all(|p| p.avatar != *avatar)
        };
        let avatar = avatars.into_iter().find(is_free);
        avatar.expect("there are as many animals as players and watchers")
    }

    /// The players and watchers once the connected watchers have taken the open seats.
    fn with_watchers(&self, now: Instant) -> (Vec<Player>, Vec<Player>) {
        let mut players = self.players.clone();
        let mut waiting = vec![];
        for mut watcher in self.watchers.iter().cloned() {
            if players.len() >= MAX_PLAYERS && watcher.connection.is_some() {
                // In a game, everyone holds their seat.
                let open = |p: &Player| self.game.is_none() && !p.holds_seat(now);
                if let Some(open) = players.iter().position(open) {
                    players.remove(open);
                }
            }
            if players.len() < MAX_PLAYERS && watcher.connection.is_some() {
                if !watcher.chosen {
                    watcher.avatar = Self::free_avatar(&players, &self.watchers);
                }
                players.push(watcher);
            } else {
                waiting.push(watcher);
            }
        }
        (players, waiting)
    }

    /// Shows someone who watches the game as this animal. A watcher who has been away for too long has to
    /// choose again if someone takes theirs.
    fn watch_as(&mut self, connection: &Connection, avatar: Avatar, now: Instant) -> Result<()> {
        if self.game.is_none() {
            return Err(ErrorCode::GameNotStarted.into());
        }
        let is_you = |watcher: &Player| watcher.connection == Some(connection.id);
        let taken = |w: &Player| w.chosen && w.avatar == avatar && w.holds_seat(now) && !is_you(w);
        if self.players.iter().any(|p| p.avatar == avatar) || self.watchers.iter().any(taken) {
            return Err(ErrorCode::AvatarTaken.into());
        }
        for watcher in &mut self.watchers {
            watcher.give_up(avatar);
            if is_you(watcher) {
                watcher.avatar = avatar;
                watcher.chosen = true;
            }
        }
        Ok(())
    }

    /// The name of someone who watches the game, once their animal shows, for what it does.
    pub fn shown_watcher(&self, connection: &Connection) -> Option<&Name> {
        let is_you = |watcher: &&Player| watcher.connection == Some(connection.id);
        let you = self.watchers.iter().find(is_you)?;
        (self.game.is_some() && you.chosen).then_some(&you.name)
    }

    fn is_empty(&self) -> bool {
        self.connections().next().is_none()
    }

    fn check_lobby(&self) -> Result<()> {
        match self.game {
            Some(_) => Err(ErrorCode::GameAlreadyStarted.into()),
            None => Ok(()),
        }
    }

    fn check_host_in_lobby(&self, seat: usize, now: Instant) -> Result<()> {
        self.check_lobby()?;
        if seat != self.host(now) {
            return Err(ErrorCode::HostOnly.into());
        }
        Ok(())
    }

    /// Shuffles the players and replaces the game, but only if `deal` succeeds.
    fn deal(
        &mut self,
        mut players: Vec<Player>,
        now: Instant,
        deal: impl FnOnce(NewGame) -> std::result::Result<G, ErrorCode>,
    ) -> Result<()> {
        // Seat 0 always starts, so this makes who starts random.
        players.sort_by_cached_key(|_| random_bytes::<8>());
        let state = deal(NewGame {
            variant: self.variant,
            setting: self.setting,
            seats: players.iter().map(Player::saved).collect(),
        })?;
        self.players = players;
        self.number += 1;
        self.game = Some(Game {
            last_deal: now,
            state,
        });
        Ok(())
    }
}

pub struct Rooms<G> {
    rooms: HashMap<RoomCode, Room<G>>,
    last_connection: ConnectionId,
    /// Counts rooms created, as if each were a wrong code: 30 per home in 10 minutes.
    creations: JoinLimiter,
    joins: JoinLimiter,
    is_finished: fn(&G) -> bool,
}

impl<G> Rooms<G> {
    pub fn new(now: Instant, is_finished: fn(&G) -> bool) -> Self {
        Self {
            rooms: HashMap::new(),
            last_connection: 0,
            creations: JoinLimiter::new(now),
            joins: JoinLimiter::new(now),
            is_finished,
        }
    }

    /// The new room's code isn't that of any saved game.
    pub fn create(
        &mut self,
        name: Name,
        address: IpAddr,
        now: Instant,
        store: &SavedGames,
    ) -> Result<(Connection, SeatToken)> {
        self.creations.start_attempt(address, now)?;
        let mut replaced = None;
        if self.rooms.len() >= MAX_ROOMS {
            // Lobbies go first: creating rooms alone pushes out no paused game. Starting games in them can.
            let empty = self.rooms.iter().filter(|(_, room)| room.is_empty());
            let oldest = empty.min_by_key(|(_, room)| {
                let game = room.game.as_ref();
                let is_unfinished = game.map(|game| !(self.is_finished)(&game.state));
                (is_unfinished, room.emptied) // `None` is the least, and then `false`.
            });
            replaced = Some(oldest.ok_or(ErrorCode::ServerFull)?.0.clone());
        }
        let is_saved = |code: &RoomCode| !matches!(store.load(code.as_str()), Ok(None));
        let code = self.unused_code(is_saved).ok_or(ErrorCode::ServerError)?;
        if let Some(replaced) = replaced {
            let deleted = store.delete(replaced.as_str());
            deleted.map_err(|_| ErrorCode::ServerError)?;
            self.rooms.remove(&replaced);
        }
        let room = Room {
            players: vec![],
            watchers: vec![],
            variant: CuratedVariant::find(DEFAULT_VARIANT_RECIPE).expect("it is on the list"),
            setting: Setting::default(),
            game: None,
            number: 0,
            emptied: now,
            dings: Allowance::new(now),
        };
        self.rooms.insert(code.clone(), room);
        self.add_player(code, name, now)
    }

    /// Gives up after a few tries, as every code looks saved if the saves can't be read.
    fn unused_code(&self, is_saved: impl Fn(&RoomCode) -> bool) -> Option<RoomCode> {
        let mut codes = (0..10).map(|_| random_code());
        codes.find(|code| !self.rooms.contains_key(code) && !is_saved(code))
    }

    /// Joins the lobby, or watches the game. With the name of a disconnected player of the game, it
    /// gives their seat back instead. Then `change_token` puts the new token in the game and its save.
    /// If it fails, the seat stays as it was.
    pub fn join(
        &mut self,
        code: RoomCode,
        name: Name,
        address: IpAddr,
        now: Instant,
        change_token: impl FnOnce(&mut G, PlayerIndex, TokenHash) -> std::result::Result<(), ErrorCode>,
    ) -> Result<(Connection, SeatToken)> {
        let attempt = self.joins.start_attempt(address, now)?;
        if let Some(room) = self.rooms.get_mut(&code) {
            self.joins.code_was_right(attempt);
            let mut players = room.players.iter();
            let seat = players.position(|player| look(&player.name) == look(&name));
            if let (Some(game), Some(seat)) = (&mut room.game, seat) {
                let player = &mut room.players[seat];
                if player.connection.is_some() {
                    return Err(ErrorCode::NameTaken.into());
                }
                let token = random_token();
                let hash = TokenHash::new(&token);
                change_token(&mut game.state, index(seat), hash.clone())?;
                player.token = hash;
                self.last_connection += 1;
                let id = self.last_connection;
                player.connection = Some(id);
                return Ok((Connection { code, id }, token));
            }
        }
        self.add_player(code, name, now)
    }

    /// Tells whether the code exists, without a limit on guesses.
    fn add_player(
        &mut self,
        code: RoomCode,
        name: Name,
        now: Instant,
    ) -> Result<(Connection, SeatToken)> {
        let room = self.rooms.get_mut(&code).ok_or(ErrorCode::WrongCode)?;
        let playing = room.game.is_some();
        let same_name = |player: &Player| look(&player.name) == look(&name);
        let taken = |p: &Player| same_name(p) && p.holds_seat(now);
        if room.watchers.iter().any(taken)
            || room
                .players
                .iter()
                .any(|p| taken(p) || playing && same_name(p))
        {
            return Err(ErrorCode::NameTaken.into());
        }
        room.players.retain(|player| !same_name(player));
        room.watchers.retain(|watcher| !same_name(watcher));
        let (list, most) = match playing {
            true => (&mut room.watchers, MAX_WATCHERS),
            false => (&mut room.players, MAX_PLAYERS),
        };
        if list.len() >= most {
            let replaced = list.iter().position(|p| !p.holds_seat(now));
            list.remove(replaced.ok_or(ErrorCode::RoomFull)?);
        }
        let avatar = Room::<G>::free_avatar(&room.players, &room.watchers);

        let token = random_token();
        self.last_connection += 1;
        let list = match playing {
            true => &mut room.watchers,
            false => &mut room.players,
        };
        list.push(Player {
            name,
            avatar,
            chosen: false,
            hat: None,
            token: TokenHash::new(&token),
            connection: Some(self.last_connection),
            left: now,
            joined: self.last_connection,
        });
        let id = self.last_connection;
        Ok((Connection { code, id }, token))
    }

    /// Also returns the connection that had the seat, if it is still open. Tell it `OpenedElsewhere`
    /// and close it.
    pub fn reconnect(&mut self, token: &SeatToken) -> Result<(Connection, Option<ConnectionId>)> {
        let hash = TokenHash::new(token);
        for (code, room) in &mut self.rooms {
            let mut everyone = room.players.iter_mut().chain(&mut room.watchers);
            if let Some(player) = everyone.find(|p| p.token == hash) {
                self.last_connection += 1;
                let id = self.last_connection;
                let code = code.clone();
                return Ok((Connection { code, id }, player.connection.replace(id)));
            }
        }
        Err(ErrorCode::SeatNotFound.into())
    }

    /// Does nothing if the seat has reconnected from another page.
    pub fn disconnect(&mut self, connection: &Connection, now: Instant) {
        if let Some(room) = self.rooms.get_mut(&connection.code) {
            let mut everyone = room.players.iter_mut().chain(&mut room.watchers);
            if let Some(player) = everyone.find(|p| p.connection == Some(connection.id)) {
                player.connection = None;
                player.left = now;
                room.emptied = now;
            }
        }
    }

    /// Like `disconnect`, but whoever is in the lobby or watches gives up their place at once, also for
    /// the token.
    pub fn leave(&mut self, connection: &Connection, now: Instant) {
        let Some(room) = self.rooms.get_mut(&connection.code) else {
            return;
        };
        match room.place(connection) {
            Ok(Place::Seat(seat)) if room.game.is_none() => {
                room.players.remove(seat.index());
                room.emptied = now;
            }
            Ok(Place::Watching) => {
                let left = |watcher: &Player| watcher.connection == Some(connection.id);
                room.watchers.retain(|watcher| !left(watcher));
                room.emptied = now;
            }
            _ => self.disconnect(connection, now),
        }
    }

    /// Gives the open seats of a lobby to those who watched the last game.
    pub fn seat_watchers(&mut self, code: &RoomCode, now: Instant) {
        let room = self.rooms.get_mut(code);
        if let Some(room) = room.filter(|room| room.game.is_none()) {
            (room.players, room.watchers) = room.with_watchers(now);
        }
    }

    /// Saves a room without its game, if it has changed.
    pub fn save(&self, code: &RoomCode, store: &SavedGames) -> saved_games::Result<()> {
        let Some(room) = self.rooms.get(code) else {
            return Ok(());
        };
        let mut players: Vec<_> = room.players.iter().collect();
        players.sort_by_key(|player| player.joined);
        let saved = SavedRoom {
            variant: room.variant.engine_variant().recipe.clone(),
            setting: room.setting,
            players: players.into_iter().map(Player::saved).collect(),
            watchers: room.watchers.iter().map(Player::saved_watcher).collect(),
        };
        store.save_room(code.as_str(), &saved, SystemTime::now())
    }

    /// In the lobby, or for someone who watches a game.
    pub fn choose_avatar(
        &mut self,
        connection: &Connection,
        avatar: Avatar,
        now: Instant,
    ) -> Result<()> {
        let room = self.rooms.get_mut(&connection.code);
        let room = room.ok_or(ErrorCode::SeatNotFound)?;
        let Place::Seat(seat) = room.place(connection)? else {
            return room.watch_as(connection, avatar, now);
        };
        let seat = seat.index();
        room.check_lobby()?;
        let old = room.players[seat].avatar;
        if let Some(holder) = room.players.iter_mut().find(|p| p.avatar == avatar) {
            if avatar != old && holder.holds_seat(now) {
                return Err(ErrorCode::AvatarTaken.into());
            }
            holder.avatar = old;
        }
        room.players[seat].avatar = avatar;
        // Those who still wait for a place don't show in the lobby.
        for watcher in &mut room.watchers {
            watcher.give_up(avatar);
        }
        Ok(())
    }

    /// In the lobby, or for someone who watches a game and has an animal.
    pub fn choose_hat(&mut self, connection: &Connection, hat: Option<Hat>) -> Result<()> {
        let room = self.rooms.get_mut(&connection.code);
        let room = room.ok_or(ErrorCode::SeatNotFound)?;
        let Place::Seat(seat) = room.place(connection)? else {
            room.shown_watcher(connection).ok_or(ErrorCode::InvalidMessage)?;
            let is_you = |watcher: &&mut Player| watcher.connection == Some(connection.id);
            let you = room.watchers.iter_mut().find(is_you);
            you.expect("they are shown").hat = hat;
            return Ok(());
        };
        room.check_lobby()?;
        room.players[seat.index()].hat = hat;
        Ok(())
    }

    pub fn choose_variant(
        &mut self,
        connection: &Connection,
        recipe: &Recipe,
        now: Instant,
    ) -> Result<()> {
        let (room, seat) = self.seat_mut(connection)?;
        room.check_host_in_lobby(seat, now)?;
        room.variant = CuratedVariant::find(recipe.as_str()).ok_or(ErrorCode::UnknownVariant)?;
        Ok(())
    }

    pub fn choose_setting(
        &mut self,
        connection: &Connection,
        setting: Setting,
        now: Instant,
    ) -> Result<()> {
        let (room, seat) = self.seat_mut(connection)?;
        room.check_host_in_lobby(seat, now)?;
        room.setting = setting;
        Ok(())
    }

    /// `deal` makes the game. If it fails, the room stays in the lobby.
    pub fn start(
        &mut self,
        connection: &Connection,
        now: Instant,
        deal: impl FnOnce(NewGame) -> std::result::Result<G, ErrorCode>,
    ) -> Result<()> {
        let (room, seat) = self.seat_mut(connection)?;
        room.check_host_in_lobby(seat, now)?;
        let mut players = room.players.clone();
        players.retain(|player| player.holds_seat(now));
        if players.len() < MIN_PLAYERS {
            return Err(ErrorCode::NotEnoughPlayers.into());
        }
        room.deal(players, now, deal)?;
        Ok(())
    }

    /// Anyone in the room may restart game `number`. Returns false, and does nothing, if that isn't
    /// the current game: the player hadn't seen the new one yet. If `deal` fails, the old game goes
    /// on, with the same seats. Those who watched the old game play in the new one, if there are seats.
    pub fn restart(
        &mut self,
        connection: &Connection,
        number: u32,
        now: Instant,
        deal: impl FnOnce(NewGame) -> std::result::Result<G, ErrorCode>,
    ) -> Result<bool> {
        let (room, _) = self.seat_mut(connection)?;
        let game = room.game.as_mut().ok_or(ErrorCode::GameNotStarted)?;
        if room.number != number {
            return Ok(false);
        }
        let elapsed = now.saturating_duration_since(game.last_deal);
        if elapsed < RESTART_COOLDOWN {
            return Err(Refused::For(RESTART_COOLDOWN - elapsed));
        }
        game.last_deal = now; // Also if this fails.
        let (players, watchers) = room.with_watchers(now);
        room.deal(players, now, deal)?;
        room.watchers = watchers;
        Ok(true)
    }

    /// Anyone in the room may end game `number` and take everyone back to the lobby. Returns false, and
    /// does nothing, if that isn't the current game, or they are in the lobby already. If the save can't
    /// be deleted, the game goes on: it would come back when the server restarts.
    pub fn return_to_lobby(
        &mut self,
        connection: &Connection,
        number: u32,
        store: &SavedGames,
    ) -> Result<bool> {
        let (room, _) = self.seat_mut(connection)?;
        if room.game.is_none() || room.number != number {
            return Ok(false);
        }
        let deleted = store.delete_game(connection.code.as_str());
        deleted.map_err(|_| ErrorCode::ServerError)?;
        room.game = None;
        room.players.sort_by_key(|player| player.joined);
        Ok(true)
    }

    /// The host may remove anyone else from the lobby. By name, as a seat number may be someone else's by
    /// now. Returns their connection, if they have one: tell it `Removed`.
    pub fn remove_player(
        &mut self,
        connection: &Connection,
        name: &Name,
        now: Instant,
    ) -> Result<Option<ConnectionId>> {
        let (room, seat) = self.seat_mut(connection)?;
        room.check_host_in_lobby(seat, now)?;
        let Some(removed) = room.players.iter().position(|p| p.name == *name) else {
            return Ok(None); // They have just left.
        };
        if removed == seat {
            return Err(ErrorCode::InvalidMessage.into());
        }
        Ok(room.players.remove(removed).connection)
    }

    /// Game `number`, to make a move in it from this seat. `None` if it isn't the current game:
    /// ignore the move, as the player hadn't seen the new game yet.
    pub fn game_to_move_in(
        &mut self,
        connection: &Connection,
        number: u32,
    ) -> Result<Option<(PlayerIndex, &mut G)>> {
        let (room, seat) = self.seat_mut(connection)?;
        let game = room.game.as_mut().ok_or(ErrorCode::GameNotStarted)?;
        if room.number != number {
            return Ok(None);
        }
        Ok(Some((index(seat), &mut game.state)))
    }

    /// The room of a connection and its place there, to answer it.
    pub fn room(&self, connection: &Connection) -> Result<(&Room<G>, Place)> {
        let room = self.room_by_code(&connection.code);
        let room = room.ok_or(ErrorCode::SeatNotFound)?;
        Ok((room, room.place(connection)?))
    }

    /// Refuses those who only watch.
    pub fn seat(&self, connection: &Connection) -> Result<PlayerIndex> {
        let (room, _) = self.room(connection)?;
        Ok(index(room.seat(connection)?))
    }

    /// Whether a player may ding another now. If so, it counts for the whole room.
    pub fn take_ding(&mut self, connection: &Connection, now: Instant) -> Result<bool> {
        let (room, _) = self.seat_mut(connection)?;
        Ok(room.dings.take(DINGS, now))
    }

    /// The game of a room, and whether anyone is connected.
    pub fn game_to_time(&mut self, code: &RoomCode) -> Option<(&mut G, bool)> {
        let room = self.rooms.get_mut(code)?;
        let connected = !room.is_empty();
        Some((&mut room.game.as_mut()?.state, connected))
    }

    /// Only to send everyone in a room a change, for example after a `disconnect`. Never answer a
    /// browser with it.
    pub fn room_by_code(&self, code: &RoomCode) -> Option<&Room<G>> {
        self.rooms.get(code)
    }

    /// Deletes the rooms that have been empty for too long, and their saved games. If a save can't
    /// be deleted, its room stays until the next time.
    pub fn delete_expired(&mut self, now: Instant, store: &SavedGames) -> saved_games::Result<()> {
        let expired = self.rooms.iter().filter(|(_, room)| {
            let limit = match &room.game {
                None => EMPTY_LOBBY,
                Some(game) if (self.is_finished)(&game.state) => EMPTY_FINISHED,
                Some(_) => EXPIRY,
            };
            room.is_empty() && now.saturating_duration_since(room.emptied) >= limit
        });
        let expired: Vec<_> = expired.map(|(code, _)| code.clone()).collect();
        for code in expired {
            store.delete(code.as_str())?;
            self.rooms.remove(&code);
        }
        Ok(())
    }

    /// The codes of all rooms.
    pub fn codes(&self) -> Vec<RoomCode> {
        self.rooms.keys().cloned().collect()
    }

    /// Rebuilds all saved rooms and games, for when the server starts. Everyone in them is
    /// disconnected. Returns the codes and errors of those that couldn't be rebuilt. There can
    /// be a few more than `MAX_ROOMS`, if deleting some saves had failed.
    pub fn restore(
        &mut self,
        now: Instant,
        store: &SavedGames,
        rebuild: impl Fn(SavedGame) -> saved_games::Result<G>,
    ) -> saved_games::Result<Vec<(String, saved_games::Error)>> {
        let mut failed = vec![];
        // Whoever joins from now on joined later than the players in the saves.
        let most = (MAX_PLAYERS + MAX_WATCHERS) as ConnectionId;
        self.last_connection = self.last_connection.max(most);
        for (code, saved) in store.all()? {
            let room = saved.and_then(|saved| {
                let damaged = saved_games::Error::Damaged;
                let variant = CuratedVariant::find(&saved.variant).ok_or(damaged)?;
                let players = (0..).zip(saved.seats.iter().cloned());
                let players = players.map(|(joined, seat)| Player::restored(seat, joined, now));
                Ok(Room {
                    players: players.collect(),
                    watchers: vec![],
                    variant,
                    setting: saved.setting,
                    number: 1,
                    game: Some(Game {
                        last_deal: now,
                        state: rebuild(saved)?,
                    }),
                    emptied: now,
                    dings: Allowance::new(now),
                })
            });
            match (RoomCode::try_from(code.clone()), room) {
                (Ok(code), Ok(room)) => drop(self.rooms.insert(code, room)),
                (_, Err(error)) => failed.push((code, error)),
                (Err(_), _) => failed.push((code, saved_games::Error::Damaged)),
            }
        }
        for (code, saved) in store.all_rooms()? {
            let restored = saved.and_then(|saved| self.restore_room(&code, saved, now));
            if let Err(error) = restored {
                failed.push((code, error));
            }
        }
        Ok(failed)
    }

    /// Adds the watchers to a room whose game is back, or makes a lobby.
    fn restore_room(
        &mut self,
        code: &str,
        saved: SavedRoom,
        now: Instant,
    ) -> saved_games::Result<()> {
        let damaged = || saved_games::Error::Damaged;
        let code = RoomCode::try_from(code.to_owned()).map_err(|_| damaged())?;
        let variant = CuratedVariant::find(&saved.variant).ok_or_else(damaged)?;
        if saved.players.len() > MAX_PLAYERS || saved.watchers.len() > MAX_WATCHERS {
            return Err(damaged());
        }
        let restored = |seats: Vec<SavedSeat>, first: usize| -> Vec<Player> {
            let seats = (first as u64..).zip(seats);
            let players = seats.map(|(joined, seat)| Player::restored(seat, joined, now));
            players.collect()
        };
        let mut watchers = restored(saved.watchers, MAX_PLAYERS);
        if let Some(room) = self.rooms.get_mut(&code) {
            // The server may have stopped just after it dealt them in.
            watchers.retain(|watcher| room.players.iter().all(|p| p.token != watcher.token));
            for watcher in &mut watchers {
                room.players.iter().for_each(|p| watcher.give_up(p.avatar));
            }
            room.watchers = watchers;
            return Ok(());
        }
        let room = Room {
            players: restored(saved.players, 0),
            watchers,
            variant,
            setting: saved.setting,
            game: None,
            number: 0,
            emptied: now,
            dings: Allowance::new(now),
        };
        self.rooms.insert(code, room);
        Ok(())
    }

    fn seat_mut(&mut self, connection: &Connection) -> Result<(&mut Room<G>, usize)> {
        let room = self.rooms.get_mut(&connection.code);
        let room = room.ok_or(ErrorCode::SeatNotFound)?;
        let seat = room.seat(connection)?;
        Ok((room, seat))
    }
}

fn index(seat: usize) -> PlayerIndex {
    PlayerIndex::new(seat).expect("a room has at most 5 seats")
}

/// Names that differ only in case, NFKC or the number of spaces give the same text. Different
/// letters that look alike don't, such as those in "Ian" and "lan". Lowercase and then uppercase
/// folds case, as ẞ, ß and ss show: only the first step changes ẞ, and only the second one ß.
fn look(name: &Name) -> String {
    let name: String = name.as_str().nfkc().collect();
    let name: String = name.to_lowercase().to_uppercase().nfkc().collect();
    name.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("the system has a secure random source");
    bytes
}

fn random_code() -> RoomCode {
    let alphabet = CODE_ALPHABET.as_bytes();
    // 5 random bits give each of the 31 characters the same chance. The value 31 is skipped.
    let chars = std::iter::repeat_with(|| random_bytes::<1>()[0] % 32);
    let chars = chars.filter_map(|n| alphabet.get(usize::from(n)));
    let code: String = chars.take(6).map(|&char| char::from(char)).collect();
    RoomCode::try_from(code).expect("the alphabet is that of a room code")
}

fn random_token() -> SeatToken {
    let token = format!("{:032x}", u128::from_ne_bytes(random_bytes()));
    SeatToken::try_from(token).expect("it has 32 hex digits")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game_session::GameSession;
    use crate::join_limiter::WINDOW;
    use crate::saved_games::Status;
    use ErrorCode::*;
    use serde_json::json;
    use std::collections::{BTreeSet, HashSet};
    use std::path::Path;
    use std::time::SystemTime;

    /// A test's game is the names it was made with.
    type Test = Rooms<Vec<String>>;

    fn setup() -> (Test, Instant) {
        let now = Instant::now();
        let is_finished = |game: &Vec<String>| game.last().unwrap() == "finished";
        (Rooms::new(now, is_finished), now)
    }

    fn store() -> SavedGames {
        SavedGames::open(Path::new(":memory:")).unwrap()
    }

    const DROP: &str = "DROP TABLE games";

    /// A store whose database is changed by this SQL.
    fn broken_store(sql: &str) -> SavedGames {
        // Both connections use the same database in memory, which no other test does.
        let id = std::thread::current().id();
        let path = format!("file:{id:?}?mode=memory&cache=shared");
        let store = SavedGames::open(Path::new(&path)).unwrap();
        let other = rusqlite::Connection::open(path).unwrap();
        other.execute_batch(sql).unwrap();
        store
    }

    fn name(name: &str) -> Name {
        Name::try_from(name.to_owned()).unwrap()
    }

    fn address(n: usize) -> IpAddr {
        IpAddr::from([10, (n >> 8) as u8, n as u8, 1])
    }

    fn create(rooms: &mut Test, now: Instant) -> (Connection, SeatToken) {
        rooms
            .create(name("Host"), address(0), now, &store())
            .ok()
            .unwrap()
    }

    fn join(rooms: &mut Test, code: &RoomCode, player: &str, now: Instant) -> Result<Connection> {
        let joined = rooms.join(
            code.clone(),
            name(player),
            address(1),
            now,
            |_, _, _| Ok(()),
        );
        joined.map(|(connection, _)| connection)
    }

    fn deal(new: NewGame) -> std::result::Result<Vec<String>, ErrorCode> {
        let names = new.seats.iter().map(|seat| seat.name.as_str().to_owned());
        Ok(names.collect())
    }

    /// The players' names, with * after the connected ones, or "open", and the host's seat.
    fn lobby(rooms: &Test, connection: &Connection, now: Instant) -> (Vec<String>, usize) {
        let (room, seat) = rooms.room(connection).ok().unwrap();
        let message = room.message(seat, now);
        let ServerMessage::Room { players, host, .. } = message else {
            panic!("not a room message");
        };
        let show = |p: &RoomPlayer| match p.holds_seat {
            true => format!("{}{}", p.name.as_str(), ["", "*"][p.connected as usize]),
            false => "open".to_owned(),
        };
        (players.iter().map(show).collect(), host.index())
    }

    fn avatars(rooms: &Test, connection: &Connection) -> Vec<Avatar> {
        let players = &rooms.room(connection).ok().unwrap().0.players;
        players.iter().map(|player| player.avatar).collect()
    }

    fn seat(rooms: &Test, connection: &Connection) -> Result<PlayerIndex> {
        rooms.seat(connection)
    }

    fn error<T>(result: Result<T>) -> Option<Refused> {
        result.err()
    }

    #[test]
    fn names_that_look_the_same_count_as_the_same() {
        for (first, second, same) in [
            ("Ana", "aNA", true),
            ("Ana", "Ａｎａ", true),
            ("Zoe\u{301}", "ZO\u{c9}", true),
            ("Straße", "STRASSE", true),
            ("Straße", "STRAẞE", true),
            ("ΟΔΟΣ", "οδος", true),
            ("ﬁn", "FIN", true),
            // Each needs one of the two steps of NFKC.
            ("㎏", "KG", true),
            ("ΐ", "Ϊ\u{301}", true),
            ("Big Ben", "Big  Ben", true),
            ("Big Ben", "BigBen", false),
            ("Ana", "Anna", false),
            // An uppercase i and a lowercase L.
            ("Ian", "lan", false),
            ("Zoe", "Zoé", false),
        ] {
            let (mut rooms, now) = setup();
            let (host, _) = create(&mut rooms, now);
            join(&mut rooms, host.code(), first, now).unwrap_or_else(|_| panic!("{first}"));
            let expected = same.then_some(NameTaken.into());
            let joined = join(&mut rooms, host.code(), second, now);
            assert_eq!(error(joined), expected, "{first} {second}");
        }
    }

    /// One that nobody in the room has.
    fn free_avatar(rooms: &Test, connection: &Connection) -> Avatar {
        let taken = avatars(rooms, connection);
        let free = AVATARS.into_iter().find(|avatar| !taken.contains(avatar));
        free.unwrap()
    }

    #[test]
    fn players_who_left_the_lobby_hold_their_seat_for_a_minute() {
        let (mut rooms, now) = setup();
        let (host, host_token) = create(&mut rooms, now);
        let (ana, ana_token) = rooms
            .join(
                host.code.clone(),
                name("Ana"),
                address(1),
                now,
                |_, _, _| Ok(()),
            )
            .ok()
            .unwrap();
        for player in ["B", "C", "D"] {
            join(&mut rooms, host.code(), player, now).ok().unwrap();
        }
        assert_eq!(
            error(join(&mut rooms, host.code(), "E", now)),
            Some(RoomFull.into())
        );
        // Everyone has their own animal from the start, and can change it.
        assert_eq!(
            avatars(&rooms, &host).iter().collect::<HashSet<_>>().len(),
            5
        );
        let free = free_avatar(&rooms, &host);
        for _ in 0..2 {
            rooms.choose_avatar(&host, free, now).unwrap();
            assert_eq!(avatars(&rooms, &host)[0], free);
        }
        let taken = rooms.choose_avatar(&ana, free, now);
        assert_eq!(error(taken), Some(AvatarTaken.into()));

        // For a minute from when they drop, the host still holds everything.
        let now = now + HOLD;
        rooms.disconnect(&host, now);
        let still_held = now + HOLD - Duration::from_secs(1);
        assert_eq!(lobby(&rooms, &ana, still_held).1, 0);
        let start = rooms.start(&ana, still_held, deal);
        assert_eq!(error(start), Some(HostOnly.into()));
        let taken = rooms.choose_avatar(&ana, free, still_held);
        assert_eq!(error(taken), Some(AvatarTaken.into()));
        for (player, expected) in [("Host", NameTaken), ("E", RoomFull)] {
            let joined = join(&mut rooms, host.code(), player, still_held);
            assert_eq!(error(joined), Some(expected.into()));
        }

        // Then their place looks open. Until they come back, Ana is the host, and may take their animal.
        let now = now + HOLD;
        assert_eq!(
            lobby(&rooms, &ana, now),
            (["open", "Ana*", "B*", "C*", "D*"].map(Into::into).into(), 1)
        );
        let old = avatars(&rooms, &ana)[1];
        rooms.choose_avatar(&ana, free, now).unwrap();
        assert_eq!(avatars(&rooms, &ana)[..2], [old, free]);
        let (host, replaced) = rooms.reconnect(&host_token).ok().unwrap();
        let everyone = ["Host*", "Ana*", "B*", "C*", "D*"].map(Into::into).into();
        assert_eq!(lobby(&rooms, &ana, now), (everyone, 0));
        assert_eq!(replaced, None);

        // A new player takes the place of one who is away, but not with that player's token.
        rooms.disconnect(&host, now);
        rooms.disconnect(&ana, now);
        let now = now + HOLD;
        join(&mut rooms, host.code(), "E", now).ok().unwrap();
        assert_eq!(
            error(rooms.reconnect(&host_token)),
            Some(SeatNotFound.into())
        );
        let new_ana = join(&mut rooms, host.code(), "ana", now).ok().unwrap();
        assert_eq!(
            lobby(&rooms, &new_ana, now),
            (["B*", "C*", "D*", "E*", "ana*"].map(Into::into).into(), 0)
        );
        assert_eq!(
            error(rooms.reconnect(&ana_token)),
            Some(SeatNotFound.into())
        );
    }

    #[test]
    fn a_token_gives_a_seat_back() {
        let (mut rooms, now) = setup();
        let (host, token) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        rooms.start(&host, now, deal).unwrap();
        let host_seat = seat(&rooms, &host).unwrap();

        rooms.disconnect(&host, now);
        assert_eq!(
            error(rooms.reconnect(&random_token())),
            Some(SeatNotFound.into())
        );

        let (first, replaced) = rooms.reconnect(&token).ok().unwrap();
        assert_eq!((seat(&rooms, &first), replaced), (Ok(host_seat), None));
        let (second, replaced) = rooms.reconnect(&token).ok().unwrap();
        assert_eq!(
            (seat(&rooms, &second), replaced),
            (Ok(host_seat), Some(first.id()))
        );

        // The old page has lost the seat, and closing it doesn't disconnect the new one.
        assert_eq!(
            error(rooms.game_to_move_in(&first, 1)),
            Some(OpenedElsewhere.into())
        );
        assert_eq!(seat(&rooms, &first), Err(OpenedElsewhere.into()));
        rooms.disconnect(&first, now);
        let connections: HashSet<_> = rooms.room(&second).ok().unwrap().0.connections().collect();
        let ana_seat = seat(&rooms, &ana).unwrap();
        assert_eq!(
            connections,
            [(second.id(), host_seat.into()), (ana.id(), ana_seat.into())].into()
        );

        // The token is 32 bytes too, so it would fit where its hash should be.
        for player in &rooms.room(&second).ok().unwrap().0.players {
            let hash = serde_json::to_value(&player.token).unwrap();
            assert_ne!(hash, json!(token.as_str().as_bytes()));
        }
    }

    #[test]
    fn only_the_host_chooses_the_setting_and_a_listed_variant() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        let recipe = |recipe: &str| Recipe::try_from(recipe.to_owned()).unwrap();
        let rainbow = recipe("r-y-g-b-ra");
        assert_eq!(
            error(rooms.choose_variant(&ana, &rainbow, now)),
            Some(HostOnly.into())
        );
        let by_guest = rooms.choose_setting(&ana, Setting::River, now);
        assert_eq!(error(by_guest), Some(HostOnly.into()));
        rooms.choose_variant(&host, &rainbow, now).unwrap();
        // This one is valid, but not on the list.
        let unlisted = rooms.choose_variant(&host, &recipe("r-y-g-b-bk"), now);
        assert_eq!(error(unlisted), Some(UnknownVariant.into()));
        let mut dealt = None;
        let start = rooms.start(&host, now, |new| {
            dealt = Some(new.variant.engine_variant().recipe.as_str());
            deal(new)
        });
        assert_eq!((start, dealt), (Ok(()), Some("r-y-g-b-ra")));
        let late = rooms.choose_variant(&host, &rainbow, now);
        assert_eq!(error(late), Some(GameAlreadyStarted.into()));
        let late = rooms.choose_setting(&host, Setting::River, now);
        assert_eq!(error(late), Some(GameAlreadyStarted.into()));
    }

    #[test]
    fn a_start_seats_those_who_hold_a_seat_with_an_animal_each() {
        let mut host_seats = BTreeSet::new();
        let mut free_avatars = HashSet::new();
        for _ in 0..100 {
            let (mut rooms, now) = setup();
            let (host, _) = create(&mut rooms, now);
            let away = join(&mut rooms, host.code(), "Away", now).ok().unwrap();
            rooms.disconnect(&away, now);
            let now = now + HOLD;
            assert_eq!(
                error(rooms.start(&host, now, deal)),
                Some(NotEnoughPlayers.into())
            );
            let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
            let chosen = free_avatar(&rooms, &ana);
            rooms.choose_avatar(&ana, chosen, now).unwrap();
            assert_eq!(error(rooms.start(&ana, now, deal)), Some(HostOnly.into()));
            let failed = rooms.start(&host, now, |_| Err(ServerError));
            assert_eq!(error(failed), Some(ServerError.into()));
            assert_eq!(lobby(&rooms, &host, now).0, ["Host*", "open", "Ana*"]);

            // Ana's phone has just disconnected.
            rooms.disconnect(&ana, now);
            rooms.start(&host, now, deal).unwrap();
            let names = rooms.room(&host).ok().unwrap().0.game().unwrap().1.clone();
            let seat = seat(&rooms, &host).unwrap().index();
            assert_eq!((names.len(), names[seat].as_str()), (2, "Host"));
            let avatars = avatars(&rooms, &host);
            assert_eq!(avatars[1 - seat], chosen);
            assert!(avatars[seat] != avatars[1 - seat]);
            free_avatars.insert(avatars[seat]);
            assert_eq!(
                error(rooms.start(&host, now, deal)),
                Some(GameAlreadyStarted.into())
            );
            let late = rooms.choose_avatar(&host, Avatar::Fox, now);
            assert_eq!(error(late), Some(GameAlreadyStarted.into()));
            let late = rooms.choose_hat(&host, Some(Hat::Crown));
            assert_eq!(error(late), Some(GameAlreadyStarted.into()));
            host_seats.insert(seat);
        }
        assert_eq!(host_seats, [0, 1].into());
        assert!(free_avatars.len() > 4);
    }

    #[test]
    fn restarts_are_spaced_out_and_old_game_numbers_are_ignored() {
        let (mut rooms, now) = setup();
        let (host, token) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        assert_eq!(
            error(rooms.restart(&ana, 1, now, deal)),
            Some(GameNotStarted.into())
        );
        rooms.start(&host, now, deal).unwrap();
        let number = |rooms: &Test| rooms.room(&ana).ok().unwrap().0.game().unwrap().0;

        let second = Duration::from_secs(1);
        let early = rooms.restart(&ana, 1, now + RESTART_COOLDOWN - second, deal);
        assert_eq!(early, Err(Refused::For(second)));
        let now = now + RESTART_COOLDOWN;
        assert_eq!(
            rooms.restart(&ana, 1, now, |_| Err(ServerError)),
            Err(ServerError.into())
        );
        assert_eq!(number(&rooms), 1);
        // The failed attempt counts too. The host stays in the game while away.
        rooms.disconnect(&host, now);
        let wait = Err(Refused::For(RESTART_COOLDOWN));
        assert_eq!(rooms.restart(&ana, 1, now, deal), wait);
        let now = now + HOLD;
        assert_eq!(rooms.restart(&ana, 1, now, deal), Ok(true));
        assert_eq!(rooms.restart(&ana, 2, now, deal), wait);
        let (host, _) = rooms.reconnect(&token).ok().unwrap();
        // The host pressed Restart at the same moment.
        assert_eq!(rooms.restart(&host, 1, now, deal), Ok(false));
        assert_eq!(
            rooms.restart(&host, 1, now + RESTART_COOLDOWN, deal),
            Ok(false)
        );
        assert_eq!(number(&rooms), 2);

        assert_eq!(rooms.game_to_move_in(&ana, 1), Ok(None));
        let ana_seat = seat(&rooms, &ana).unwrap();
        let (moving, game) = rooms.game_to_move_in(&ana, 2).unwrap().unwrap();
        assert_eq!((moving, game[ana_seat.index()].as_str()), (ana_seat, "Ana"));
    }

    #[test]
    fn a_restart_shuffles_the_seats_and_keeps_the_players() {
        let (mut rooms, mut now) = setup();
        let (host, host_token) = create(&mut rooms, now);
        let mut tokens = vec![("Host", host_token)];
        for player in ["Ana", "Away"] {
            let joined = rooms.join(
                host.code.clone(),
                name(player),
                address(1),
                now,
                |_, _, _| Ok(()),
            );
            let (connection, token) = joined.ok().unwrap();
            tokens.push((player, token));
            if player == "Away" {
                rooms.start(&host, now, deal).unwrap();
                rooms.disconnect(&connection, now);
            }
        }
        // Everyone by seat, with their animal, token and connection.
        let players = |rooms: &Test| -> Vec<_> {
            let players = &rooms.room(&host).ok().unwrap().0.players;
            let player = |p: &Player| {
                (
                    p.name.as_str().to_owned(),
                    p.avatar,
                    serde_json::to_value(&p.token).unwrap(),
                    p.connection,
                )
            };
            players.iter().map(player).collect()
        };
        let sorted = |rooms: &Test| {
            let mut players = players(rooms);
            players.sort_by(|a, b| a.0.cmp(&b.0));
            players
        };

        let everyone = sorted(&rooms);
        let mut starters = HashSet::new();
        for number in 1..=60 {
            now += RESTART_COOLDOWN;
            let before = players(&rooms);
            let failed = rooms.restart(&host, number, now, |_| Err(ServerError));
            assert_eq!(failed, Err(ServerError.into()));
            assert_eq!(players(&rooms), before);

            now += RESTART_COOLDOWN;
            assert_eq!(rooms.restart(&host, number, now, deal), Ok(true));
            assert_eq!(sorted(&rooms), everyone);
            let names: Vec<_> = players(&rooms).into_iter().map(|player| player.0).collect();
            let (room, _) = rooms.room(&host).ok().unwrap();
            let seat = seat(&rooms, &host).unwrap();
            assert_eq!(room.game(), Some((number + 1, &names)));
            assert_eq!(names[seat.index()], "Host");
            starters.insert(names[0].clone());
        }
        assert_eq!(starters.len(), 3);
        for (player, token) in tokens {
            let (connection, _) = rooms.reconnect(&token).ok().unwrap();
            let seat = seat(&rooms, &connection).unwrap();
            let (room, _) = rooms.room(&connection).ok().unwrap();
            assert_eq!(room.game().unwrap().1[seat.index()], player);
        }
    }

    #[test]
    fn anyone_can_take_everyone_back_to_the_lobby() {
        let (mut rooms, now) = setup();
        let store = store();
        let (host, host_token) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        let (gone, gone_token) = rooms
            .join(
                host.code.clone(),
                name("Gone"),
                address(1),
                now,
                |_, _, _| Ok(()),
            )
            .ok()
            .unwrap();
        // There is no game to end yet.
        assert_eq!(rooms.return_to_lobby(&ana, 0, &store), Ok(false));
        rooms.start(&host, now, deal).unwrap();
        rooms.disconnect(&gone, now);

        let now = now + HOLD;
        let failed = rooms.return_to_lobby(&ana, 1, &broken_store(DROP));
        assert_eq!(failed, Err(ServerError.into()));
        assert!(rooms.room(&ana).ok().unwrap().0.game().is_some());
        assert_eq!(rooms.return_to_lobby(&ana, 2, &store), Ok(false));
        rooms.disconnect(&host, now);
        assert_eq!(rooms.return_to_lobby(&ana, 1, &store), Ok(true));
        // The order of joining is back, whatever the seats were, so the host is the same.
        let players = |players: [&str; 3]| players.map(str::to_owned).to_vec();
        let expected = (players(["Host", "Ana*", "open"]), 0);
        assert_eq!(lobby(&rooms, &ana, now), expected);
        assert_eq!(rooms.return_to_lobby(&ana, 1, &store), Ok(false));

        // The host is gone for good, too, and someone new comes.
        let now = now + HOLD;
        let expected = (players(["open", "Ana*", "open"]), 1);
        assert_eq!(lobby(&rooms, &ana, now), expected);
        join(&mut rooms, ana.code(), "New", now).ok().unwrap();
        rooms.start(&ana, now, deal).unwrap();
        let (room, _) = rooms.room(&ana).ok().unwrap();
        let (number, game) = room.game().unwrap();
        // A late message for game 1 can't be about this one.
        assert_eq!((number, game.len()), (2, 2));
        for token in [host_token, gone_token] {
            assert_eq!(error(rooms.reconnect(&token)), Some(SeatNotFound.into()));
        }
    }

    /// The names of those who watch, as everyone is told.
    fn watching(rooms: &Test, code: &RoomCode, now: Instant) -> Vec<String> {
        let message = rooms.rooms[code].message(Place::Watching, now);
        let ServerMessage::Room { watchers, .. } = message else {
            panic!("not a room message");
        };
        let names = watchers.iter().map(|watcher| watcher.name.as_str().to_owned());
        names.collect()
    }

    #[test]
    fn those_who_come_during_a_game_watch_it_and_play_in_the_next() {
        let (mut rooms, now) = setup();
        let (host, host_token) = create(&mut rooms, now);
        let code = host.code().clone();
        join(&mut rooms, &code, "Ana", now).ok().unwrap();
        rooms.start(&host, now, deal).unwrap();

        let (eve, eve_token) = rooms
            .join(code.clone(), name("Eve"), address(1), now, |_, _, _| Ok(()))
            .ok()
            .unwrap();
        assert!(rooms.room(&eve).ok().unwrap().1 == Place::Watching);
        assert_eq!(lobby(&rooms, &host, now).0.len(), 2);
        assert_eq!(watching(&rooms, &code, now), ["Eve"]);
        let refused = Some(Refused::from(InvalidMessage));
        assert_eq!(error(rooms.game_to_move_in(&eve, 1)), refused);
        let later = now + RESTART_COOLDOWN;
        assert_eq!(error(rooms.restart(&eve, 1, later, deal)), refused);
        let left = rooms.return_to_lobby(&eve, 1, &store());
        assert_eq!(error(left), refused);
        // Players keep their names however long they are away, and so do those who watch, for a minute.
        for (player, late) in [("ana", HOLD), ("host", HOLD), ("eve", Duration::ZERO)] {
            let joined = join(&mut rooms, &code, player, now + late);
            assert_eq!(error(joined), Some(NameTaken.into()), "{player}");
        }
        for player in ["B", "C", "D", "E"] {
            join(&mut rooms, &code, player, now).ok().unwrap();
        }
        let late = join(&mut rooms, &code, "F", now);
        assert_eq!(error(late), Some(RoomFull.into()));

        // Eve's phone drops, and comes back to the same place.
        rooms.disconnect(&eve, now);
        assert_eq!(watching(&rooms, &code, now).len(), 5);
        assert_eq!(watching(&rooms, &code, now + HOLD).len(), 4);
        let (eve, _) = rooms.reconnect(&eve_token).ok().unwrap();
        assert_eq!(watching(&rooms, &code, now + HOLD)[0], "Eve");
        // A player comes back to their seat, also with others waiting for one.
        rooms.disconnect(&host, now);
        let (host, _) = rooms.reconnect(&host_token).ok().unwrap();
        assert!(seat(&rooms, &host).is_ok());

        // A restart that fails changes nothing.
        let failed = rooms.restart(&host, 1, later, |_| Err(ServerError));
        assert_eq!(failed, Err(ServerError.into()));
        assert_eq!(watching(&rooms, &code, now).len(), 5);
        // There are seats for the first three who are there. The host is away, but keeps theirs.
        let b = rooms.rooms[&code].watchers[1].connection.unwrap();
        let b = Connection {
            code: code.clone(),
            id: b,
        };
        rooms.disconnect(&b, now);
        rooms.disconnect(&host, now);
        let later = later + HOLD;
        let host_away = rooms.reconnect(&host_token).ok().unwrap().0;
        assert_eq!(rooms.restart(&host_away, 1, later, deal), Ok(true));
        let mut names = lobby(&rooms, &host_away, later).0;
        names.sort();
        assert_eq!(names, ["Ana*", "C*", "D*", "Eve*", "Host*"]);
        assert_eq!(watching(&rooms, &code, now), ["B", "E"]);
        assert_eq!(watching(&rooms, &code, later), ["E"]);
        let animals: HashSet<_> = avatars(&rooms, &eve).into_iter().collect();
        assert_eq!(animals.len(), 5);
        assert!(seat(&rooms, &eve).is_ok());
    }

    #[test]
    fn those_who_watch_get_a_place_in_the_lobby_once_one_is_open() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let code = host.code().clone();
        for player in ["A", "B", "C"] {
            join(&mut rooms, &code, player, now).ok().unwrap();
        }
        rooms.start(&host, now, deal).unwrap();
        for player in ["D", "E", "F"] {
            join(&mut rooms, &code, player, now).ok().unwrap();
        }
        rooms.seat_watchers(&code, now);
        assert_eq!(watching(&rooms, &code, now), ["D", "E", "F"], "in a game");
        let later = now + RESTART_COOLDOWN;
        let returned = rooms.return_to_lobby(&host, 1, &store());
        assert_eq!(returned, Ok(true));
        rooms.seat_watchers(&code, later);
        let expected = ["Host*", "A*", "B*", "C*", "D*"].map(str::to_owned);
        assert_eq!(lobby(&rooms, &host, later), (expected.to_vec(), 0));
        assert_eq!(watching(&rooms, &code, later), ["E", "F"]);
        let full = join(&mut rooms, &code, "G", later);
        assert_eq!(error(full), Some(RoomFull.into()));

        // The next in line takes the place of someone who is removed, or away for a minute.
        let a = rooms.remove_player(&host, &name("A"), later).ok().unwrap();
        assert!(a.is_some());
        rooms.seat_watchers(&code, later);
        assert_eq!(watching(&rooms, &code, later), ["F"]);
        let b = rooms.rooms[&code].players[1].connection.unwrap();
        rooms.disconnect(
            &Connection {
                code: code.clone(),
                id: b,
            },
            later,
        );
        rooms.seat_watchers(&code, later);
        assert_eq!(watching(&rooms, &code, later), ["F"]);
        let later = later + HOLD;
        rooms.seat_watchers(&code, later);
        let expected = ["Host*", "C*", "D*", "E*", "F*"].map(str::to_owned);
        assert_eq!(lobby(&rooms, &host, later), (expected.to_vec(), 0));
        assert!(watching(&rooms, &code, later).is_empty());
    }

    #[test]
    fn those_who_watch_choose_a_free_animal_and_keep_it_when_they_play() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let code = host.code().clone();
        // Before Ana, who might get the cow.
        rooms.choose_avatar(&host, Avatar::Cow, now).unwrap();
        let ana = join(&mut rooms, &code, "Ana", now).ok().unwrap();
        rooms.choose_avatar(&ana, Avatar::Fox, now).unwrap();
        rooms.start(&host, now, deal).unwrap();
        let [dan, eve] = ["Dan", "Eve"].map(|name| join(&mut rooms, &code, name, now).ok().unwrap());
        let shown = |rooms: &Test, now| {
            let message = rooms.rooms[&code].message(Place::Watching, now);
            let ServerMessage::Room { watchers, .. } = message else {
                panic!()
            };
            let avatars = watchers.iter().map(|watcher| watcher.avatar);
            avatars.collect::<Vec<_>>()
        };
        assert_eq!(shown(&rooms, now), [None, None]);
        let acts = |rooms: &Test, who| rooms.room(who).ok().unwrap().0.shown_watcher(who).is_some();
        assert!(!acts(&rooms, &dan));

        let taken = Err(AvatarTaken.into());
        assert_eq!(rooms.choose_avatar(&dan, Avatar::Cow, now), taken);
        let early = rooms.choose_hat(&dan, Some(Hat::Crown));
        assert_eq!(early, Err(ErrorCode::InvalidMessage.into()));
        rooms.choose_avatar(&dan, Avatar::Bear, now).unwrap();
        rooms.choose_avatar(&dan, Avatar::Bear, now).unwrap();
        rooms.choose_hat(&dan, Some(Hat::Crown)).unwrap();
        assert_eq!(rooms.choose_avatar(&eve, Avatar::Bear, now), taken);
        assert_eq!(shown(&rooms, now), [Some(Avatar::Bear), None]);
        assert!(acts(&rooms, &dan) && !acts(&rooms, &eve) && !acts(&rooms, &ana));

        // Once Dan has been away for a minute, Eve can have his.
        rooms.disconnect(&dan, now);
        assert_eq!(rooms.choose_avatar(&eve, Avatar::Bear, now), taken);
        let now = now + HOLD;
        rooms.choose_avatar(&eve, Avatar::Bear, now).unwrap();
        assert_eq!(shown(&rooms, now), [Some(Avatar::Bear)]);
        assert!(!rooms.rooms[&code].watchers[0].chosen);

        // In the next game, she plays as the same.
        assert_eq!(rooms.restart(&host, 1, now, deal), Ok(true));
        let seat = seat(&rooms, &eve).unwrap();
        assert!(avatars(&rooms, &host)[seat.index()] == Avatar::Bear);
    }

    #[test]
    fn everyone_has_another_animal_in_a_full_room() {
        let (mut rooms, now) = setup();
        let store = store();
        let (host, _) = create(&mut rooms, now);
        let code = host.code().clone();
        for player in ["A", "B", "C", "D"] {
            join(&mut rooms, &code, player, now).ok().unwrap();
        }
        rooms.start(&host, now, deal).unwrap();
        for watcher in ["E", "F", "G", "H", "I"] {
            let watcher = join(&mut rooms, &code, watcher, now).ok().unwrap();
            let free = AVATARS.into_iter().find(|&avatar| rooms.choose_avatar(&watcher, avatar, now).is_ok());
            assert!(free.is_some());
        }
        let room = &rooms.rooms[&code];
        let everyone = room.players.iter().chain(&room.watchers);
        assert_eq!(everyone.map(|p| p.avatar).collect::<HashSet<_>>().len(), 10);

        // Back in the lobby, the players can have any that no player has.
        assert_eq!(rooms.return_to_lobby(&host, 1, &store), Ok(true));
        let watched = rooms.rooms[&code].watchers[2].avatar;
        rooms.choose_avatar(&host, watched, now).unwrap();
        assert!(!rooms.rooms[&code].watchers[2].chosen);
        assert!(rooms.rooms[&code].watchers[3].chosen);
    }

    #[test]
    fn someone_who_stops_watching_is_gone_and_one_who_watches_keeps_the_room() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        rooms.start(&host, now, deal).unwrap();
        let (eve, token) = rooms
            .join(
                host.code.clone(),
                name("Eve"),
                address(1),
                now,
                |_, _, _| Ok(()),
            )
            .ok()
            .unwrap();
        rooms.disconnect(&host, now);
        rooms.disconnect(&ana, now);
        let now = now + EXPIRY;
        rooms.delete_expired(now, &store()).unwrap();
        rooms.leave(&eve, now);
        assert!(watching(&rooms, host.code(), now).is_empty());
        assert_eq!(error(rooms.reconnect(&token)), Some(SeatNotFound.into()));
        rooms.delete_expired(now + EXPIRY, &store()).unwrap();
        assert!(rooms.rooms.is_empty());
    }

    #[test]
    fn the_host_can_remove_players_from_the_lobby_and_they_can_join_again() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let (ana, token) = rooms
            .join(
                host.code.clone(),
                name("Ana"),
                address(1),
                now,
                |_, _, _| Ok(()),
            )
            .ok()
            .unwrap();
        let ben = join(&mut rooms, host.code(), "Ben", now).ok().unwrap();
        let remove =
            |rooms: &mut Test, by: &Connection, who| rooms.remove_player(by, &name(who), now);
        assert_eq!(remove(&mut rooms, &ana, "Ben"), Err(HostOnly.into()));
        assert_eq!(
            remove(&mut rooms, &host, "Host"),
            Err(InvalidMessage.into())
        );
        assert_eq!(remove(&mut rooms, &host, "Nobody"), Ok(None));
        assert_eq!(remove(&mut rooms, &host, "Ana"), Ok(Some(ana.id())));
        assert_eq!(lobby(&rooms, &host, now).0, ["Host*", "Ben*"]);
        assert_eq!(error(rooms.reconnect(&token)), Some(SeatNotFound.into()));
        join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        // Also someone who is away.
        rooms.disconnect(&ben, now);
        assert_eq!(remove(&mut rooms, &host, "Ben"), Ok(None));
        assert_eq!(lobby(&rooms, &host, now).0, ["Host*", "Ana*"]);
        rooms.start(&host, now, deal).unwrap();
        let late = remove(&mut rooms, &host, "Ana");
        assert_eq!(late, Err(GameAlreadyStarted.into()));
    }

    #[test]
    fn empty_rooms_are_deleted_after_a_time_that_depends_on_their_game() {
        for (state, limit) in [
            ("lobby", EMPTY_LOBBY),
            ("finished", EMPTY_FINISHED),
            ("playing", EXPIRY),
        ] {
            let (mut rooms, now) = setup();
            let (host, token) = create(&mut rooms, now);
            let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
            if state != "lobby" {
                rooms.start(&host, now, deal).unwrap();
                let (_, game) = rooms.game_to_move_in(&host, 1).unwrap().unwrap();
                game.push(state.into());
            }
            let exists = |rooms: &mut Test, now| {
                rooms.delete_expired(now, &store()).unwrap();
                rooms.room_by_code(host.code()).is_some()
            };
            let second = Duration::from_secs(1);

            // It stays while anyone is connected, and coming back starts the wait again.
            rooms.disconnect(&host, now);
            let now = now + 9 * EXPIRY;
            assert!(exists(&mut rooms, now), "{state}");
            rooms.disconnect(&ana, now);
            let now = now + EMPTY_FINISHED - second;
            let (host, _) = rooms.reconnect(&token).ok().unwrap();
            rooms.disconnect(&host, now);
            assert!(exists(&mut rooms, now + limit - second), "{state}");
            assert!(!exists(&mut rooms, now + limit), "{state}");
            let joined = join(&mut rooms, host.code(), "Ben", now);
            assert_eq!(error(joined), Some(WrongCode.into()));
            assert_eq!(error(rooms.reconnect(&token)), Some(SeatNotFound.into()));
        }
    }

    #[test]
    fn a_lobby_lasts_an_hour_after_the_last_player_leaves() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        rooms.disconnect(&ana, now);
        let now = now + EMPTY_LOBBY;
        rooms.leave(&host, now);
        let later = now + EMPTY_LOBBY - Duration::from_secs(1);
        rooms.delete_expired(later, &store()).unwrap();
        // Ana, who dropped an hour before, doesn't hold their seat again.
        let new = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        assert_eq!(lobby(&rooms, &new, now), (vec!["Ana*".into()], 0));
        rooms.leave(&new, now);
        rooms.delete_expired(later, &store()).unwrap();
        assert!(rooms.room_by_code(host.code()).is_some());
        rooms.delete_expired(now + EMPTY_LOBBY, &store()).unwrap();
        assert!(rooms.rooms.is_empty());
    }

    #[test]
    fn during_a_game_the_name_of_someone_disconnected_gives_their_seat_back() {
        let (mut rooms, now) = setup();
        let (host, old_token) = create(&mut rooms, now);
        let code = host.code().clone();
        let ana = join(&mut rooms, &code, "Ana", now).ok().unwrap();
        rooms.start(&host, now, deal).unwrap();
        let host_seat = seat(&rooms, &host).unwrap();

        // Not while they are connected.
        for player in ["host", "Ana"] {
            assert_eq!(
                error(join(&mut rooms, &code, player, now)),
                Some(NameTaken.into())
            );
        }
        rooms.disconnect(&host, now);
        assert_eq!(
            error(join(&mut rooms, &code, "Ana", now)),
            Some(NameTaken.into())
        );
        // Another name only watches.
        let ben = join(&mut rooms, &code, "Ben", now).ok().unwrap();
        assert_eq!(rooms.rooms[&code].watchers.len(), 1);
        rooms.leave(&ben, now);

        // If the new token can't be saved, nothing changes.
        let failed = rooms.join(code.clone(), name("Host"), address(1), now, |_, _, _| {
            Err(ServerError)
        });
        assert_eq!(error(failed), Some(ServerError.into()));
        let (host, _) = rooms.reconnect(&old_token).ok().unwrap();
        rooms.disconnect(&host, now);

        let mut changed = None;
        let joined = rooms.join(code.clone(), name("hOST"), address(1), now, |_, seat, _| {
            changed = Some(seat);
            Ok(())
        });
        let (host, token) = joined.ok().unwrap();
        assert_eq!(
            (seat(&rooms, &host), changed),
            (Ok(host_seat), Some(host_seat))
        );
        assert_eq!(
            lobby(&rooms, &ana, now)
                .0
                .iter()
                .filter(|p| p.ends_with('*'))
                .count(),
            2
        );
        assert_eq!(
            error(join(&mut rooms, &code, "Host", now)),
            Some(NameTaken.into())
        );

        // Only the new token works now.
        assert_eq!(
            error(rooms.reconnect(&old_token)),
            Some(SeatNotFound.into())
        );
        let (again, replaced) = rooms.reconnect(&token).ok().unwrap();
        assert_eq!(
            (seat(&rooms, &again), replaced),
            (Ok(host_seat), Some(host.id()))
        );
    }

    fn is_finished(game: &GameSession) -> bool {
        game.status() == Status::Finished
    }

    #[test]
    fn players_get_their_own_seats_back_after_the_server_restarts() {
        let now = Instant::now();
        let time = SystemTime::now();
        let store = store();
        let mut rooms = Rooms::new(now, is_finished);
        let created = rooms.create(name("Host"), address(0), now, &store);
        let (host, token) = created.ok().unwrap();
        let mut tokens = vec![token];
        let no_change = |_: &mut GameSession, _, _| Ok(());
        for player in ["Ana", "Ben"] {
            let joined = rooms.join(host.code.clone(), name(player), address(1), now, no_change);
            tokens.push(joined.ok().unwrap().1);
        }
        let rainbow = Recipe::try_from("r-y-g-b-ra".to_owned()).unwrap();
        rooms.choose_variant(&host, &rainbow, now).unwrap();
        rooms.choose_setting(&host, Setting::River, now).unwrap();
        let code = host.code().as_str();
        let save = |saved: &SavedGame| store.save(code, saved, time);
        let deal = |new: NewGame| {
            let game = GameSession::start(new)?;
            let saved = save(game.saved());
            saved.map_err(|_| ServerError).map(|()| game)
        };
        rooms.start(&host, now, deal).unwrap();
        // The messages that a player gets when they reconnect. They disconnect again.
        let see = |rooms: &mut Rooms<GameSession>, token: &SeatToken| {
            let (connection, _) = rooms.reconnect(token).ok().unwrap();
            let (room, seat) = rooms.room(&connection).ok().unwrap();
            let (number, game) = room.game().unwrap();
            let sent = (room.message(seat, now), game.view(seat, number).unwrap());
            let sent = (sent.0.to_json(), sent.1.to_json());
            rooms.disconnect(&connection, now);
            sent
        };
        let (sent, _) = see(&mut rooms, &tokens[0]);
        assert!(sent.contains(r#""setting":"river""#));
        // The player in seat 0 plays a card.
        let first = tokens.iter().find_map(|token| {
            let (connection, _) = rooms.reconnect(token).ok().unwrap();
            let seat = rooms.seat(&connection).unwrap();
            (seat.index() == 0).then_some(connection)
        });
        let (seat, game) = rooms
            .game_to_move_in(&first.unwrap(), 1)
            .ok()
            .unwrap()
            .unwrap();
        let play = serde_json::from_value(json!({ "type": "play", "order": 0 })).unwrap();
        game.apply(seat, play, now, save).unwrap();
        for token in &tokens {
            see(&mut rooms, token); // Now everyone is disconnected.
        }
        let before: Vec<_> = tokens.iter().map(|token| see(&mut rooms, token)).collect();

        let mut rooms = Rooms::new(now, is_finished);
        let failed = rooms
            .restore(now, &store, GameSession::rebuild)
            .ok()
            .unwrap();
        assert!(failed.is_empty());
        let after: Vec<_> = tokens.iter().map(|token| see(&mut rooms, token)).collect();
        assert_eq!(after, before);

        // The save has no token.
        assert_eq!(
            error(rooms.reconnect(&random_token())),
            Some(SeatNotFound.into())
        );
        let saved = store.load(code).ok().unwrap().unwrap();
        let saved = serde_json::to_string(&saved).unwrap();
        for token in &tokens {
            assert!(!saved.contains(token.as_str()));
            let bytes = serde_json::to_string(token.as_str().as_bytes()).unwrap();
            assert!(!saved.contains(&bytes));
        }

        // The unfinished game lasts 24 hours from the restart, and its save goes with it.
        let second = Duration::from_secs(1);
        rooms.delete_expired(now + EXPIRY - second, &store).unwrap();
        assert!(store.load(code).ok().unwrap().is_some());
        rooms.delete_expired(now + EXPIRY, &store).unwrap();
        assert!(rooms.rooms.is_empty() && store.load(code).ok().unwrap().is_none());
    }

    #[test]
    fn a_finished_game_outlives_a_restart_but_not_for_long() {
        let now = Instant::now();
        let store = store();
        let mut rooms = Rooms::new(now, is_finished);
        let created = rooms.create(name("Host"), address(0), now, &store);
        let (host, token) = created.ok().unwrap();
        let joined = rooms.join(
            host.code.clone(),
            name("Ana"),
            address(1),
            now,
            |_, _, _| Ok(()),
        );
        let (ana, _) = joined.ok().unwrap();
        let deal = |new: NewGame| GameSession::start(new);
        rooms.start(&host, now, deal).unwrap();
        let mut players = [&host, &ana];
        players.sort_by_key(|player| rooms.seat(player).unwrap());

        // Each player plays their cards in the order of drawing, until the third strike or the end.
        for turn in 0.. {
            let order = if turn < 10 {
                turn % 2 * 5 + turn / 2
            } else {
                turn
            };
            let action = json!({ "type": "play", "order": order });
            let action = serde_json::from_value(action).unwrap();
            let game = rooms.game_to_move_in(players[turn % 2], 1);
            let (seat, game) = game.ok().unwrap().unwrap();
            let save = |saved: &_| store.save(host.code().as_str(), saved, SystemTime::now());
            game.apply(seat, action, now, save).unwrap();
            if game.status() == Status::Finished {
                break;
            }
        }

        let mut rooms = Rooms::new(now, is_finished);
        let failed = rooms.restore(now, &store, GameSession::rebuild);
        assert!(failed.ok().unwrap().is_empty());
        let (host, _) = rooms.reconnect(&token).ok().unwrap();
        assert!(is_finished(
            rooms.room(&host).ok().unwrap().0.game().unwrap().1
        ));
        rooms.disconnect(&host, now);
        rooms.delete_expired(now + EMPTY_FINISHED, &store).unwrap();
        assert!(rooms.rooms.is_empty() && store.all().ok().unwrap().is_empty());
    }

    #[test]
    fn a_lobby_and_its_watchers_come_back_after_the_server_restarts() {
        let store = store();
        let (mut rooms, now) = setup();
        let (host, token) = create(&mut rooms, now);
        let code = host.code().clone();
        join(&mut rooms, &code, "Ana", now).ok().unwrap();
        rooms.save(&code, &store).unwrap();
        let restore = |rebuild: fn(SavedGame) -> saved_games::Result<Vec<String>>| {
            let (mut rooms, _) = setup();
            let failed = rooms.restore(now, &store, rebuild).ok().unwrap();
            let (host, _) = rooms.reconnect(&token).ok().unwrap();
            (rooms, host, failed.len())
        };
        let playing = |_| Ok(vec!["playing".to_owned()]);

        // In the lobby, everyone holds their seat for a minute from the restart.
        let (mut again, host_again, failed) = restore(playing);
        let names = |names: [&str; 2]| names.map(Into::into).to_vec();
        assert_eq!(failed, 0);
        assert_eq!(
            lobby(&again, &host_again, now),
            (names(["Host*", "Ana"]), 0)
        );
        assert_eq!(
            lobby(&again, &host_again, now + HOLD),
            (names(["Host*", "open"]), 0)
        );
        // It is deleted like any other lobby, also from the store.
        again.disconnect(&host_again, now);
        again.delete_expired(now + EMPTY_LOBBY, &store).unwrap();
        assert!(again.rooms.is_empty() && store.all_rooms().unwrap().is_empty());

        // In a game, whoever watched it watches again. But not Bob, if the server stopped after it had saved
        // the game that he was dealt into, and before it saved the room.
        join(&mut rooms, &code, "Eve", now).ok().unwrap();
        let mut seats = vec![];
        rooms
            .start(&host, now, |new| {
                seats.clone_from(&new.seats);
                deal(new)
            })
            .unwrap();
        let bob = join(&mut rooms, &code, "Bob", now).ok().unwrap();
        rooms.save(&code, &store).unwrap();
        let game = |seats: Vec<SavedSeat>| SavedGame {
            variant: DEFAULT_VARIANT_RECIPE.into(),
            setting: Setting::default(),
            time_control: None,
            seats,
            deck: vec![],
            moves: vec![],
            times: vec![],
        };
        let time = SystemTime::now();
        store
            .save(code.as_str(), &game(seats.clone()), time)
            .unwrap();
        let (restored, _, _) = restore(playing);
        assert_eq!(watching(&restored, &code, now), ["Bob"]);
        let room = rooms.room(&bob).ok().unwrap().0;
        seats.push(room.watchers[0].saved());
        store.save(code.as_str(), &game(seats), time).unwrap();
        let (restored, _, _) = restore(playing);
        assert!(watching(&restored, &code, now).is_empty());
        assert_eq!(restored.rooms[&code].players.len(), 4);

        // Without the game, they are back in the lobby, in the order of joining.
        let (restored, host_again, failed) = restore(|_| Err(saved_games::Error::Damaged));
        assert_eq!(failed, 1);
        let players = lobby(&restored, &host_again, now).0;
        assert_eq!(players, ["Host*", "Ana", "Eve"]);

        // Too many players can't be right.
        let mut saved = store.all_rooms().unwrap().pop().unwrap().1.unwrap();
        saved.players = vec![saved.players[0].clone(); MAX_PLAYERS + 1];
        store.save_room("AAAAAA", &saved, time).unwrap();
        assert_eq!(restore(playing).2, 1);
    }

    #[test]
    fn restoring_reports_damaged_games_and_carries_on() {
        let store = store();
        let save = |code: &str, variant: &str| {
            let saved = SavedGame {
                variant: variant.into(),
                setting: Setting::default(),
                time_control: None,
                seats: vec![],
                deck: vec![],
                moves: vec![],
                times: vec![],
            };
            store.save(code, &saved, SystemTime::now()).unwrap();
        };
        let default = DEFAULT_VARIANT_RECIPE;
        save("AAAAAA", default);
        save("CCCCCC", "r-y"); // Not on the list.
        save("short", default);
        let restore = |rebuild: fn(SavedGame) -> saved_games::Result<Vec<String>>| {
            let (mut rooms, now) = setup();
            let failed = rooms.restore(now, &store, rebuild).ok().unwrap();
            let failed: Vec<_> = failed.into_iter().map(|(code, _)| code).collect();
            let mut codes: Vec<_> = rooms
                .rooms
                .into_keys()
                .map(|c| c.as_str().to_owned())
                .collect();
            codes.sort();
            (codes, failed)
        };
        let codes = |codes: &[&str]| {
            codes
                .iter()
                .map(|&code| code.to_owned())
                .collect::<Vec<_>>()
        };
        let restored = restore(|_| Ok(vec!["playing".into()]));
        assert_eq!(restored, (codes(&["AAAAAA"]), codes(&["CCCCCC", "short"])));
        let restored = restore(|_| Err(saved_games::Error::Damaged));
        assert_eq!(restored, (vec![], codes(&["AAAAAA", "CCCCCC", "short"])));

        // With too many rooms, a new one still takes the place of an empty one.
        for _ in 0..MAX_ROOMS {
            save(random_code().as_str(), default);
        }
        let (mut rooms, now) = setup();
        let failed = rooms.restore(now, &store, |_| Ok(vec!["playing".into()]));
        assert_eq!(failed.ok().unwrap().len(), 2);
        let count = rooms.rooms.len();
        assert!(count > MAX_ROOMS);
        let created = rooms.create(name("A"), address(0), now, &store);
        assert!(created.is_ok() && rooms.rooms.len() == count);
    }

    #[test]
    fn creating_rooms_is_limited() {
        let store = store();
        let create = |rooms: &mut Test, n, now| {
            let created = rooms.create(name("A"), address(n), now, &store);
            created.map(|(connection, _)| connection)
        };
        let (mut rooms, now) = setup();
        let first: Vec<_> = (0..MAX_ROOMS)
            .map(|n| create(&mut rooms, n, now).ok().unwrap())
            .collect();
        let now = now + WINDOW;
        assert_eq!(error(create(&mut rooms, 0, now)), Some(ServerFull.into()));

        // Room 1 is a lobby, 2 an unfinished game, 3 a finished one, and 4 a lobby again.
        let mut now = now;
        for (n, game) in [
            (2, Some("unfinished")),
            (3, Some("finished")),
            (1, None),
            (4, None),
        ] {
            now += Duration::from_secs(1); // The next one empties later.
            if let Some(game) = game {
                let ana = join(&mut rooms, first[n].code(), "Ana", now);
                let deal = |_| Ok(vec![game.to_owned()]);
                rooms.start(&first[n], now, deal).unwrap();
                rooms.disconnect(&ana.ok().unwrap(), now);
            }
            rooms.disconnect(&first[n], now);
        }
        let unreadable = rooms.create(name("A"), address(0), now, &broken_store(DROP));
        assert_eq!(error(unreadable), Some(ServerError.into()));
        assert_eq!(rooms.rooms.len(), MAX_ROOMS);
        // Its save goes too, or it could come back.
        let saved = SavedGame {
            variant: DEFAULT_VARIANT_RECIPE.into(),
            setting: Setting::default(),
            time_control: None,
            seats: vec![],
            deck: vec![],
            moves: vec![],
            times: vec![],
        };
        let code = first[1].code().as_str();
        let time = SystemTime::now();
        store.save(code, &saved, time).unwrap();
        let undeletable =
            "CREATE TRIGGER t BEFORE DELETE ON games BEGIN SELECT RAISE(FAIL, ''); END";
        let undeletable = broken_store(undeletable);
        undeletable.save(code, &saved, time).unwrap();
        let refused = rooms.create(name("A"), address(0), now, &undeletable);
        assert_eq!(error(refused), Some(ServerError.into()));
        assert_eq!(rooms.rooms.len(), MAX_ROOMS);
        let exists = |rooms: &Test, n: usize| rooms.room_by_code(first[n].code()).is_some();
        create(&mut rooms, 0, now).ok().unwrap();
        assert!(!exists(&rooms, 1));
        assert!(store.load(code).ok().unwrap().is_none());
        // If its save can't be deleted, a room stays.
        let far = now + 9 * EXPIRY;
        assert!(rooms.delete_expired(far, &broken_store(DROP)).is_err());
        // Lobbies make way first, then finished games, and unfinished ones last.
        for (gone, left) in [(4, vec![2, 3]), (3, vec![2]), (2, vec![])] {
            assert!(exists(&rooms, gone));
            create(&mut rooms, 0, now).ok().unwrap();
            assert!(!exists(&rooms, gone), "{gone}");
            assert!(left.iter().all(|&n| exists(&rooms, n)), "{gone}");
        }
        assert_eq!(error(create(&mut rooms, 0, now)), Some(ServerFull.into()));

        // One home can't make rooms quickly, even if it leaves them.
        let (mut rooms, now) = setup();
        for _ in 0..30 {
            let room = create(&mut rooms, 0, now).ok().unwrap();
            rooms.leave(&room, now);
        }
        let next = create(&mut rooms, 0, now);
        assert!(matches!(error(next), Some(Refused::For(_))));
    }

    #[test]
    fn guesses_at_codes_are_limited_and_right_ones_are_free() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        for _ in 0..40 {
            let joined = join(&mut rooms, host.code(), "Host", now);
            assert_eq!(error(joined), Some(NameTaken.into()));
        }
        for _ in 0..30 {
            let joined = join(&mut rooms, &random_code(), "Ana", now);
            assert_eq!(error(joined), Some(WrongCode.into()));
        }
        // Even a right code gets no answer now.
        let joined = join(&mut rooms, host.code(), "Ana", now);
        assert!(matches!(error(joined), Some(Refused::For(_))));
    }

    #[test]
    fn a_player_can_move_to_another_room() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let (other, token) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        // A refused join leaves the old seat alone.
        assert!(join(&mut rooms, other.code(), "Host", now).is_err());
        assert_eq!(seat(&rooms, &ana), Ok(index(1)));
        let moved = join(&mut rooms, other.code(), "Ana", now).ok().unwrap();
        rooms.leave(&ana, now);
        assert_eq!(seat(&rooms, &moved), Ok(index(1)));
        assert_eq!(lobby(&rooms, &host, now).0, ["Host*"]);

        // A seat in a started game is kept.
        rooms.start(&other, now, deal).unwrap();
        rooms.leave(&other, now);
        rooms.reconnect(&token).ok().unwrap();
    }

    #[test]
    fn codes_and_tokens_are_random_and_codes_are_unused() {
        let codes: HashSet<_> = (0..1000).map(|_| random_code()).collect();
        let chars: BTreeSet<_> = codes
            .iter()
            .flat_map(|code| code.as_str().chars())
            .collect();
        assert!(codes.len() > 990);
        assert_eq!(chars, CODE_ALPHABET.chars().collect());
        let tokens: HashSet<_> = (0..1000).map(|_| random_token()).collect();
        assert_eq!(tokens.len(), 1000);

        let (mut rooms, now) = setup();
        let saved = std::cell::RefCell::new(vec![]);
        let code = rooms.unused_code(|code| {
            saved.borrow_mut().push(code.clone());
            saved.borrow().len() < 3
        });
        assert!(code == saved.borrow().get(2).cloned());
        let unreadable = rooms.create(name("A"), address(0), now, &broken_store(DROP));
        assert_eq!(error(unreadable), Some(ServerError.into()));
    }
}
