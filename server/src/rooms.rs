//! Rooms and the seats in them, in memory.
//!
//! A `Connection` is the proof that a browser has a seat. Only `create`, `join` and `reconnect` make
//! one, so a code or a name alone never gives access to a seat.
//!
//! In the lobby, a player who disconnects still holds their seat for `HOLD`, for example while their
//! phone reconnects. After that they can come back with their token, but a new player can take their
//! name or, if the room is full, their place, anyone can take their avatar, and the game starts
//! without them. After the start, every player is kept.
//!
//! Every start and restart shuffles the seats, because seat 0 always starts. So a seat number is only
//! good until the next one: look it up from the `Connection` each time.
//!
//! The host is the player who joined first, of those who hold their seat. So if the host leaves the
//! lobby, the next player takes over after `HOLD`, until the host comes back. After the start, the
//! host means nothing.
//!
//! With nobody connected, a lobby is deleted after `EMPTY_LOBBY` and a finished game after
//! `EMPTY_FINISHED`. Any room is deleted after 24 hours without use. If there are `MAX_ROOMS`, the
//! room that has been empty the longest makes way for a new one.
//!
//! For C15 (live server):
//! - `G` is `GameSession`. Give `Rooms::new` a function that says whether its `status()` is
//!   `Finished`.
//! - Keep one `Rooms` behind a lock. It never blocks, except in the `deal` and `is_saved` passed to
//!   it, so make those calls in `spawn_blocking`.
//! - Always call `disconnect` when a connection ends, also when its task fails. Otherwise its player
//!   looks connected until the room expires.
//! - Send `room` again when `HOLD` has passed since a `disconnect`, as the host may have changed.
//! - A browser plays one game at a time. It may create or join another room, but if that succeeds,
//!   always call `leave` on its old `Connection`. After `disconnect`, the old room could still deal
//!   them in.
//! - After a start or restart, send everyone `room` and then `gameStarted`, as the seats have changed.
//!   For `restarted`, look up the player's seat before calling `restart`.
//! - `join` limits guesses at codes. Don't answer in any other way whether a code exists.
//! - Call `delete_expired` regularly, also when nobody creates or joins a room.

use crate::join_limiter::{Blocked, JoinLimiter};
use crate::messages::{
    Avatar, CODE_ALPHABET, ErrorCode, Name, Recipe, RoomCode, RoomPlayer, SeatToken, ServerMessage,
};
use crate::saved_games::EXPIRY;
use crate::variants::CuratedVariant;
use hanabi_protocol::{DEFAULT_VARIANT_RECIPE, MAX_PLAYERS, MIN_PLAYERS, PlayerIndex};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};
use unicode_normalization::UnicodeNormalization;

/// With this many rooms, one guess at a code is right with a chance of 1 in 887,000.
pub const MAX_ROOMS: usize = 1000;
/// How long a lobby is kept with nobody connected, so that friends can be slow to open a link.
pub const EMPTY_LOBBY: Duration = Duration::from_secs(60 * 60);
/// How long a finished game is kept with nobody connected.
pub const EMPTY_FINISHED: Duration = Duration::from_secs(10 * 60);
/// How long a player who disconnects still holds their seat in the lobby.
pub const HOLD: Duration = Duration::from_secs(60);
/// How long after a start, or an attempt to restart, the game can be restarted.
pub const RESTART_COOLDOWN: Duration = Duration::from_secs(5);

const AVATARS: [Avatar; 9] = [
    Avatar::Penguin,
    Avatar::Bear,
    Avatar::Bunny,
    Avatar::Dog,
    Avatar::Reindeer,
    Avatar::TRex,
    Avatar::Hippo,
    Avatar::Sheep,
    Avatar::Fox,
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

/// A browser's hold on its seat, until the seat reconnects from another page.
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
    /// By seat.
    pub names: Vec<Name>,
}

/// It has no `Debug`, so that it can't be logged by mistake.
#[derive(Clone, PartialEq, Eq)]
struct TokenHash([u8; 32]);

impl TokenHash {
    /// A token is 128 random bits, so a plain hash is enough: nobody can try them all.
    fn new(token: &SeatToken) -> Self {
        Self(Sha256::digest(token.as_str()).into())
    }
}

#[derive(Clone)]
struct Player {
    name: Name,
    avatar: Option<Avatar>,
    token: TokenHash,
    /// `None` while they are disconnected.
    connection: Option<ConnectionId>,
    /// When they last joined or disconnected.
    left: Instant,
}

impl Player {
    fn holds_seat(&self, now: Instant) -> bool {
        self.connection.is_some() || now.saturating_duration_since(self.left) < HOLD
    }
}

struct Game<G> {
    /// Counts the room's games from 1.
    number: u32,
    /// When it started, or when the last attempt to restart it failed.
    last_deal: Instant,
    state: G,
}

/// `G` is a running game.
pub struct Room<G> {
    /// In seat order. In the lobby, that is the order of joining.
    players: Vec<Player>,
    variant: CuratedVariant,
    game: Option<Game<G>>,
    last_used: Instant,
}

impl<G> Room<G> {
    /// Everyone who is connected, to send them messages.
    pub fn connections(&self) -> impl Iterator<Item = (ConnectionId, PlayerIndex)> {
        let players = self.players.iter().enumerate();
        players.filter_map(|(seat, player)| Some((player.connection?, index(seat))))
    }

    /// The `room` message for the player in this seat.
    pub fn message(&self, seat: PlayerIndex, now: Instant) -> ServerMessage {
        let player = |player: &Player| RoomPlayer {
            name: player.name.clone(),
            avatar: player.avatar,
            connected: player.connection.is_some(),
        };
        let recipe = self.variant.engine_variant().recipe.clone();
        ServerMessage::Room {
            seat,
            players: self.players.iter().map(player).collect(),
            host: index(self.host(now)),
            variant: Recipe::try_from(recipe).expect("the tests check every recipe"),
        }
    }

    /// The current game and its number, which is the one to send in `gameStarted`.
    pub fn game(&self) -> Option<(u32, &G)> {
        self.game.as_ref().map(|game| (game.number, &game.state))
    }

    fn host(&self, now: Instant) -> usize {
        let holds_seat = |player: &Player| player.holds_seat(now);
        self.players.iter().position(holds_seat).unwrap_or(0)
    }

    fn seat(&self, connection: &Connection) -> Result<usize> {
        let mut connections = self.players.iter().map(|player| player.connection);
        let seat = connections.position(|id| id == Some(connection.id));
        Ok(seat.ok_or(ErrorCode::OpenedElsewhere)?)
    }

    fn is_empty(&self) -> bool {
        self.connections().next().is_none()
    }

    /// When an empty room emptied. `None` if everyone has left it for another room.
    fn emptied(&self) -> Option<Instant> {
        self.players.iter().map(|player| player.left).max()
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
            names: players.iter().map(|player| player.name.clone()).collect(),
        })?;
        self.players = players;
        self.game = Some(Game {
            number: self.game.as_ref().map_or(1, |game| game.number + 1),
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

    /// `is_saved` says whether a saved game has a code, or that can't be read.
    pub fn create(
        &mut self,
        name: Name,
        address: IpAddr,
        now: Instant,
        is_saved: impl Fn(&RoomCode) -> bool,
    ) -> Result<(Connection, SeatToken)> {
        self.creations.start_attempt(address, now)?;
        self.delete_expired(now);
        let mut replaced = None;
        if self.rooms.len() >= MAX_ROOMS {
            // The room that has been empty the longest makes way, even an unfinished game.
            let empty = self.rooms.iter().filter(|(_, room)| room.is_empty());
            let oldest = empty.min_by_key(|(_, room)| room.emptied());
            replaced = Some(oldest.ok_or(ErrorCode::ServerFull)?.0.clone());
        }
        // It gives up in the end because `is_saved` is always true if the saves can't be read.
        let code = (0..10)
            .map(|_| random_code())
            .find(|code| !self.rooms.contains_key(code) && !is_saved(code))
            .ok_or(ErrorCode::ServerError)?;
        if let Some(replaced) = replaced {
            self.rooms.remove(&replaced);
        }
        let room = Room {
            players: vec![],
            variant: CuratedVariant::find(DEFAULT_VARIANT_RECIPE).expect("it is on the list"),
            game: None,
            last_used: now,
        };
        self.rooms.insert(code.clone(), room);
        self.add_player(code, name, now)
    }

    pub fn join(
        &mut self,
        code: RoomCode,
        name: Name,
        address: IpAddr,
        now: Instant,
    ) -> Result<(Connection, SeatToken)> {
        let attempt = self.joins.start_attempt(address, now)?;
        self.delete_expired(now);
        if self.rooms.contains_key(&code) {
            self.joins.code_was_right(attempt);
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
        room.check_lobby()?;
        let same_name = |player: &Player| look(&player.name) == look(&name);
        let mut players = room.players.iter();
        if players.any(|p| same_name(p) && p.holds_seat(now)) {
            return Err(ErrorCode::NameTaken.into());
        }
        room.players.retain(|player| !same_name(player));
        if room.players.len() >= MAX_PLAYERS {
            let replaced = room.players.iter().position(|p| !p.holds_seat(now));
            room.players.remove(replaced.ok_or(ErrorCode::RoomFull)?);
        }

        let token = random_token();
        self.last_connection += 1;
        room.players.push(Player {
            name,
            avatar: None,
            token: TokenHash::new(&token),
            connection: Some(self.last_connection),
            left: now,
        });
        room.last_used = now;
        let id = self.last_connection;
        Ok((Connection { code, id }, token))
    }

    /// Also returns the connection that had the seat, if it is still open. Tell it `OpenedElsewhere`
    /// and close it.
    pub fn reconnect(
        &mut self,
        token: &SeatToken,
        now: Instant,
    ) -> Result<(Connection, Option<ConnectionId>)> {
        self.delete_expired(now);
        let hash = TokenHash::new(token);
        for (code, room) in &mut self.rooms {
            if let Some(player) = room.players.iter_mut().find(|p| p.token == hash) {
                self.last_connection += 1;
                room.last_used = now;
                let id = self.last_connection;
                let code = code.clone();
                return Ok((Connection { code, id }, player.connection.replace(id)));
            }
        }
        Err(ErrorCode::SeatNotFound.into())
    }

    /// Does nothing if the seat has reconnected from another page.
    pub fn disconnect(&mut self, connection: &Connection, now: Instant) {
        if let Ok((room, seat)) = self.seat_mut(connection) {
            room.players[seat].connection = None;
            room.players[seat].left = now;
        }
    }

    /// Like `disconnect`, but in the lobby it gives up the seat at once, also for the token.
    pub fn leave(&mut self, connection: &Connection, now: Instant) {
        match self.seat_mut(connection) {
            Ok((room, seat)) if room.game.is_none() => drop(room.players.remove(seat)),
            _ => self.disconnect(connection, now),
        }
    }

    pub fn choose_avatar(
        &mut self,
        connection: &Connection,
        avatar: Avatar,
        now: Instant,
    ) -> Result<()> {
        let (room, seat) = self.seat_mut(connection)?;
        room.check_lobby()?;
        let mut others = room.players.iter_mut().enumerate();
        let holder = others.find(|(other, p)| *other != seat && p.avatar == Some(avatar));
        if let Some((_, holder)) = holder {
            if holder.holds_seat(now) {
                return Err(ErrorCode::AvatarTaken.into());
            }
            holder.avatar = None;
        }
        room.players[seat].avatar = Some(avatar);
        room.last_used = now;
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
        room.last_used = now;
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
        let mut avatars = AVATARS;
        avatars.sort_by_cached_key(|_| random_bytes::<8>());
        for seat in 0..players.len() {
            let free = |avatar: &Avatar| players.iter().all(|p| p.avatar != Some(*avatar));
            let free = avatars.into_iter().find(free);
            players[seat].avatar = players[seat].avatar.or(free);
        }
        room.deal(players, now, deal)?;
        room.last_used = now;
        Ok(())
    }

    /// Anyone in the room may restart game `number`. Returns false, and does nothing, if that isn't
    /// the current game: the player hadn't seen the new one yet. If `deal` fails, the old game goes
    /// on, with the same seats.
    pub fn restart(
        &mut self,
        connection: &Connection,
        number: u32,
        now: Instant,
        deal: impl FnOnce(NewGame) -> std::result::Result<G, ErrorCode>,
    ) -> Result<bool> {
        let (room, _) = self.seat_mut(connection)?;
        let game = room.game.as_mut().ok_or(ErrorCode::GameNotStarted)?;
        if game.number != number {
            return Ok(false);
        }
        let elapsed = now.saturating_duration_since(game.last_deal);
        if elapsed < RESTART_COOLDOWN {
            return Err(Refused::For(RESTART_COOLDOWN - elapsed));
        }
        game.last_deal = now; // Also if this fails.
        room.deal(room.players.clone(), now, deal)?;
        room.last_used = now;
        Ok(true)
    }

    /// Game `number`, to make a move in it from this seat. `None` if it isn't the current game:
    /// ignore the move, as the player hadn't seen the new game yet.
    pub fn game_to_move_in(
        &mut self,
        connection: &Connection,
        number: u32,
        now: Instant,
    ) -> Result<Option<(PlayerIndex, &mut G)>> {
        let (room, seat) = self.seat_mut(connection)?;
        let game = room.game.as_mut().ok_or(ErrorCode::GameNotStarted)?;
        if game.number != number {
            return Ok(None);
        }
        room.last_used = now;
        Ok(Some((index(seat), &mut game.state)))
    }

    /// The room and seat of a connection, to answer it.
    pub fn room(&self, connection: &Connection) -> Result<(&Room<G>, PlayerIndex)> {
        let room = self.room_by_code(&connection.code);
        let room = room.ok_or(ErrorCode::SeatNotFound)?;
        Ok((room, index(room.seat(connection)?)))
    }

    /// Only to send everyone in a room a change, for example after a `disconnect`. Never answer a
    /// browser with it.
    pub fn room_by_code(&self, code: &RoomCode) -> Option<&Room<G>> {
        self.rooms.get(code)
    }

    /// Deletes the empty lobbies and finished games, and all rooms that nobody has used for 24 hours.
    pub fn delete_expired(&mut self, now: Instant) {
        let within = |time, limit| now.saturating_duration_since(time) < limit;
        self.rooms.retain(|_, room| {
            let limit = match &room.game {
                None => EMPTY_LOBBY,
                Some(game) if (self.is_finished)(&game.state) => EMPTY_FINISHED,
                Some(_) => EXPIRY,
            };
            let recent = room.emptied().is_some_and(|time| within(time, limit));
            within(room.last_used, EXPIRY) && (!room.is_empty() || recent)
        });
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

    /// A test's game is the names it was made with.
    type Test = Rooms<Vec<String>>;

    fn setup() -> (Test, Instant) {
        let now = Instant::now();
        let is_finished = |game: &Vec<String>| game.last().unwrap() == "finished";
        (Rooms::new(now, is_finished), now)
    }

    fn name(name: &str) -> Name {
        Name::try_from(name.to_owned()).unwrap()
    }

    fn address(n: usize) -> IpAddr {
        IpAddr::from([10, (n >> 8) as u8, n as u8, 1])
    }

    fn create(rooms: &mut Test, now: Instant) -> (Connection, SeatToken) {
        rooms
            .create(name("Host"), address(0), now, |_| false)
            .ok()
            .unwrap()
    }

    fn join(rooms: &mut Test, code: &RoomCode, player: &str, now: Instant) -> Result<Connection> {
        let joined = rooms.join(code.clone(), name(player), address(1), now);
        joined.map(|(connection, _)| connection)
    }

    fn deal(new: NewGame) -> std::result::Result<Vec<String>, ErrorCode> {
        Ok(new
            .names
            .iter()
            .map(|name| name.as_str().to_owned())
            .collect())
    }

    /// The players' names, with * after the connected ones, and the host's seat.
    fn lobby(rooms: &Test, connection: &Connection, now: Instant) -> (Vec<String>, usize) {
        let (room, seat) = rooms.room(connection).ok().unwrap();
        let message = room.message(seat, now);
        let ServerMessage::Room { players, host, .. } = message else {
            panic!("not a room message");
        };
        let show =
            |p: &RoomPlayer| format!("{}{}", p.name.as_str(), ["", "*"][p.connected as usize]);
        (players.iter().map(show).collect(), host.index())
    }

    fn avatars(rooms: &Test, connection: &Connection) -> Vec<Option<Avatar>> {
        let players = &rooms.room(connection).ok().unwrap().0.players;
        players.iter().map(|player| player.avatar).collect()
    }

    fn seat(rooms: &Test, connection: &Connection) -> Result<PlayerIndex> {
        rooms.room(connection).map(|(_, seat)| seat)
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

    #[test]
    fn players_who_left_the_lobby_hold_their_seat_for_a_minute() {
        let (mut rooms, now) = setup();
        let (host, host_token) = create(&mut rooms, now);
        let (ana, ana_token) = rooms
            .join(host.code.clone(), name("Ana"), address(1), now)
            .ok()
            .unwrap();
        for player in ["B", "C", "D"] {
            join(&mut rooms, host.code(), player, now).ok().unwrap();
        }
        assert_eq!(
            error(join(&mut rooms, host.code(), "E", now)),
            Some(RoomFull.into())
        );
        rooms.choose_avatar(&host, Avatar::Fox, now).unwrap();
        assert_eq!(
            error(rooms.choose_avatar(&ana, Avatar::Fox, now)),
            Some(AvatarTaken.into())
        );

        // For a minute, the host still holds everything.
        rooms.disconnect(&host, now);
        let still_held = now + HOLD - Duration::from_secs(1);
        assert_eq!(lobby(&rooms, &ana, still_held).1, 0);
        let start = rooms.start(&ana, still_held, deal);
        assert_eq!(error(start), Some(HostOnly.into()));
        let fox = rooms.choose_avatar(&ana, Avatar::Fox, still_held);
        assert_eq!(error(fox), Some(AvatarTaken.into()));
        for (player, expected) in [("Host", NameTaken), ("E", RoomFull)] {
            let joined = join(&mut rooms, host.code(), player, still_held);
            assert_eq!(error(joined), Some(expected.into()));
        }

        // Then Ana is the host until they come back, and may take their animal.
        let now = now + HOLD;
        assert_eq!(
            lobby(&rooms, &ana, now),
            (["Host", "Ana*", "B*", "C*", "D*"].map(Into::into).into(), 1)
        );
        rooms.choose_avatar(&ana, Avatar::Fox, now).unwrap();
        assert_eq!(avatars(&rooms, &ana)[..2], [None, Some(Avatar::Fox)]);
        let (host, replaced) = rooms.reconnect(&host_token, now).ok().unwrap();
        assert_eq!((lobby(&rooms, &ana, now).1, replaced), (0, None));

        // A new player takes the place of one who is away, but not with that player's token.
        rooms.disconnect(&host, now);
        rooms.disconnect(&ana, now);
        let now = now + HOLD;
        join(&mut rooms, host.code(), "E", now).ok().unwrap();
        assert_eq!(
            error(rooms.reconnect(&host_token, now)),
            Some(SeatNotFound.into())
        );
        let new_ana = join(&mut rooms, host.code(), "ana", now).ok().unwrap();
        assert_eq!(
            lobby(&rooms, &new_ana, now),
            (["B*", "C*", "D*", "E*", "ana*"].map(Into::into).into(), 0)
        );
        assert_eq!(avatars(&rooms, &new_ana)[4], None);
        assert_eq!(
            error(rooms.reconnect(&ana_token, now)),
            Some(SeatNotFound.into())
        );
    }

    #[test]
    fn only_the_token_gives_a_seat_back() {
        let (mut rooms, now) = setup();
        let (host, token) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        rooms.start(&host, now, deal).unwrap();
        let host_seat = seat(&rooms, &host).unwrap();

        // The code and the name of a player who dropped out are not enough.
        rooms.disconnect(&host, now);
        assert_eq!(
            error(join(&mut rooms, host.code(), "Host", now)),
            Some(GameAlreadyStarted.into())
        );
        assert_eq!(
            error(rooms.reconnect(&random_token(), now)),
            Some(SeatNotFound.into())
        );

        let (first, replaced) = rooms.reconnect(&token, now).ok().unwrap();
        assert_eq!((seat(&rooms, &first), replaced), (Ok(host_seat), None));
        let (second, replaced) = rooms.reconnect(&token, now).ok().unwrap();
        assert_eq!(
            (seat(&rooms, &second), replaced),
            (Ok(host_seat), Some(first.id()))
        );

        // The old page has lost the seat, and closing it doesn't disconnect the new one.
        assert_eq!(
            error(rooms.game_to_move_in(&first, 1, now)),
            Some(OpenedElsewhere.into())
        );
        assert_eq!(seat(&rooms, &first), Err(OpenedElsewhere.into()));
        rooms.disconnect(&first, now);
        let connections: HashSet<_> = rooms.room(&second).ok().unwrap().0.connections().collect();
        let ana_seat = seat(&rooms, &ana).unwrap();
        assert_eq!(
            connections,
            [(second.id(), host_seat), (ana.id(), ana_seat)].into()
        );

        // The token is 32 bytes too, so it would fit where its hash should be.
        for player in &rooms.room(&second).ok().unwrap().0.players {
            assert_ne!(player.token.0, token.as_str().as_bytes());
        }
    }

    #[test]
    fn only_the_host_chooses_a_listed_variant() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        let recipe = |recipe: &str| Recipe::try_from(recipe.to_owned()).unwrap();
        let rainbow = recipe("r-y-g-b-ra");
        assert_eq!(
            error(rooms.choose_variant(&ana, &rainbow, now)),
            Some(HostOnly.into())
        );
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
    }

    #[test]
    fn a_start_seats_those_who_hold_a_seat_with_an_animal_each() {
        let mut host_seats = BTreeSet::new();
        let mut free_avatars = HashSet::new();
        for _ in 0..100 {
            let (mut rooms, now) = setup();
            let (host, _) = create(&mut rooms, now);
            let away = join(&mut rooms, host.code(), "Away", now).ok().unwrap();
            rooms.choose_avatar(&away, Avatar::Bear, now).unwrap();
            rooms.disconnect(&away, now);
            let now = now + HOLD;
            assert_eq!(
                error(rooms.start(&host, now, deal)),
                Some(NotEnoughPlayers.into())
            );
            let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
            rooms.choose_avatar(&ana, Avatar::Penguin, now).unwrap();
            assert_eq!(error(rooms.start(&ana, now, deal)), Some(HostOnly.into()));
            let failed = rooms.start(&host, now, |_| Err(ServerError));
            assert_eq!(error(failed), Some(ServerError.into()));
            assert_eq!(lobby(&rooms, &host, now).0, ["Host*", "Away", "Ana*"]);

            // Ana's phone has just disconnected.
            rooms.disconnect(&ana, now);
            rooms.start(&host, now, deal).unwrap();
            let names = rooms.room(&host).ok().unwrap().0.game().unwrap().1.clone();
            let seat = seat(&rooms, &host).unwrap().index();
            assert_eq!((names.len(), names[seat].as_str()), (2, "Host"));
            let avatars = avatars(&rooms, &host);
            assert_eq!(avatars[1 - seat], Some(Avatar::Penguin));
            assert!(avatars[seat] != avatars[1 - seat]);
            free_avatars.insert(avatars[seat].unwrap());
            assert_eq!(
                error(rooms.start(&host, now, deal)),
                Some(GameAlreadyStarted.into())
            );
            let late = rooms.choose_avatar(&host, Avatar::Fox, now);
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
        let (host, _) = rooms.reconnect(&token, now).ok().unwrap();
        // The host pressed Restart at the same moment.
        assert_eq!(rooms.restart(&host, 1, now, deal), Ok(false));
        assert_eq!(
            rooms.restart(&host, 1, now + RESTART_COOLDOWN, deal),
            Ok(false)
        );
        assert_eq!(number(&rooms), 2);

        assert_eq!(rooms.game_to_move_in(&ana, 1, now), Ok(None));
        let ana_seat = seat(&rooms, &ana).unwrap();
        let (moving, game) = rooms.game_to_move_in(&ana, 2, now).unwrap().unwrap();
        assert_eq!((moving, game[ana_seat.index()].as_str()), (ana_seat, "Ana"));
    }

    #[test]
    fn a_restart_shuffles_the_seats_and_keeps_the_players() {
        let (mut rooms, mut now) = setup();
        let (host, host_token) = create(&mut rooms, now);
        let mut tokens = vec![("Host", host_token)];
        for player in ["Ana", "Away"] {
            let joined = rooms.join(host.code.clone(), name(player), address(1), now);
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
                    p.token.0,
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
            let (room, seat) = rooms.room(&host).ok().unwrap();
            assert_eq!(room.game(), Some((number + 1, &names)));
            assert_eq!(names[seat.index()], "Host");
            starters.insert(names[0].clone());
        }
        assert_eq!(starters.len(), 3);
        for (player, token) in tokens {
            let (connection, _) = rooms.reconnect(&token, now).ok().unwrap();
            let (room, seat) = rooms.room(&connection).ok().unwrap();
            assert_eq!(room.game().unwrap().1[seat.index()], player);
        }
    }

    #[test]
    fn rooms_expire_after_24_idle_hours() {
        let (mut rooms, mut now) = setup();
        let (host, token) = create(&mut rooms, now);
        let code = host.code().clone();
        // Every use keeps the room for another 24 hours.
        let mut wait = |rooms: &mut Test| {
            now += EXPIRY - Duration::from_secs(1);
            rooms.delete_expired(now);
            now
        };
        let now = wait(&mut rooms);
        join(&mut rooms, &code, "Ana", now).ok().unwrap();
        let now = wait(&mut rooms);
        rooms.choose_avatar(&host, Avatar::Fox, now).unwrap();
        let now = wait(&mut rooms);
        let rainbow = Recipe::try_from("r-y-g-b-ra".to_owned()).unwrap();
        rooms.choose_variant(&host, &rainbow, now).unwrap();
        let now = wait(&mut rooms);
        let (host, _) = rooms.reconnect(&token, now).ok().unwrap();
        let now = wait(&mut rooms);
        rooms.start(&host, now, deal).unwrap();
        let now = wait(&mut rooms);
        rooms.game_to_move_in(&host, 1, now).unwrap().unwrap();
        let now = wait(&mut rooms);
        rooms.restart(&host, 1, now, deal).unwrap();
        wait(&mut rooms);
        assert!(rooms.room(&host).is_ok());

        let expired = now + EXPIRY;
        let joined = join(&mut rooms, &code, "Ben", expired);
        assert_eq!(error(joined), Some(WrongCode.into()));
        let reconnected = rooms.reconnect(&token, expired);
        assert_eq!(error(reconnected), Some(SeatNotFound.into()));
        assert!(rooms.rooms.is_empty());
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
                let (_, game) = rooms.game_to_move_in(&host, 1, now).unwrap().unwrap();
                game.push(state.into());
            }
            let exists = |rooms: &mut Test, now| {
                rooms.delete_expired(now);
                rooms.room_by_code(host.code()).is_some()
            };
            let second = Duration::from_secs(1);

            // It stays while anyone is connected, and coming back starts the wait again.
            rooms.disconnect(&host, now);
            let now = now + EXPIRY / 2;
            assert!(exists(&mut rooms, now), "{state}");
            rooms.disconnect(&ana, now);
            let now = now + EMPTY_FINISHED - second;
            let (host, _) = rooms.reconnect(&token, now).ok().unwrap();
            rooms.disconnect(&host, now);
            assert!(exists(&mut rooms, now + limit - second), "{state}");
            assert!(!exists(&mut rooms, now + limit), "{state}");
        }
    }

    #[test]
    fn a_real_game_is_deleted_soon_after_it_ends() {
        let now = Instant::now();
        let mut rooms = Rooms::new(now, |game: &GameSession| game.status() == Status::Finished);
        let created = rooms.create(name("Host"), address(0), now, |_| false);
        let (host, _) = created.ok().unwrap();
        let joined = rooms.join(host.code.clone(), name("Ana"), address(1), now);
        let (ana, _) = joined.ok().unwrap();
        let deal = |new: NewGame| GameSession::start(new.variant, &new.names);
        rooms.start(&host, now, deal).unwrap();
        let mut players = [&host, &ana];
        players.sort_by_key(|player| rooms.room(player).ok().unwrap().1);

        // Each player plays their cards in the order of drawing, until the third strike or the end.
        for turn in 0.. {
            let order = if turn < 10 {
                turn % 2 * 5 + turn / 2
            } else {
                turn
            };
            let action = json!({ "type": "play", "order": order });
            let action = serde_json::from_value(action).unwrap();
            let game = rooms.game_to_move_in(players[turn % 2], 1, now);
            let (seat, game) = game.ok().unwrap().unwrap();
            game.apply(seat, action, |_, _| Ok(())).unwrap();
            if game.status() == Status::Finished {
                break;
            }
        }
        for player in players {
            rooms.disconnect(player, now);
        }
        rooms.delete_expired(now + EMPTY_FINISHED);
        assert!(rooms.room_by_code(host.code()).is_none());
    }

    #[test]
    fn creating_rooms_is_limited() {
        let create = |rooms: &mut Test, n, now| {
            let created = rooms.create(name("A"), address(n), now, |_| false);
            created.map(|(connection, _)| connection)
        };
        let (mut rooms, now) = setup();
        let first: Vec<_> = (0..MAX_ROOMS)
            .map(|n| create(&mut rooms, n, now).ok().unwrap())
            .collect();
        let now = now + WINDOW;
        assert_eq!(error(create(&mut rooms, 0, now)), Some(ServerFull.into()));

        // The room that emptied first makes way, even if it is an unfinished game that was used last.
        let second = Duration::from_secs(1);
        let ana = join(&mut rooms, first[2].code(), "Ana", now);
        rooms.start(&first[2], now + second, deal).unwrap();
        rooms.disconnect(&ana.ok().unwrap(), now + second);
        rooms.disconnect(&first[2], now + second);
        rooms.disconnect(&first[1], now + 2 * second);
        let now = now + 2 * second;
        let unreadable = rooms.create(name("A"), address(0), now, |_| true);
        assert_eq!(error(unreadable), Some(ServerError.into()));
        assert_eq!(rooms.rooms.len(), MAX_ROOMS);
        let exists = |rooms: &Test, n: usize| rooms.room_by_code(first[n].code()).is_some();
        create(&mut rooms, 0, now).ok().unwrap();
        assert_eq!([1, 2].map(|n| exists(&rooms, n)), [true, false]);
        create(&mut rooms, 0, now).ok().unwrap();
        assert_eq!([0, 1].map(|n| exists(&rooms, n)), [true, false]);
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

        // A lobby that everyone left is gone at once.
        rooms.leave(&host, now);
        let joined = join(&mut rooms, host.code(), "Ben", now);
        assert_eq!(error(joined), Some(WrongCode.into()));

        // A seat in a started game is kept.
        rooms.start(&other, now, deal).unwrap();
        rooms.leave(&other, now);
        rooms.reconnect(&token, now).ok().unwrap();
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
        let created = rooms.create(name("A"), address(0), now, |code| {
            saved.borrow_mut().push(code.clone());
            saved.borrow().len() < 3
        });
        let code = created.ok().unwrap().0.code;
        assert!(saved.borrow().iter().position(|saved| *saved == code) == Some(2));
        let unreadable = rooms.create(name("A"), address(0), now, |_| true);
        assert_eq!(error(unreadable), Some(ServerError.into()));
    }
}
