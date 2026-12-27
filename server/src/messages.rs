//! Every message between the browser and the server, as JSON objects with a `type`.
//!
//! `client/src/messages.ts` has the same types. The examples in `messages/examples.json` keep the
//! two the same: the tests on both sides must read and write each one, and refuse the bad ones.
//!
//! The order of messages:
//! - The server first sends `hello`. A browser that can't read it, or any later message, is an old
//!   page and asks the player to reload.
//! - The browser sends `createRoom`, `joinRoom` or `reconnect`. The answer is `joined`, then
//!   `gameStarted` if there is a game, then `room`.
//! - Someone who joins a room with a game watches it, until the next start. They get the same messages, but
//!   without a `seat`. Once they have chosen an animal with `chooseAvatar`, it shows to everyone and can act.
//! - After that, `room` follows every change to the room, also during a game, `gameEvents` every
//!   move, and `gameStarted` every start. A start changes the seats, so `room` comes just before
//!   `gameStarted`. A restart sends `restarted` before both.
//! - `turnTimes` follows every `gameStarted` and every `gameEvents`.
//! - Going back to the lobby sends `returnedToLobby` and then `room`. A browser that was away then learns it
//!   from its `joined`, as `room` follows without a `gameStarted`.
//!
//! The types have no `Debug`, so that a token can't be logged by mistake.
//!
//! `socket` also gives `MAX_CLIENT_BYTES` to the WebSocket library, so that it never holds more. `live`
//! refuses to send a message to anyone but its `audience()`.

use hanabi_engine::{
    EngineEvent, EngineState, Recipient, events_for_recipient, variant_rules, wire_event,
};
use hanabi_protocol::{
    GameEvent, MAX_PLAYERS, MIN_PLAYERS, PlayerAction, PlayerIndex, VariantRules,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

/// Increase this when an old page would misunderstand a new message, or the reverse.
pub const VERSION: u32 = 1;
/// The longest message from a browser. The longest valid one has about 250 bytes.
pub const MAX_CLIENT_BYTES: usize = 1024;
/// How many can watch a game.
pub const MAX_WATCHERS: usize = 5;
/// 6 of these make a room code. They leave out the lookalikes 0, O, 1, I and L.
pub const CODE_ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// 1 to 12 characters (Unicode code points), with no space at either end. It refuses control and
/// invisible characters, and all spaces but the plain one. U+2800 is a blank Braille pattern. Accents
/// and other marks can't come first or be stacked more than 2 high, as they would cover other text.
const NAME: &str = concat!(
    r"^(?![ \p{M}])(?!.* $)(?!.*\p{M}{3})(?: |[^\p{Cc}\p{Cf}\p{Co}\p{Z}",
    r"\p{Default_Ignorable_Code_Point}\u2800]){1,12}$"
);

/// A text that doesn't match its pattern. It doesn't quote the text.
#[derive(Debug)]
pub struct InvalidText;

impl std::fmt::Display for InvalidText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("invalid text")
    }
}

impl std::error::Error for InvalidText {}

/// Defines a string that always matches a pattern. `try_from` is the only way to make one.
macro_rules! checked_text {
    ($(#[$doc:meta])+ $name:ident, $pattern:expr) => {
        $(#[$doc])+
        #[derive(Clone, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
        #[serde(try_from = "String")]
        #[schemars(extend("pattern" = $pattern))]
        pub struct $name(String);

        impl $name {
            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl TryFrom<String> for $name {
            type Error = InvalidText;

            fn try_from(text: String) -> Result<Self, Self::Error> {
                let valid = hanabi_protocol::validate::<Self>(&text.as_str().into());
                valid.map(|()| Self(text)).map_err(|_| InvalidText)
            }
        }
    };
}

checked_text!(
    /// A player's name. Always show it as plain text, never as HTML.
    Name,
    NAME
);
checked_text!(
    /// A room code. Browsers must send it in capitals.
    RoomCode,
    "^[2-9A-HJKMNP-Z]{6}$"
);
checked_text!(
    /// The secret that lets a browser reconnect to its seat: 128 random bits.
    SeatToken,
    "^[0-9a-f]{32}$"
);
checked_text!(
    /// A variant's recipe, such as "r-y-g-b-p". The server must check that it is a curated one.
    Recipe,
    "^[a-z0-9._-]{1,100}$"
);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Avatar {
    Penguin,
    Bear,
    Bunny,
    Dog,
    Reindeer,
    TRex,
    Hippo,
    Sheep,
    Fox,
    Cow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Hat {
    Party,
    Earmuffs,
    Crown,
    Cowboy,
    Cap,
    Beanie,
    Wizard,
    Flowers,
    NewYear,
    Bow,
    Tiara,
    Fireworks,
    SkiGoggles,
    Sunglasses,
    HeartGlasses,
    Visor,
    Propeller,
    Snowman,
    Duck,
}

/// Where the game takes place. It changes only what everyone sees around the table.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Setting {
    #[default]
    NightLake,
    River,
    Rave,
    Snow,
    Gym,
}

/// Something that an avatar acts out for everyone. It never changes the game and is never saved.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum AvatarAction {
    Nope,
    Yay,
    Golf,
    Sob,
    Wave,
    Hmm,
    Floss,
    Angry,
    Sweat,
    Facepalm,
    Gangnam,
    Spin,
    Macarena,
    Twerk,
    Curls,
    Lunge,
    Press,
    Deadlift,
    Squat,
    Flex,
}

/// A message from a browser. The variants without fields have braces because serde would otherwise
/// allow unknown fields in them.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ClientMessage {
    CreateRoom {
        name: Name,
    },
    JoinRoom {
        code: RoomCode,
        name: Name,
    },
    /// The token alone finds the seat, so that this can't be used to guess room codes.
    Reconnect {
        token: SeatToken,
    },
    /// Gives up the seat, also for its token. In a game, the player is only disconnected.
    LeaveRoom {},
    /// In the lobby, or for someone who watches a game.
    ChooseAvatar {
        avatar: Avatar,
    },
    /// In the lobby, or for someone who watches a game and has an animal. Without a hat, it takes its own off.
    ChooseHat {
        #[serde(skip_serializing_if = "Option::is_none")]
        hat: Option<Hat>,
    },
    /// Host only.
    ChooseVariant {
        variant: Recipe,
    },
    /// Host only.
    ChooseSetting {
        setting: Setting,
    },
    /// Host only.
    StartGame {},
    /// The sender's move, on their turn.
    Move {
        /// The number in `gameStarted`.
        game: u32,
        action: PlayerAction,
    },
    AvatarAction {
        action: AvatarAction,
    },
    /// Throws a snowball at another player. Ignored unless there is a game in the snow.
    Snowball {
        to: PlayerIndex,
    },
    /// Ducks, so that a snowball may go over. Ignored unless there is a game in the snow.
    Duck {},
    /// Reminds this player that it is their turn. Ignored if it isn't, if it has only just begun, or if
    /// someone has just done this.
    Ding {
        to: PlayerIndex,
    },
    /// Replaces this game with a new one for everyone in the room. Any player may send it.
    Restart {
        /// The number in `gameStarted`.
        game: u32,
    },
    /// Ends this game, and takes everyone back to the lobby. Any player may send it.
    ReturnToLobby {
        /// The number in `gameStarted`.
        game: u32,
    },
    /// Host only, and only in the lobby. The player loses their seat, but can join again.
    RemovePlayer {
        /// As in `room`.
        name: Name,
    },
}

/// Whether someone in a room plays or watches.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Place {
    /// Their place in `Room::players`.
    Seat(PlayerIndex),
    /// They came during a game, or there was no seat for them in the last one.
    Watching,
}

impl Place {
    /// As it is in messages.
    fn seat(self) -> Option<PlayerIndex> {
        match self {
            Self::Seat(seat) => Some(seat),
            Self::Watching => None,
        }
    }
}

impl From<PlayerIndex> for Place {
    fn from(seat: PlayerIndex) -> Self {
        Self::Seat(seat)
    }
}

/// A message from the server. A seat is a player's place in `Room::players`.
/// Only tests can read one, because reading could make events that didn't come from `for_place`.
#[derive(Clone, Serialize, JsonSchema)]
#[cfg_attr(test, derive(Deserialize))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ServerMessage {
    /// Always `VERSION`.
    Hello {
        #[schemars(extend("const" = VERSION))]
        version: u32,
    },
    /// Sent every 10 seconds, as a page can't see WebSocket pings. A browser that gets no messages for
    /// 25 seconds has lost its connection, and should reconnect.
    Alive {},
    /// The recipient has a seat. Only they may ever be sent its token.
    Joined {
        code: RoomCode,
        token: SeatToken,
    },
    /// The whole room, whenever anything in it changes.
    Room {
        /// The recipient's. It can change in the lobby, and whenever a game starts or restarts. Someone who
        /// watches has none.
        #[serde(skip_serializing_if = "Option::is_none")]
        seat: Option<PlayerIndex>,
        #[schemars(length(min = 1, max = MAX_PLAYERS))]
        players: Vec<RoomPlayer>,
        /// Those who watch, in the order in which they get a seat.
        #[schemars(length(max = MAX_WATCHERS))]
        watchers: Vec<Watcher>,
        /// Which of the watchers the recipient is, for someone who watches.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[schemars(range(max = MAX_WATCHERS - 1))]
        watcher: Option<usize>,
        host: PlayerIndex,
        variant: Recipe,
        /// It stays the same once a game has started.
        setting: Setting,
    },
    GameStarted(Box<GameStart>),
    /// The events of one move, as the recipient sees them. Seat 0 starts, and then `turn` events say
    /// whose turn it is.
    GameEvents {
        events: PlayerEvents,
    },
    /// How long it has been each player's turn so far, by seat, in milliseconds. The current turn counts
    /// too, and goes on from there.
    TurnTimes {
        #[schemars(length(min = MIN_PLAYERS, max = MAX_PLAYERS))]
        times: Vec<u32>,
    },
    AvatarAction {
        seat: PlayerIndex,
        action: AvatarAction,
    },
    /// The same for someone who watches. By name, as they have no seat.
    WatcherAction {
        name: Name,
        action: AvatarAction,
    },
    /// The player in `seat` throws a snowball at the one in `to`. It never changes the game.
    Snowball {
        seat: PlayerIndex,
        to: PlayerIndex,
    },
    /// The player in `seat` ducks. Everyone's own page finds out whether that was in time. It never changes the game.
    Duck {
        seat: PlayerIndex,
    },
    /// The player in `seat` reminded the one in `to` that it is their turn.
    Dinged {
        seat: PlayerIndex,
        to: PlayerIndex,
    },
    /// This player, by their seat before the restart, restarted the game. `room` and `gameStarted`
    /// follow, with the new seats.
    Restarted {
        seat: PlayerIndex,
    },
    /// This player, by their seat in the game, ended it. `room` follows, with the seats of the lobby.
    ReturnedToLobby {
        seat: PlayerIndex,
    },
    Error {
        code: ErrorCode,
        /// Only with `tooManyAttempts`, which always has it.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[schemars(range(min = 1, max = 3600))]
        retry_after_seconds: Option<u32>,
    },
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomPlayer {
    pub name: Name,
    pub avatar: Avatar,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hat: Option<Hat>,
    pub connected: bool,
    /// False in the lobby for someone who has been away for a minute. Their place is open, but they
    /// get it back if they return before someone else takes it, or the game starts.
    pub holds_seat: bool,
}

/// Someone who watches.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Watcher {
    pub name: Name,
    /// Left out until they have chosen one. Nobody else in the room has the same.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<Avatar>,
    /// From an earlier lobby.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hat: Option<Hat>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    /// Too long, not in this format, or not allowed at this point.
    InvalidMessage,
    InvalidName,
    NameTaken,
    WrongCode,
    RoomFull,
    /// There are too many rooms to create another.
    ServerFull,
    /// The lobby is over, so this can't be done any more.
    GameAlreadyStarted,
    TooManyAttempts,
    /// No seat has this token, for example because the room expired.
    SeatNotFound,
    /// This seat reconnected from another page. The old page must not reconnect by itself.
    OpenedElsewhere,
    /// The host removed them from the lobby. Their token no longer works, but they can join again.
    Removed,
    AvatarTaken,
    HostOnly,
    UnknownVariant,
    NotEnoughPlayers,
    GameNotStarted,
    NotYourTurn,
    IllegalMove,
    /// The server failed, for example to save a move.
    ServerError,
}

/// A game as one player, or someone who watches, sees it. `for_place` is the only way to make one, so that the seat and the
/// events can't be of different players.
#[derive(Clone, Serialize, JsonSchema)]
#[cfg_attr(test, derive(Deserialize))]
#[serde(deny_unknown_fields)]
pub struct GameStart {
    /// Tells this game from the room's other ones.
    game: u32,
    variant: VariantRules,
    /// By seat.
    #[schemars(length(min = MIN_PLAYERS, max = MAX_PLAYERS))]
    players: Vec<Name>,
    /// The recipient's. Someone who watches has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    seat: Option<PlayerIndex>,
    /// All events so far: the deal if the game is new, and the full history after a reconnect.
    events: PlayerEvents,
}

impl GameStart {
    /// Fails if the game has no such seat, or a player whose name isn't a valid `Name`.
    pub fn for_place(
        state: &EngineState,
        place: Place,
        game: u32,
    ) -> hanabi_engine::Result<Box<Self>> {
        let names = state.players.iter().map(|player| player.name.clone());
        Ok(Box::new(Self {
            game,
            variant: variant_rules(state.options.variant()?)?,
            players: names.map(Name::try_from).collect::<Result<_, _>>()?,
            seat: place.seat(),
            events: PlayerEvents::for_place(state, place, 0)?,
        }))
    }
}

/// Game events that one player, or someone who watches, may see. `for_place` is the only way to make them, so that no
/// message can carry unfiltered events, which name every card.
#[derive(Clone, Serialize, JsonSchema)]
#[cfg_attr(test, derive(Deserialize))]
#[serde(transparent)]
pub struct PlayerEvents {
    events: Vec<GameEvent>,
    /// Who may see them. It isn't sent.
    #[serde(skip, default = "tests::any_place")]
    place: Place,
}

impl PlayerEvents {
    /// What someone in this place may see of the game's events, without the first `skip`. Fails if the
    /// game has no such seat.
    ///
    /// Someone who watches sees every hand, but nothing else that is hidden from the players, such as
    /// the clues in "Duck". The engine's own `Recipient::Spectator` would see that too. So they get
    /// what seat 0 sees, and that player's cards.
    pub fn for_place(
        state: &EngineState,
        place: Place,
        skip: usize,
    ) -> hanabi_engine::Result<Self> {
        let recipient = Recipient::Player {
            player_index: place.seat().map_or(0, PlayerIndex::index),
        };
        // Not `None` if `skip` is too large, as that would mean every event.
        let new = state.events.get(skip..).unwrap_or_default();
        let mut events = events_for_recipient(state, recipient, Some(new))?;
        if place == Place::Watching {
            // There is one event for each.
            for (event, original) in events.iter_mut().zip(new) {
                if let EngineEvent::Draw { .. } = original {
                    *event = original.clone();
                }
            }
        }
        let events = events.iter().map(wire_event).collect();
        Ok(Self { events, place })
    }
}

/// Reads a message from a browser. The error is what to answer, and never quotes the message.
pub fn read_client_message(text: &str) -> Result<ClientMessage, ErrorCode> {
    if text.len() > MAX_CLIENT_BYTES {
        return Err(ErrorCode::InvalidMessage);
    }
    let message: Value = serde_json::from_str(text).map_err(|_| ErrorCode::InvalidMessage)?;
    // Unlike serde alone, `decode` also checks the numbers' ranges and refuses nulls.
    hanabi_protocol::decode(&message).map_err(|_| match message.get("name") {
        Some(name) if hanabi_protocol::validate::<Name>(name).is_err() => ErrorCode::InvalidName,
        _ => ErrorCode::InvalidMessage,
    })
}

/// Who may be sent a message.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Audience {
    /// Only the player in this seat, or only those who watch.
    Place(Place),
    /// Only the connection that it answers or is about.
    Connection,
    /// Everyone in the room.
    Room,
}

impl ServerMessage {
    /// `tooManyAttempts`, with the wait rounded up to whole seconds.
    pub fn too_many_attempts(wait: Duration) -> Self {
        let seconds = wait.as_secs_f64().ceil().clamp(1.0, 3600.0);
        Self::Error {
            code: ErrorCode::TooManyAttempts,
            retry_after_seconds: Some(seconds as u32),
        }
    }

    pub fn audience(&self) -> Audience {
        // Every message is listed, so that a new one can't be left public by mistake.
        match self {
            Self::Room { seat, .. } => Audience::Place(seat.map_or(Place::Watching, Place::Seat)),
            Self::GameStarted(start) => Audience::Place(start.events.place),
            Self::GameEvents { events } => Audience::Place(events.place),
            Self::Hello { .. } | Self::Alive {} | Self::Joined { .. } | Self::Error { .. } => {
                Audience::Connection
            }
            Self::TurnTimes { .. }
            | Self::AvatarAction { .. }
            | Self::WatcherAction { .. }
            | Self::Snowball { .. }
            | Self::Duck { .. }
            | Self::Dinged { .. }
            | Self::Restarted { .. }
            | Self::ReturnedToLobby { .. } => Audience::Room,
        }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("a message is always valid JSON")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hanabi_engine::{GameSetup, Interpretation, Options, apply_action, create_game};
    use serde::de::DeserializeOwned;
    use serde_json::{from_value, json};
    use std::collections::BTreeSet;

    /// The place of `PlayerEvents` that a test reads.
    pub(super) fn any_place() -> Place {
        Place::Watching
    }

    fn examples(list: &str) -> Vec<Value> {
        let json = include_str!("../../messages/examples.json");
        let mut examples: Value = serde_json::from_str(json).unwrap();
        from_value(examples[list].take()).unwrap()
    }

    fn assert_round_trip<T: JsonSchema + DeserializeOwned + Serialize + 'static>(message: &Value) {
        let read = hanabi_protocol::decode::<T>(message).unwrap_or_else(|_| panic!("{message}"));
        assert_eq!(serde_json::to_value(read).unwrap(), *message);
    }

    /// The names that a type's schema lists in `const` and `enum`, except in the types it uses.
    fn names<T: JsonSchema>() -> BTreeSet<String> {
        fn collect(value: &Value, names: &mut BTreeSet<String>) {
            for (key, value) in value.as_object().into_iter().flatten() {
                match (key.as_str(), value) {
                    ("$defs", _) => {}
                    ("const", Value::String(name)) => drop(names.insert(name.clone())),
                    ("enum", _) => names.extend(from_value::<Vec<String>>(value.clone()).unwrap()),
                    (_, Value::Array(items)) => items.iter().for_each(|item| collect(item, names)),
                    _ => collect(value, names),
                }
            }
        }
        let mut names = BTreeSet::new();
        collect(schemars::schema_for!(T).as_value(), &mut names);
        names
    }

    /// Each message type's fields, as "type.field".
    fn fields<T: JsonSchema>() -> BTreeSet<String> {
        let schema = schemars::schema_for!(T).to_value();
        let mut fields = BTreeSet::new();
        for message in schema["oneOf"].as_array().unwrap() {
            let name = message["properties"]["type"]["const"].as_str().unwrap();
            // The type of a message that is a struct, such as `GameStart`.
            let path = message["$ref"].as_str().map(|path| &path[1..]);
            let inner = path.and_then(|path| schema.pointer(path));
            for schema in [Some(message), inner].into_iter().flatten() {
                let properties = schema["properties"].as_object().unwrap();
                fields.extend(properties.keys().map(|field| format!("{name}.{field}")));
            }
        }
        fields
    }

    fn used_fields(messages: &[Value]) -> BTreeSet<String> {
        let fields = |message: &Value| -> Vec<String> {
            let name = message["type"].as_str().unwrap();
            let keys = message.as_object().unwrap().keys();
            keys.map(|field| format!("{name}.{field}")).collect()
        };
        messages.iter().flat_map(fields).collect()
    }

    #[test]
    fn every_example_reads_and_writes_back() {
        let (client, server) = (examples("client"), examples("server"));
        for message in &client {
            assert_round_trip::<ClientMessage>(message);
            assert!(read_client_message(&message.to_string()).is_ok());
        }
        server.iter().for_each(assert_round_trip::<ServerMessage>);

        // Nothing is without an example.
        assert_eq!(used_fields(&client), fields::<ClientMessage>());
        assert_eq!(used_fields(&server), fields::<ServerMessage>());
        let rooms = server.iter().filter(|message| message["type"] == "room");
        let players = rooms.flat_map(|room| room["players"].as_array().unwrap());
        let used_keys: BTreeSet<_> = players
            .flat_map(|p| p.as_object().unwrap().keys())
            .collect();
        let player = schemars::schema_for!(RoomPlayer).to_value();
        assert_eq!(
            used_keys,
            player["properties"].as_object().unwrap().keys().collect()
        );
        let used = |messages: &[Value], field: &str| -> BTreeSet<String> {
            let values = messages
                .iter()
                .filter_map(|message| message[field].as_str());
            values.map(str::to_owned).collect()
        };
        assert_eq!(used(&client, "avatar"), names::<Avatar>());
        assert_eq!(used(&client, "hat"), names::<Hat>());
        assert_eq!(used(&client, "setting"), names::<Setting>());
        assert_eq!(used(&client, "action"), names::<AvatarAction>());
        let errors: Vec<_> = server
            .into_iter()
            .filter(|m| m["type"] == "error")
            .collect();
        assert_eq!(used(&errors, "code"), names::<ErrorCode>());
    }

    #[test]
    fn bad_messages_are_refused() {
        for message in examples("badClient") {
            let error = read_client_message(&message.to_string()).err();
            assert_eq!(error, Some(ErrorCode::InvalidMessage), "{message}");
        }
        for name in examples("badNames") {
            let message = json!({ "type": "createRoom", "name": name }).to_string();
            let error = read_client_message(&message).err();
            assert_eq!(error, Some(ErrorCode::InvalidName), "{message}");
        }
        for message in examples("badServer") {
            let read = hanabi_protocol::decode::<ServerMessage>(&message);
            assert!(read.is_err(), "{message}");
        }
        for text in ["", "{", "null", "[]", r#"{"type":"startGame"} {}"#] {
            let error = read_client_message(text).err();
            assert_eq!(error, Some(ErrorCode::InvalidMessage), "{text}");
        }
        let padded = |length| format!("{:length$}", r#"{"type":"startGame"}"#);
        assert!(read_client_message(&padded(MAX_CLIENT_BYTES)).is_ok());
        assert!(read_client_message(&padded(MAX_CLIENT_BYTES + 1)).is_err());

        for char in (0..128).map(char::from) {
            let code = RoomCode::try_from(char.to_string().repeat(6));
            assert_eq!(code.is_ok(), CODE_ALPHABET.contains(char), "{char:?}");
        }
    }

    /// The game messages in the examples are what Ben, in seat 1, is sent of a real game.
    #[test]
    fn game_examples_come_from_the_engine() {
        let players = ["Ana", "Ben"].map(str::to_owned);
        let mut state = create_game(GameSetup {
            options: Options::default(),
            player_names: players.to_vec(),
            seed: Some("example".into()),
            deck: None,
            interpretation: Interpretation::Live,
        })
        .unwrap();
        let seat = PlayerIndex::new(1).unwrap();
        let start = GameStart::for_place(&state, seat.into(), 1).unwrap();
        let mut sent = vec![ServerMessage::GameStarted(start)];
        for (player, action) in [
            json!({ "type": "clue", "receiverIndex": 1, "clue": { "type": "rank", "rank": 1 } }),
            json!({ "type": "play", "order": 7 }),
        ]
        .into_iter()
        .enumerate()
        {
            let before = state.events.len();
            apply_action(&mut state, player, &from_value(action).unwrap(), None).unwrap();
            let events = PlayerEvents::for_place(&state, seat.into(), before).unwrap();
            sent.push(ServerMessage::GameEvents { events });
        }

        let examples = examples("server");
        for message in sent {
            assert_eq!(message.audience(), Audience::Place(seat.into()));
            let json = message.to_json();
            assert!(
                examples.contains(&serde_json::from_str(&json).unwrap()),
                "{json}"
            );
        }
        let joined = json!({ "type": "joined", "code": "H7KM2X", "token": "0".repeat(32) });
        let joined: ServerMessage = from_value(joined).unwrap();
        assert_eq!(joined.audience(), Audience::Connection);
        // Ben is never shown a card that they draw, even after playing it.
        let history = PlayerEvents::for_place(&state, seat.into(), 0).unwrap();
        let own_draws = history.events.iter().filter_map(|event| match event {
            GameEvent::Draw(card) if card.player_index == seat => Some(card.identity),
            _ => None,
        });
        assert_eq!(own_draws.collect::<Vec<_>>(), [None; 6]);
        assert!(PlayerEvents::for_place(&state, PlayerIndex::new(2).unwrap().into(), 0).is_err());
        // Too large a `skip` gives no events, not all of them.
        let none = PlayerEvents::for_place(&state, seat.into(), usize::MAX).unwrap();
        assert!(none.events.is_empty());
    }

    #[test]
    fn waits_round_up_to_whole_seconds() {
        for (wait, seconds) in [(0, 1), (1, 1), (1000, 1), (1001, 2), (9_999_999, 3600)] {
            let error = ServerMessage::too_many_attempts(Duration::from_millis(wait));
            let json = json!({
                "type": "error", "code": "tooManyAttempts", "retryAfterSeconds": seconds
            });
            assert_eq!(serde_json::to_value(error).unwrap(), json);
        }
    }
}
