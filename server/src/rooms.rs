//! Rooms and the seats in them, in memory.
//!
//! A `Connection` is the proof that a browser has a seat. Only `create`, `join` and `reconnect` make
//! one, so a code or a name alone never gives access to a seat.
//!
//! In the lobby, a player who disconnects can come back with their token, for example after a phone
//! slept. But they don't hold their seat: a new player can take their name or, if the room is full,
//! their place, anyone can take their avatar, and the game starts without them. After the start,
//! every seat is held.
//!
//! The host is the connected player who joined first. So if the host leaves the lobby, the next
//! player takes over, until the host comes back.
//!
//! For C15 (live server):
//! - Keep one `Rooms` behind a lock. It never blocks, except in the functions passed to it.
//! - Only make `Rooms` calls that a connection's state allows: one that has a seat can't create, join
//!   or reconnect again. Call `disconnect` when it closes.
//! - Pass every join through the `JoinLimiter`. An error other than `WrongCode` means that the code
//!   was right.
//! - Call `delete_expired` regularly, also when nobody creates or joins a room.

use crate::join_limiter::JoinLimiter;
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
/// How long after a start the game can be restarted.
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
}

struct Game<G> {
    /// Counts the room's games from 1.
    number: u32,
    started: Instant,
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
    pub fn message(&self, seat: PlayerIndex) -> ServerMessage {
        let player = |player: &Player| RoomPlayer {
            name: player.name.clone(),
            avatar: player.avatar,
            connected: player.connection.is_some(),
        };
        let recipe = self.variant.engine_variant().recipe.clone();
        ServerMessage::Room {
            seat,
            players: self.players.iter().map(player).collect(),
            host: index(self.host()),
            variant: Recipe::try_from(recipe).expect("the tests check every recipe"),
        }
    }

    /// The current game and its number.
    pub fn game(&self) -> Option<(u32, &G)> {
        self.game.as_ref().map(|game| (game.number, &game.state))
    }

    fn host(&self) -> usize {
        let connected = |player: &Player| player.connection.is_some();
        self.players.iter().position(connected).unwrap_or(0)
    }

    fn check_lobby(&self) -> Result<()> {
        match self.game {
            Some(_) => Err(ErrorCode::GameAlreadyStarted.into()),
            None => Ok(()),
        }
    }

    fn check_host_in_lobby(&self, seat: usize) -> Result<()> {
        self.check_lobby()?;
        if seat != self.host() {
            return Err(ErrorCode::HostOnly.into());
        }
        Ok(())
    }

    /// Replaces the players and the game, but only if `deal` succeeds.
    fn deal(
        &mut self,
        players: Vec<Player>,
        now: Instant,
        deal: impl FnOnce(NewGame) -> std::result::Result<G, ErrorCode>,
    ) -> Result<()> {
        let state = deal(NewGame {
            variant: self.variant,
            names: players.iter().map(|player| player.name.clone()).collect(),
        })?;
        self.players = players;
        self.game = Some(Game {
            number: self.game.as_ref().map_or(1, |game| game.number + 1),
            started: now,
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
}

impl<G> Rooms<G> {
    pub fn new(now: Instant) -> Self {
        Self {
            rooms: HashMap::new(),
            last_connection: 0,
            creations: JoinLimiter::new(now),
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
        let attempt = self.creations.start_attempt(address, now);
        attempt.map_err(|blocked| Refused::For(blocked.retry_after))?;
        self.delete_expired(now);
        if self.rooms.len() >= MAX_ROOMS {
            // Otherwise, abandoned lobbies could keep everyone out for a day.
            let rooms = self.rooms.iter();
            let empty = rooms.filter(|(_, r)| r.game.is_none() && r.connections().count() == 0);
            let oldest = empty.min_by_key(|(_, room)| room.last_used);
            let code = oldest.map(|(code, _)| code.clone());
            self.rooms.remove(&code.ok_or(ErrorCode::ServerFull)?);
        }
        // It gives up in the end because `is_saved` is always true if the saves can't be read.
        let code = (0..10)
            .map(|_| random_code())
            .find(|code| !self.rooms.contains_key(code) && !is_saved(code))
            .ok_or(ErrorCode::ServerError)?;
        let room = Room {
            players: vec![],
            variant: CuratedVariant::find(DEFAULT_VARIANT_RECIPE).expect("it is on the list"),
            game: None,
            last_used: now,
        };
        self.rooms.insert(code.clone(), room);
        self.join(code, name, now)
    }

    pub fn join(
        &mut self,
        code: RoomCode,
        name: Name,
        now: Instant,
    ) -> Result<(Connection, SeatToken)> {
        self.delete_expired(now);
        let room = self.rooms.get_mut(&code).ok_or(ErrorCode::WrongCode)?;
        room.check_lobby()?;
        let same_name = |player: &Player| look(&player.name) == look(&name);
        let away = |player: &Player| player.connection.is_none();
        if room.players.iter().any(|p| same_name(p) && !away(p)) {
            return Err(ErrorCode::NameTaken.into());
        }
        room.players.retain(|player| !same_name(player));
        if room.players.len() >= MAX_PLAYERS {
            let replaced = room.players.iter().position(away);
            room.players.remove(replaced.ok_or(ErrorCode::RoomFull)?);
        }

        let token = random_token();
        self.last_connection += 1;
        room.players.push(Player {
            name,
            avatar: None,
            token: TokenHash::new(&token),
            connection: Some(self.last_connection),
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
    pub fn disconnect(&mut self, connection: &Connection) {
        if let Ok((room, seat)) = self.seat_mut(connection) {
            room.players[seat].connection = None;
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
            if holder.connection.is_some() {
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
        room.check_host_in_lobby(seat)?;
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
        room.check_host_in_lobby(seat)?;
        let mut players = room.players.clone();
        players.retain(|player| player.connection.is_some());
        if players.len() < MIN_PLAYERS {
            return Err(ErrorCode::NotEnoughPlayers.into());
        }
        for seat in 0..players.len() {
            let free = |avatar: &Avatar| players.iter().all(|p| p.avatar != Some(*avatar));
            let free = AVATARS.into_iter().find(free);
            players[seat].avatar = players[seat].avatar.or(free);
        }
        // Seat 0 always starts, and shouldn't always be the host.
        players.sort_by_cached_key(|_| random_bytes::<8>());
        room.deal(players, now, deal)?;
        room.last_used = now;
        Ok(())
    }

    /// Anyone in the room may restart game `number`. Returns false, and does nothing, if that isn't
    /// the current game: the player hadn't seen the new one yet. If `deal` fails, the old game goes
    /// on.
    pub fn restart(
        &mut self,
        connection: &Connection,
        number: u32,
        now: Instant,
        deal: impl FnOnce(NewGame) -> std::result::Result<G, ErrorCode>,
    ) -> Result<bool> {
        let (room, _) = self.seat_mut(connection)?;
        let game = room.game.as_ref().ok_or(ErrorCode::GameNotStarted)?;
        if game.number != number {
            return Ok(false);
        }
        let elapsed = now.saturating_duration_since(game.started);
        if elapsed < RESTART_COOLDOWN {
            return Err(Refused::For(RESTART_COOLDOWN - elapsed));
        }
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

    /// The seat to show an avatar's action for, and to answer a new connection for.
    pub fn seat(&mut self, connection: &Connection) -> Result<PlayerIndex> {
        self.seat_mut(connection).map(|(_, seat)| index(seat))
    }

    /// The room that a connection has or had a seat in, to tell everyone in it about a change.
    pub fn room(&self, connection: &Connection) -> Option<&Room<G>> {
        self.rooms.get(&connection.code)
    }

    /// Deletes the rooms that nobody has used for 24 hours.
    pub fn delete_expired(&mut self, now: Instant) {
        self.rooms
            .retain(|_, room| now.saturating_duration_since(room.last_used) < EXPIRY);
    }

    fn seat_mut(&mut self, connection: &Connection) -> Result<(&mut Room<G>, usize)> {
        let room = self.rooms.get_mut(&connection.code);
        let room = room.ok_or(ErrorCode::SeatNotFound)?;
        let mut connections = room.players.iter().map(|player| player.connection);
        let seat = connections.position(|id| id == Some(connection.id));
        Ok((room, seat.ok_or(ErrorCode::OpenedElsewhere)?))
    }
}

fn index(seat: usize) -> PlayerIndex {
    PlayerIndex::new(seat).expect("a room has at most 5 seats")
}

/// Names that look the same give the same text. Lowercase and then uppercase folds case, as ẞ, ß
/// and ss show: only the first step changes ẞ, and only the second one ß.
fn look(name: &Name) -> String {
    let name: String = name.as_str().nfkc().collect();
    name.to_lowercase().to_uppercase().nfkc().collect()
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
    use ErrorCode::*;
    use std::collections::{BTreeSet, HashSet};

    /// A test's game is the names it was made with.
    type Test = Rooms<Vec<String>>;

    fn setup() -> (Test, Instant) {
        let now = Instant::now();
        (Rooms::new(now), now)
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
        let joined = rooms.join(code.clone(), name(player), now);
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
    fn lobby(rooms: &Test, connection: &Connection) -> (Vec<String>, usize) {
        let message = rooms.room(connection).unwrap().message(index(0));
        let ServerMessage::Room { players, host, .. } = message else {
            panic!("not a room message");
        };
        let show =
            |p: &RoomPlayer| format!("{}{}", p.name.as_str(), ["", "*"][p.connected as usize]);
        (players.iter().map(show).collect(), host.index())
    }

    fn avatars(rooms: &Test, connection: &Connection) -> Vec<Option<Avatar>> {
        let players = &rooms.room(connection).unwrap().players;
        players.iter().map(|player| player.avatar).collect()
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
            ("Ana", "Anna", false),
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
    fn players_who_left_the_lobby_can_return_but_do_not_hold_a_seat() {
        let (mut rooms, now) = setup();
        let (host, host_token) = create(&mut rooms, now);
        let (ana, ana_token) = rooms
            .join(host.code.clone(), name("Ana"), now)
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

        // Ana is the host while the first one is away, and may take their animal.
        rooms.disconnect(&host);
        assert_eq!(
            lobby(&rooms, &ana),
            (["Host", "Ana*", "B*", "C*", "D*"].map(Into::into).into(), 1)
        );
        rooms.choose_avatar(&ana, Avatar::Fox, now).unwrap();
        assert_eq!(avatars(&rooms, &ana)[..2], [None, Some(Avatar::Fox)]);
        let (host, replaced) = rooms.reconnect(&host_token, now).ok().unwrap();
        assert_eq!((lobby(&rooms, &ana).1, replaced), (0, None));

        // A new player takes the place of one who is away, but not with that player's token.
        rooms.disconnect(&host);
        join(&mut rooms, host.code(), "E", now).ok().unwrap();
        assert_eq!(
            error(rooms.reconnect(&host_token, now)),
            Some(SeatNotFound.into())
        );
        rooms.disconnect(&ana);
        let new_ana = join(&mut rooms, host.code(), "ana", now).ok().unwrap();
        assert_eq!(
            lobby(&rooms, &new_ana),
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
        let seat = rooms.seat(&host).unwrap();

        // The code and the name of a player who dropped out are not enough.
        rooms.disconnect(&host);
        assert_eq!(
            error(join(&mut rooms, host.code(), "Host", now)),
            Some(GameAlreadyStarted.into())
        );
        assert_eq!(
            error(rooms.reconnect(&random_token(), now)),
            Some(SeatNotFound.into())
        );

        let (first, replaced) = rooms.reconnect(&token, now).ok().unwrap();
        assert_eq!((rooms.seat(&first), replaced), (Ok(seat), None));
        let (second, replaced) = rooms.reconnect(&token, now).ok().unwrap();
        assert_eq!(
            (rooms.seat(&second), replaced),
            (Ok(seat), Some(first.id()))
        );

        // The old page has lost the seat, and closing it doesn't disconnect the new one.
        assert_eq!(
            error(rooms.game_to_move_in(&first, 1, now)),
            Some(OpenedElsewhere.into())
        );
        rooms.disconnect(&first);
        let connections: HashSet<_> = rooms.room(&second).unwrap().connections().collect();
        let ana_seat = rooms.seat(&ana).unwrap();
        assert_eq!(
            connections,
            [(second.id(), seat), (ana.id(), ana_seat)].into()
        );

        // The token is 32 bytes too, so it would fit where its hash should be.
        for player in &rooms.room(&second).unwrap().players {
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
    fn a_start_seats_the_connected_players_with_an_animal_each() {
        let mut host_seats = BTreeSet::new();
        for _ in 0..100 {
            let (mut rooms, now) = setup();
            let (host, _) = create(&mut rooms, now);
            let away = join(&mut rooms, host.code(), "Away", now).ok().unwrap();
            rooms.choose_avatar(&away, Avatar::Bear, now).unwrap();
            rooms.disconnect(&away);
            assert_eq!(
                error(rooms.start(&host, now, deal)),
                Some(NotEnoughPlayers.into())
            );
            let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
            // The first free one, if this weren't taken.
            rooms.choose_avatar(&ana, Avatar::Penguin, now).unwrap();
            assert_eq!(error(rooms.start(&ana, now, deal)), Some(HostOnly.into()));
            let failed = rooms.start(&host, now, |_| Err(ServerError));
            assert_eq!(error(failed), Some(ServerError.into()));
            assert_eq!(lobby(&rooms, &host).0, ["Host*", "Away", "Ana*"]);

            rooms.start(&host, now, deal).unwrap();
            let names = rooms.room(&host).unwrap().game().unwrap().1.clone();
            let seat = rooms.seat(&host).unwrap().index();
            assert_eq!((names.len(), names[seat].as_str()), (2, "Host"));
            let avatars = avatars(&rooms, &host);
            assert_eq!(avatars[1 - seat], Some(Avatar::Penguin));
            assert!(avatars[seat].is_some() && avatars[seat] != avatars[1 - seat]);
            assert_eq!(
                error(rooms.start(&host, now, deal)),
                Some(GameAlreadyStarted.into())
            );
            host_seats.insert(seat);
        }
        assert_eq!(host_seats, [0, 1].into());
    }

    #[test]
    fn restarts_are_spaced_out_and_old_game_numbers_are_ignored() {
        let (mut rooms, now) = setup();
        let (host, _) = create(&mut rooms, now);
        let ana = join(&mut rooms, host.code(), "Ana", now).ok().unwrap();
        assert_eq!(
            error(rooms.restart(&ana, 1, now, deal)),
            Some(GameNotStarted.into())
        );
        rooms.start(&host, now, deal).unwrap();
        let number = |rooms: &Test| rooms.room(&host).unwrap().game().unwrap().0;

        let second = Duration::from_secs(1);
        let early = rooms.restart(&ana, 1, now + RESTART_COOLDOWN - second, deal);
        assert_eq!(early, Err(Refused::For(second)));
        let now = now + RESTART_COOLDOWN;
        assert_eq!(
            rooms.restart(&ana, 1, now, |_| Err(ServerError)),
            Err(ServerError.into())
        );
        assert_eq!(number(&rooms), 1);
        assert_eq!(rooms.restart(&ana, 1, now, deal), Ok(true));
        // The host pressed Restart at the same moment.
        assert_eq!(rooms.restart(&host, 1, now, deal), Ok(false));
        assert_eq!(
            rooms.restart(&host, 1, now + RESTART_COOLDOWN, deal),
            Ok(false)
        );
        assert_eq!(number(&rooms), 2);

        assert_eq!(rooms.game_to_move_in(&ana, 1, now), Ok(None));
        let seat = rooms.seat(&ana).unwrap();
        let (moving, game) = rooms.game_to_move_in(&ana, 2, now).unwrap().unwrap();
        assert_eq!((moving, game[seat.index()].as_str()), (seat, "Ana"));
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
        assert!(rooms.room(&host).is_some());

        let expired = now + EXPIRY;
        let joined = join(&mut rooms, &code, "Ben", expired);
        assert_eq!(error(joined), Some(WrongCode.into()));
        let reconnected = rooms.reconnect(&token, expired);
        assert_eq!(error(reconnected), Some(SeatNotFound.into()));
        assert!(rooms.rooms.is_empty());
    }

    #[test]
    fn creating_rooms_is_limited() {
        let (mut rooms, now) = setup();
        let mut create = |n, now| rooms.create(name("A"), address(n), now, |_| false);
        for _ in 0..30 {
            create(0, now).ok().unwrap();
        }
        assert!(matches!(error(create(0, now)), Some(Refused::For(_))));
        let first = create(1, now + Duration::from_secs(1)).ok().unwrap().0;
        let second = create(2, now).ok().unwrap().0;
        for n in 32..MAX_ROOMS {
            create(n, now).ok().unwrap();
        }
        let later = now + Duration::from_secs(3600);
        assert_eq!(error(create(0, later)), Some(ServerFull.into()));

        // The lobby that has been empty and idle the longest makes way.
        rooms.disconnect(&first);
        rooms.disconnect(&second);
        rooms
            .create(name("A"), address(0), later, |_| false)
            .ok()
            .unwrap();
        assert_eq!(rooms.rooms.len(), MAX_ROOMS);
        assert!(rooms.room(&first).is_some() && rooms.room(&second).is_none());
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
