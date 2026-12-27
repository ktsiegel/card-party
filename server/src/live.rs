//! Everything that is live: the rooms, their saves, and a queue of messages to each browser. It
//! carries out what a browser asks for, and tells everyone that it concerns.
//!
//! All of it is behind one lock (`socket::Server`), and every message is put in its queue while the
//! lock is held. So each browser is told of changes in the order in which they happened.
//!
//! Only `deliver` puts messages for someone in a room in a queue, and it checks who may see each one.
//!
//! A queue ends its connection by having no sender left. A browser without a seat keeps its own
//! sender, in `Player`. With a seat, `Live` has it, so that it can end the connection.

use crate::game_session::GameSession;
use crate::limits::{Allowance, Limit};
use crate::messages::{
    Audience, ClientMessage, ErrorCode, Place, RoomCode, SeatToken, ServerMessage,
};
use crate::messages::{VERSION, read_client_message};
use crate::rooms::{Connection, ConnectionId, NewGame, Refused, Room, Rooms};
use crate::saved_games::{self, SavedGame, SavedGames, Status};
use axum::extract::ws::Utf8Bytes;
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::mpsc;

/// How many messages can wait for a slow browser. With more, its connection ends, and it gets the
/// whole game again when it reconnects.
const QUEUE: usize = 32;

/// Wrong codes from one connection. It is less than the limit for a home, `join_limiter::PER_ADDRESS`,
/// so that one player's mistakes don't lock out the others there.
const WRONG_CODES: Limit = Limit {
    burst: 10,
    refill: Duration::from_secs(60),
};

/// Avatar actions from one connection. The page sends at most one a second. Any others are dropped, so
/// that nobody can fill the queues of the rest of the room with them.
const ACTIONS: Limit = Limit {
    burst: 3,
    refill: Duration::from_secs(1),
};
/// How long a turn has to last before its player can be dinged. `ding.ts` waits as long.
const PATIENCE: Duration = Duration::from_secs(15);

/// A browser, with or without a seat.
pub struct Player {
    address: IpAddr,
    wrong_codes: Allowance,
    actions: Allowance,
    seat: Option<Connection>,
    /// `None` once it has a seat: then it is in `Live::queues`.
    queue: Option<mpsc::Sender<Utf8Bytes>>,
}

impl Player {
    /// Also returns the messages to send to the browser. When they end, close the connection.
    pub fn new(address: IpAddr, now: Instant) -> (Self, mpsc::Receiver<Utf8Bytes>) {
        let (sender, receiver) = mpsc::channel(QUEUE);
        let hello = ServerMessage::Hello { version: VERSION };
        let _ = sender.try_send(hello.to_json().into());
        let player = Self {
            address,
            wrong_codes: Allowance::new(now),
            actions: Allowance::new(now),
            seat: None,
            queue: Some(sender),
        };
        (player, receiver)
    }

    /// For when the connection has ended.
    pub fn take_seat(&mut self) -> Option<Connection> {
        self.seat.take()
    }
}

pub struct Live {
    rooms: Rooms<GameSession>,
    store: SavedGames,
    /// Of everyone with a seat, unless their connection is ending.
    queues: Queues,
}

impl Live {
    /// Brings back all saved rooms and games. Call `send_rooms` when `HOLD` has passed.
    pub fn restore(store: SavedGames, now: Instant) -> saved_games::Result<Self> {
        let mut rooms = Rooms::new(now, |game: &GameSession| game.status() == Status::Finished);
        for (code, error) in rooms.restore(now, &store, GameSession::rebuild)? {
            eprintln!("A save of room {code:?} is lost: {error}");
        }
        Ok(Self {
            rooms,
            store,
            queues: HashMap::new(),
        })
    }

    pub fn store(&self) -> &SavedGames {
        &self.store
    }

    /// Does what a message asks for, or answers why not.
    pub fn receive(&mut self, player: &mut Player, text: &str, now: Instant) {
        let message = read_client_message(text).map_err(Refused::from);
        if let Err(refused) = message.and_then(|message| self.handle(player, message, now)) {
            let answer = ServerMessage::from(refused);
            match (&player.seat, &player.queue) {
                (Some(seat), _) => {
                    deliver(&mut self.queues, seat.id(), Audience::Connection, &answer);
                }
                (None, Some(queue)) => {
                    if queue.try_send(answer.to_json().into()).is_err() {
                        player.queue = None;
                    }
                }
                (None, None) => {}
            }
        }
    }

    fn handle(
        &mut self,
        player: &mut Player,
        message: ClientMessage,
        now: Instant,
    ) -> Result<(), Refused> {
        // The host may have removed them. Their connection stays, so that they can join again.
        let gone = matches!(&player.seat, Some(seat) if self.rooms.room(seat).is_err());
        if gone
            && let Some(seat) = &player.seat
            && let Some(queue) = self.queues.remove(&seat.id())
        {
            player.queue = Some(queue);
            player.seat = None;
        }
        // The first three give a seat.
        let seat = player.seat.as_ref();
        let (connection, token) = match message {
            ClientMessage::CreateRoom { name } => {
                let rooms = &mut self.rooms;
                rooms
                    .create(name, player.address, now, &self.store)
                    .inspect_err(|refused| {
                        if *refused == Refused::Because(ErrorCode::ServerError) {
                            eprintln!("Couldn't create a room: the saves can't be read or changed");
                        }
                    })?
            }
            ClientMessage::JoinRoom { code, name } => {
                if let Some(wait) = player.wrong_codes.wait(WRONG_CODES, now) {
                    return Err(Refused::For(wait));
                }
                let store = &self.store;
                let room = code.clone();
                let change_token = |game: &mut GameSession, seat, token| {
                    game.change_token(seat, token, |saved| save(store, &room, saved))
                };
                let joined = self
                    .rooms
                    .join(code, name, player.address, now, change_token);
                if matches!(joined, Err(Refused::Because(ErrorCode::WrongCode))) {
                    player.wrong_codes.take(WRONG_CODES, now);
                }
                joined?
            }
            ClientMessage::Reconnect { token } if seat.is_none() => {
                let (connection, replaced) = self.rooms.reconnect(&token)?;
                if let Some(old) = replaced {
                    let answer = Refused::from(ErrorCode::OpenedElsewhere).into();
                    deliver(&mut self.queues, old, Audience::Connection, &answer);
                    self.queues.remove(&old);
                }
                (connection, token)
            }
            // Otherwise, someone who has left could keep sending the room to everyone in it.
            ClientMessage::LeaveRoom {} if gone => return Ok(()),
            message => {
                let seat = seat.ok_or(match gone {
                    true => ErrorCode::SeatNotFound,
                    false => ErrorCode::InvalidMessage,
                })?;
                return self.handle_seated(seat, &mut player.actions, message, now);
            }
        };
        self.sit(player, connection, token, now);
        Ok(())
    }

    /// What a browser can only do with a seat.
    fn handle_seated(
        &mut self,
        seat: &Connection,
        actions: &mut Allowance,
        message: ClientMessage,
        now: Instant,
    ) -> Result<(), Refused> {
        let code = seat.code();
        match message {
            ClientMessage::LeaveRoom {} => {
                self.rooms.leave(seat, now);
                self.send_room(code, now);
            }
            ClientMessage::ChooseAvatar { avatar } => {
                self.rooms.choose_avatar(seat, avatar, now)?;
                self.send_room(code, now);
            }
            ClientMessage::ChooseHat { hat } => {
                self.rooms.choose_hat(seat, hat)?;
                self.send_room(code, now);
            }
            ClientMessage::ChooseVariant { variant } => {
                self.rooms.choose_variant(seat, &variant, now)?;
                self.send_room(code, now);
            }
            ClientMessage::ChooseSetting { setting } => {
                self.rooms.choose_setting(seat, setting, now)?;
                self.send_room(code, now);
            }
            ClientMessage::StartGame {} => {
                self.rooms.start(seat, now, deal(&self.store, code))?;
                self.send_new_game(code, now);
            }
            ClientMessage::Move { game, action } => {
                let Some((index, game)) = self.rooms.game_to_move_in(seat, game)? else {
                    return Ok(()); // They hadn't seen the new game yet.
                };
                game.apply(index, action, now, |saved| save(&self.store, code, saved))?;
                self.broadcast(code, |room, place| room.game()?.1.last_move(place).ok());
                self.broadcast(code, |room, _| turn_times(room, now));
            }
            ClientMessage::Restart { game } => {
                // The restart changes the seats.
                let index = self.rooms.seat(seat)?;
                if self
                    .rooms
                    .restart(seat, game, now, deal(&self.store, code))?
                {
                    self.broadcast(code, |_, _| Some(ServerMessage::Restarted { seat: index }));
                    self.send_new_game(code, now);
                }
            }
            ClientMessage::ReturnToLobby { game } => {
                // This changes the seats, too.
                let index = self.rooms.seat(seat)?;
                let returned = self.rooms.return_to_lobby(seat, game, &self.store);
                if returned.inspect_err(|refused| {
                    if *refused == Refused::Because(ErrorCode::ServerError) {
                        eprintln!("Couldn't go back to the lobby: the save can't be deleted");
                    }
                })? {
                    self.broadcast(code, |_, _| {
                        Some(ServerMessage::ReturnedToLobby { seat: index })
                    });
                    self.send_room(code, now);
                }
            }
            ClientMessage::RemovePlayer { name } => {
                if let Some(removed) = self.rooms.remove_player(seat, &name, now)? {
                    let answer = Refused::from(ErrorCode::Removed).into();
                    deliver(&mut self.queues, removed, Audience::Connection, &answer);
                }
                self.send_room(code, now);
            }
            ClientMessage::AvatarAction { action } => {
                let (room, place) = self.rooms.room(seat)?;
                let message = match place {
                    Place::Seat(seat) => ServerMessage::AvatarAction { seat, action },
                    Place::Watching => {
                        let name = room.shown_watcher(seat).ok_or(ErrorCode::InvalidMessage)?;
                        let name = name.clone();
                        ServerMessage::WatcherAction { name, action }
                    }
                };
                // Dropped without an error, which other parts of the page could take for theirs.
                if actions.take(ACTIONS, now) {
                    self.broadcast(code, |_, _| Some(message.clone()));
                }
            }
            ClientMessage::Snowball { to } => {
                let index = self.rooms.seat(seat)?;
                let aimed = to != index && self.rooms.room(seat)?.0.has_snow_at(to);
                // Dropped without an error, and counted as an action.
                if aimed && actions.take(ACTIONS, now) {
                    self.broadcast(code, |_, _| {
                        Some(ServerMessage::Snowball { seat: index, to })
                    });
                }
            }
            ClientMessage::Duck {} => {
                let index = self.rooms.seat(seat)?;
                let snowy = self.rooms.room(seat)?.0.has_snow_at(index);
                // The same.
                if snowy && actions.take(ACTIONS, now) {
                    self.broadcast(code, |_, _| Some(ServerMessage::Duck { seat: index }));
                }
            }
            ClientMessage::Ding { to } => {
                let index = self.rooms.seat(seat)?;
                let game = self.rooms.room(seat)?.0.game();
                let late =
                    |game: &GameSession| game.current() == Some(to) && game.waited(now) >= PATIENCE;
                let waiting = to != index && game.is_some_and(|(_, game)| late(game));
                // Dropped without an error, like the actions. The player may just have made their move.
                if waiting && self.rooms.take_ding(seat, now)? {
                    self.broadcast(code, |_, _| Some(ServerMessage::Dinged { seat: index, to }));
                }
            }
            _ => return Err(ErrorCode::InvalidMessage.into()),
        }
        Ok(())
    }

    /// Gives a browser its new seat, instead of any that it had.
    fn sit(&mut self, player: &mut Player, connection: Connection, token: SeatToken, now: Instant) {
        let queue = match player.seat.take() {
            Some(old) => {
                self.rooms.leave(&old, now);
                let queue = self.queues.remove(&old.id());
                self.send_room(old.code(), now);
                queue
            }
            None => player.queue.take(),
        };
        let (code, id) = (connection.code().clone(), connection.id());
        self.queues.extend(queue.map(|queue| (id, queue)));
        let joined = ServerMessage::Joined {
            code: code.clone(),
            token,
        };
        deliver(&mut self.queues, id, Audience::Connection, &joined);
        // The game comes before the room, or the page would show the lobby for a moment.
        if let Ok((room, place)) = self.rooms.room(&connection)
            && room.game().is_some()
        {
            tell(&mut self.queues, id, place, view(room, place));
            tell(&mut self.queues, id, place, turn_times(room, now));
        }
        self.send_room(&code, now);
        player.seat = Some(connection);
    }

    /// Always call this when the connection of a browser with a seat has ended. If it returns true,
    /// call `send_room` when `HOLD` has passed. It returns false if another page has the seat.
    pub fn disconnect(&mut self, seat: &Connection, now: Instant) -> bool {
        self.queues.remove(&seat.id());
        let had_seat = self.rooms.room(seat).is_ok();
        if had_seat {
            self.rooms.disconnect(seat, now);
            self.send_room(seat.code(), now);
        }
        had_seat
    }

    /// Tells everyone in a room what it looks like now, if it still exists, and saves it. In a lobby, those
    /// who wait for a place first get any that is open. In a game, this also stops the clock if nobody is left, or
    /// starts it.
    pub fn send_room(&mut self, code: &RoomCode, now: Instant) {
        if let Some((game, connected)) = self.rooms.game_to_time(code) {
            game.keep_time(connected, now);
        }
        self.rooms.seat_watchers(code, now);
        // If this fails, the room goes on, and the next change tries again. Only a restart would lose it.
        if let Err(error) = self.rooms.save(code, &self.store) {
            eprintln!("Couldn't save a room: {error}");
        }
        let Some(room) = self.rooms.room_by_code(code) else {
            return;
        };
        for (id, place) in room.connections() {
            let message = room.message_to(id, place, now);
            tell(&mut self.queues, id, place, Some(message));
        }
    }

    /// `send_room` for every room.
    pub fn send_rooms(&mut self, now: Instant) {
        for code in self.rooms.codes() {
            self.send_room(&code, now);
        }
    }

    fn send_new_game(&mut self, code: &RoomCode, now: Instant) {
        self.send_room(code, now);
        self.broadcast(code, view);
        self.broadcast(code, |room, _| turn_times(room, now));
    }

    /// Sends everyone in a room their own message.
    fn broadcast(
        &mut self,
        code: &RoomCode,
        message: impl Fn(&Room<GameSession>, Place) -> Option<ServerMessage>,
    ) {
        let Some(room) = self.rooms.room_by_code(code) else {
            return;
        };
        for (id, place) in room.connections() {
            tell(&mut self.queues, id, place, message(room, place));
        }
    }

    /// Call this every minute.
    pub fn delete_expired(&mut self, now: Instant) {
        if let Err(error) = self.rooms.delete_expired(now, &self.store) {
            eprintln!("Couldn't delete an expired room: {error}");
        }
        let has_room = |code: &str| {
            let code = RoomCode::try_from(code.to_owned());
            code.is_ok_and(|code| self.rooms.room_by_code(&code).is_some())
        };
        if let Err(error) = self.store.delete_expired(SystemTime::now(), has_room) {
            eprintln!("Couldn't delete the expired saves: {error}");
        }
    }
}

type Queues = HashMap<ConnectionId, mpsc::Sender<Utf8Bytes>>;

/// Sends someone in a room a message. Without one, the server failed to make it, and they would miss
/// something. So their connection ends, and they get everything again when they reconnect.
fn tell(queues: &mut Queues, id: ConnectionId, place: Place, message: Option<ServerMessage>) {
    match message {
        Some(message) => deliver(queues, id, Audience::Place(place), &message),
        None => {
            // Without the engine's error, as it could name cards.
            eprintln!("Couldn't show someone their game");
            queues.remove(&id);
        }
    }
}

/// Puts a message in a browser's queue, but only if `to` may see it. `to` is a place for what the
/// whole room is told. The connection ends if the queue is full.
fn deliver(queues: &mut Queues, id: ConnectionId, to: Audience, message: &ServerMessage) {
    let allowed = match message.audience() {
        Audience::Room => matches!(to, Audience::Place(_)),
        audience => audience == to,
    };
    if !allowed {
        eprintln!("Held back a message that was for someone else");
    }
    let sent = |queue: &mpsc::Sender<_>| queue.try_send(message.to_json().into()).is_ok();
    if !allowed || !queues.get(&id).is_some_and(sent) {
        queues.remove(&id);
    }
}

/// `gameStarted`.
fn view(room: &Room<GameSession>, place: Place) -> Option<ServerMessage> {
    let (number, game) = room.game()?;
    game.view(place, number).ok()
}

/// `turnTimes`.
fn turn_times(room: &Room<GameSession>, now: Instant) -> Option<ServerMessage> {
    Some(room.game()?.1.turn_times(now))
}

/// Deals a new game, and saves it before anyone sees it.
fn deal(
    store: &SavedGames,
    code: &RoomCode,
) -> impl FnOnce(NewGame) -> Result<GameSession, ErrorCode> {
    move |new| {
        let game = GameSession::start(new)?;
        save(store, code, game.saved()).map_err(|_| ErrorCode::ServerError)?;
        Ok(game)
    }
}

/// Logs why it fails, as the players are only told that it did.
fn save(store: &SavedGames, code: &RoomCode, game: &SavedGame) -> saved_games::Result<()> {
    let saved = store.save(code.as_str(), game, SystemTime::now());
    saved.inspect_err(|error| eprintln!("Couldn't save a game: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::Setting;
    use hanabi_protocol::PlayerIndex;
    use std::path::Path;

    #[test]
    fn a_browser_that_reads_nothing_loses_its_connection_and_nobody_else_does() {
        let now = Instant::now();
        let store = SavedGames::open(Path::new(":memory:")).unwrap();
        let mut live = Live::restore(store, now).unwrap();
        let (mut ana, mut to_ana) = Player::new([192, 0, 2, 1].into(), now);
        let (mut ben, mut to_ben) = Player::new([192, 0, 2, 1].into(), now);
        live.receive(&mut ana, r#"{"type":"createRoom","name":"Ana"}"#, now);
        let code = ana.seat.as_ref().unwrap().code().as_str().to_owned();
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Ben"}}"#);
        live.receive(&mut ben, &join, now);

        for _ in 0..QUEUE {
            live.receive(
                &mut ana,
                r#"{"type":"chooseVariant","variant":"r-y-g-b-p"}"#,
                now,
            );
            while to_ana.try_recv().is_ok() {}
        }
        // Ben gets what was waiting, and then the end.
        let waiting = std::iter::from_fn(|| to_ben.blocking_recv()).count();
        assert_eq!(waiting, QUEUE);
        assert!(!to_ana.is_closed());
        assert_eq!(live.queues.len(), 1);

        // The same without a seat.
        let (mut eve, mut to_eve) = Player::new([192, 0, 2, 1].into(), now);
        for _ in 0..QUEUE {
            live.receive(&mut eve, "", now);
        }
        assert_eq!(std::iter::from_fn(|| to_eve.blocking_recv()).count(), QUEUE);
    }

    #[test]
    fn avatar_actions_reach_the_whole_room_but_not_too_many() {
        let now = Instant::now();
        let store = SavedGames::open(Path::new(":memory:")).unwrap();
        let mut live = Live::restore(store, now).unwrap();
        let (mut ana, mut to_ana) = Player::new([192, 0, 2, 1].into(), now);
        let (mut ben, mut to_ben) = Player::new([192, 0, 2, 1].into(), now);
        let golf = r#"{"type":"avatarAction","action":"golf"}"#;
        live.receive(&mut ben, golf, now);
        live.receive(&mut ana, r#"{"type":"createRoom","name":"Ana"}"#, now);
        let code = ana.seat.as_ref().unwrap().code().as_str().to_owned();
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Ben"}}"#);
        live.receive(&mut ben, &join, now);
        let mut waiting = || {
            [&mut to_ana, &mut to_ben]
                .map(|queue| -> Vec<_> { std::iter::from_fn(|| queue.try_recv().ok()).collect() })
        };
        let [_, before] = waiting();
        assert!(before[1].contains("invalidMessage"), "without a seat");

        let seen = r#"{"type":"avatarAction","seat":1,"action":"golf"}"#;
        for (seconds, passed) in [(0, 3), (1, 1), (60, 3)] {
            for _ in 0..10 {
                live.receive(&mut ben, golf, now + Duration::from_secs(seconds));
            }
            for messages in waiting() {
                assert_eq!(messages, vec![seen; passed]);
            }
        }
    }

    #[test]
    fn a_snowball_reaches_the_whole_room_only_in_a_game_in_the_snow() {
        let now = Instant::now();
        let store = SavedGames::open(Path::new(":memory:")).unwrap();
        let mut live = Live::restore(store, now).unwrap();
        let (mut ana, mut to_ana) = Player::new([192, 0, 2, 1].into(), now);
        let (mut ben, mut to_ben) = Player::new([192, 0, 2, 1].into(), now);
        live.receive(&mut ana, r#"{"type":"createRoom","name":"Ana"}"#, now);
        let code = ana.seat.as_ref().unwrap().code().as_str().to_owned();
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Ben"}}"#);
        live.receive(&mut ben, &join, now);

        let mut thrown = |live: &mut Live, ana: &mut Player, to: usize, seconds: u64| {
            let later = now + Duration::from_secs(seconds);
            for queue in [&mut to_ana, &mut to_ben] {
                while queue.try_recv().is_ok() {}
            }
            live.receive(ana, &format!(r#"{{"type":"snowball","to":{to}}}"#), later);
            [&mut to_ana, &mut to_ben].map(|queue| {
                let messages = std::iter::from_fn(|| queue.try_recv().ok());
                messages.map(|text| text.to_string()).collect::<Vec<_>>()
            })
        };
        let nothing: [Vec<String>; 2] = Default::default();
        let snow = r#"{"type":"chooseSetting","setting":"snow"}"#;
        let start = r#"{"type":"startGame"}"#;
        live.receive(&mut ana, snow, now);
        assert_eq!(thrown(&mut live, &mut ana, 1, 0), nothing, "in the lobby");
        live.receive(&mut ana, start, now);
        let seat = live.rooms.seat(ana.seat.as_ref().unwrap());
        let seat = seat.ok().unwrap().index();
        assert_eq!(
            thrown(&mut live, &mut ana, seat, 0),
            nothing,
            "at themselves"
        );
        assert_eq!(thrown(&mut live, &mut ana, 2, 0), nothing, "at nobody");
        let to = 1 - seat;
        let seen = format!(r#"{{"type":"snowball","seat":{seat},"to":{to}}}"#);
        let seen: [Vec<String>; 2] = std::array::from_fn(|_| vec![seen.clone()]);
        for _ in 0..3 {
            assert_eq!(thrown(&mut live, &mut ana, to, 0), seen);
        }
        assert_eq!(thrown(&mut live, &mut ana, to, 0), nothing, "too many");
        assert_eq!(thrown(&mut live, &mut ana, to, 1), seen);

        // The same at the lake, where there is no snow.
        live.receive(&mut ana, r#"{"type":"returnToLobby","game":1}"#, now);
        let lake = r#"{"type":"chooseSetting","setting":"nightLake"}"#;
        live.receive(&mut ana, lake, now);
        live.receive(&mut ana, start, now + Duration::from_secs(60));
        assert!(
            live.rooms
                .room(ana.seat.as_ref().unwrap())
                .ok()
                .unwrap()
                .0
                .game()
                .is_some()
        );
        for to in 0..2 {
            assert_eq!(thrown(&mut live, &mut ana, to, 60), nothing);
        }
    }

    #[test]
    fn a_duck_reaches_the_whole_room_only_in_a_game_in_the_snow() {
        let now = Instant::now();
        let store = SavedGames::open(Path::new(":memory:")).unwrap();
        let mut live = Live::restore(store, now).unwrap();
        let (mut ana, mut to_ana) = Player::new([192, 0, 2, 1].into(), now);
        let (mut ben, mut to_ben) = Player::new([192, 0, 2, 1].into(), now);
        live.receive(&mut ana, r#"{"type":"createRoom","name":"Ana"}"#, now);
        let code = ana.seat.as_ref().unwrap().code().as_str().to_owned();
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Ben"}}"#);
        live.receive(&mut ben, &join, now);

        let mut ducked = |live: &mut Live, ben: &mut Player| {
            for queue in [&mut to_ana, &mut to_ben] {
                while queue.try_recv().is_ok() {}
            }
            live.receive(ben, r#"{"type":"duck"}"#, now);
            [&mut to_ana, &mut to_ben].map(|queue| {
                let messages = std::iter::from_fn(|| queue.try_recv().ok());
                messages.map(|text| text.to_string()).collect::<Vec<_>>()
            })
        };
        let nothing: [Vec<String>; 2] = Default::default();
        let start = r#"{"type":"startGame"}"#;
        for (setting, snowy) in [("nightLake", false), ("snow", true)] {
            let choose = format!(r#"{{"type":"chooseSetting","setting":"{setting}"}}"#);
            live.receive(&mut ana, &choose, now);
            assert_eq!(ducked(&mut live, &mut ben), nothing, "in the lobby");
            live.receive(&mut ana, start, now);
            let seat = live.rooms.seat(ben.seat.as_ref().unwrap());
            let seat = seat.ok().unwrap().index();
            let seen = format!(r#"{{"type":"duck","seat":{seat}}}"#);
            let seen: [Vec<String>; 2] = std::array::from_fn(|_| vec![seen.clone()]);
            for _ in 0..3 {
                let expected = if snowy { &seen } else { &nothing };
                assert_eq!(&ducked(&mut live, &mut ben), expected);
            }
            live.receive(&mut ana, r#"{"type":"returnToLobby","game":1}"#, now);
        }
        assert_eq!(ducked(&mut live, &mut ben), nothing, "too many");
    }

    #[test]
    fn a_ding_reaches_the_whole_room_if_its_their_turn_but_not_too_often() {
        let now = Instant::now();
        let store = SavedGames::open(Path::new(":memory:")).unwrap();
        let mut live = Live::restore(store, now).unwrap();
        let mut people = ["Ana", "Ben", "Cleo", "Eve"]
            .map(|name| (name, Player::new([192, 0, 2, 1].into(), now)));
        let mut code = String::new();
        for (name, (player, _)) in &mut people {
            let enter = match *name {
                "Ana" => r#"{"type":"createRoom","name":"Ana"}"#.to_owned(),
                _ => format!(r#"{{"type":"joinRoom","code":"{code}","name":"{name}"}}"#),
            };
            if *name == "Eve" {
                continue; // She comes late, and watches.
            }
            live.receive(player, &enter, now);
            code = player.seat.as_ref().unwrap().code().as_str().to_owned();
        }
        let ding = |to: usize| format!(r#"{{"type":"ding","to":{to}}}"#);
        live.receive(&mut people[1].1.0, &ding(0), now); // In the lobby.
        live.receive(&mut people[0].1.0, r#"{"type":"startGame"}"#, now);
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Eve"}}"#);
        live.receive(&mut people[3].1.0, &join, now);

        // By seat, with Eve last.
        let mut people = people.map(|(_, person)| person);
        people[..3].sort_by_key(|(player, _)| {
            let seat = live.rooms.seat(player.seat.as_ref().unwrap());
            seat.ok().unwrap().index()
        });
        let mut heard = |live: &mut Live, from: usize, to: usize, seconds: u64| {
            for (_, queue) in &mut people {
                while queue.try_recv().is_ok() {}
            }
            let later = now + Duration::from_secs(seconds);
            live.receive(&mut people[from].0, &ding(to), later);
            people.each_mut().map(|(_, queue)| {
                let messages = std::iter::from_fn(|| queue.try_recv().ok());
                messages.map(|text| text.to_string()).collect::<Vec<_>>()
            })
        };
        let nothing: [Vec<String>; 4] = Default::default();
        let seen = |from| {
            let message = format!(r#"{{"type":"dinged","seat":{from},"to":0}}"#);
            std::array::from_fn::<_, 4, _>(|_| vec![message.clone()])
        };
        assert_eq!(heard(&mut live, 1, 0, 14), nothing, "too soon");
        assert_eq!(heard(&mut live, 1, 2, 15), nothing, "not their turn");
        assert_eq!(heard(&mut live, 0, 0, 15), nothing, "themselves");
        assert!(heard(&mut live, 3, 0, 15)[..3].iter().all(Vec::is_empty));
        assert_eq!(heard(&mut live, 1, 0, 15), seen(1));
        // Nor can another player at once.
        assert_eq!(heard(&mut live, 1, 0, 44), nothing);
        assert_eq!(heard(&mut live, 2, 0, 44), nothing);
        assert_eq!(heard(&mut live, 2, 0, 45), seen(2));
    }

    #[test]
    fn a_message_for_another_seat_is_held_back() {
        let seat = |n| Audience::Place(PlayerIndex::new(n).unwrap().into());
        let watching = Audience::Place(Place::Watching);
        let error = || Refused::from(ErrorCode::WrongCode).into();
        let restarted = || ServerMessage::Restarted {
            seat: PlayerIndex::new(0).unwrap(),
        };
        let room_of = |seat| ServerMessage::Room {
            seat,
            players: vec![],
            watchers: vec![],
            watcher: None,
            host: PlayerIndex::new(0).unwrap(),
            variant: "r".to_owned().try_into().ok().unwrap(),
            setting: Setting::River,
        };
        let room = || room_of(PlayerIndex::new(1));
        for (to, message, allowed) in [
            (seat(1), room(), true),
            (seat(0), room(), false),
            (Audience::Connection, room(), false),
            (Audience::Connection, error(), true),
            (seat(0), error(), false),
            (seat(1), restarted(), true),
            (watching, room(), false),
            (watching, room_of(None), true),
            (seat(1), room_of(None), false),
            (watching, restarted(), true),
        ] {
            let (sender, mut receiver) = mpsc::channel(1);
            let mut queues = Queues::from([(1, sender)]);
            deliver(&mut queues, 1, to, &message);
            assert_eq!(receiver.try_recv().is_ok(), allowed);
            assert_eq!(queues.is_empty(), !allowed);
        }
    }
}
