//! Every message between the browser and the server, as JSON objects with a `type`.
//!
//! `client/src/messages.ts` has the same types. The examples in `messages/examples.json` keep the
//! two the same: the tests on both sides must read and write each one, and refuse the bad ones.
//!
//! The order of messages:
//! - The server first sends `hello`. A browser that can't read it, or any later message, is an old
//!   page and asks the player to reload.
//! - The browser sends `createRoom`, `joinRoom` or `reconnect`. The answer is `joined`, then `room`,
//!   then `gameStarted` if there is a game.
//! - After that, `room` follows every change to the room, also during a game, `gameEvents` every
//!   move, and `gameStarted` every start. A restart sends `restarted` just before it.
//!
//! The types have no `Debug`, so that a token can't be logged by mistake.
//!
//! For later parts:
//! - C13: names that differ only in case look the same, so treat them as taken. Create tokens and
//!   codes with a secure random source.
//! - C15: also give `MAX_CLIENT_BYTES` to the WebSocket library, so that it never holds more.

use hanabi_engine::{EngineState, Recipient, events_for_recipient, wire_event};
use hanabi_protocol::{
    GameEvent, MAX_PLAYERS, MIN_PLAYERS, PlayerAction, PlayerIndex, VariantRules,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Increase this when an old page would misunderstand a new message, or the reverse.
pub const VERSION: u32 = 1;
/// The longest message from a browser. The longest valid one has about 250 bytes.
pub const MAX_CLIENT_BYTES: usize = 1024;
/// 6 of these make a room code. They leave out the lookalikes 0, O, 1, I and L.
pub const CODE_ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// 1 to 12 characters (Unicode code points), with no space at either end. It refuses control and
/// invisible characters, and all spaces but the plain one. U+2800 is a blank Braille pattern.
const NAME: &str = concat!(
    r"^(?! )(?!.* $)(?: |[^\p{Cc}\p{Cf}\p{Co}\p{Z}",
    r"\p{Default_Ignorable_Code_Point}\u2800]){1,12}$"
);

/// A player's name. Always show it as plain text, never as HTML.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct Name(#[schemars(regex(pattern = NAME))] pub String);

/// A room code. Browsers must send it in capitals.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct RoomCode(#[schemars(regex(pattern = "^[2-9A-HJKMNP-Z]{6}$"))] pub String);

/// The secret that lets a browser reconnect to its seat: 128 random bits.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct SeatToken(#[schemars(regex(pattern = "^[0-9a-f]{32}$"))] pub String);

/// A variant's recipe, such as "r-y-g-b-p". The server must check that it is a curated one.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct Recipe(#[schemars(regex(pattern = "^[a-z0-9._-]{1,100}$"))] pub String);

#[derive(Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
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
    ChooseAvatar {
        avatar: Avatar,
    },
    /// Host only.
    ChooseVariant {
        variant: Recipe,
    },
    /// Host only.
    StartGame {},
    /// The sender's move, on their turn.
    Move {
        action: PlayerAction,
    },
    AvatarAction {
        action: AvatarAction,
    },
    /// Starts a new game for everyone in the room. Any player may send it.
    Restart {},
}

/// A message from the server. A seat is a player's place in `Room::players`.
#[derive(Clone, Serialize, Deserialize, JsonSchema)]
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
    /// The recipient has a seat. Only they may ever be sent its token.
    Joined {
        code: RoomCode,
        seat: PlayerIndex,
        token: SeatToken,
    },
    /// The whole room, whenever anything in it changes.
    Room {
        #[schemars(length(min = 1, max = MAX_PLAYERS))]
        players: Vec<RoomPlayer>,
        host: PlayerIndex,
        variant: Recipe,
    },
    /// A game as the recipient sees it: all of its events so far. That is the deal if the game is
    /// new, and the full history after a reconnect.
    GameStarted {
        variant: Box<VariantRules>,
        /// By seat.
        #[schemars(length(min = MIN_PLAYERS, max = MAX_PLAYERS))]
        players: Vec<Name>,
        /// The recipient's.
        seat: PlayerIndex,
        events: PlayerEvents,
    },
    /// The events of one move, as the recipient sees them. Seat 0 starts, and then `turn` events say
    /// whose turn it is.
    GameEvents { events: PlayerEvents },
    AvatarAction {
        seat: PlayerIndex,
        action: AvatarAction,
    },
    /// This player restarted the game. `gameStarted` follows.
    Restarted { seat: PlayerIndex },
    Error {
        code: ErrorCode,
        /// Only with `tooManyAttempts`, which always has it.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[schemars(range(min = 1, max = 3600))]
        retry_after_seconds: Option<u32>,
    },
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RoomPlayer {
    pub name: Name,
    /// Absent until they choose one, or the game starts and the server gives them a free one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<Avatar>,
    pub connected: bool,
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
    GameAlreadyStarted,
    TooManyAttempts,
    /// No seat has this token, for example because the room expired.
    SeatNotFound,
    /// This seat reconnected from another page. The old page must not reconnect by itself.
    OpenedElsewhere,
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

/// Game events that one player may see. `for_player` is the only way to make them from a game, so
/// that no message can carry unfiltered events, which name every card.
#[derive(Clone, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct PlayerEvents(Vec<GameEvent>);

impl PlayerEvents {
    /// What the player in this seat may see of the game's events, without the first `skip`. Fails
    /// if the game has no such seat.
    pub fn for_player(
        state: &EngineState,
        seat: PlayerIndex,
        skip: usize,
    ) -> hanabi_engine::Result<Self> {
        let recipient = Recipient::Player {
            player_index: seat.index(),
        };
        // Not `None` if `skip` is too large, as that would mean every event.
        let new = state.events.get(skip..).unwrap_or_default();
        let events = events_for_recipient(state, recipient, Some(new))?;
        Ok(Self(events.iter().map(wire_event).collect()))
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

impl ServerMessage {
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("a message is always valid JSON")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hanabi_engine::{
        GameSetup, Interpretation, Options, apply_action, create_game, variant_rules,
    };
    use serde::de::DeserializeOwned;
    use serde_json::{from_value, json};
    use std::collections::BTreeSet;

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

    #[test]
    fn every_example_reads_and_writes_back() {
        let (client, server) = (examples("client"), examples("server"));
        for message in &client {
            assert_round_trip::<ClientMessage>(message);
            assert!(read_client_message(&message.to_string()).is_ok());
        }
        server.iter().for_each(assert_round_trip::<ServerMessage>);

        // Nothing is without an example.
        let used = |messages: &[Value], field: &str| -> BTreeSet<String> {
            let values = messages
                .iter()
                .filter_map(|message| message[field].as_str());
            values.map(str::to_owned).collect()
        };
        assert_eq!(used(&client, "type"), names::<ClientMessage>());
        assert_eq!(used(&client, "avatar"), names::<Avatar>());
        assert_eq!(used(&client, "action"), names::<AvatarAction>());
        assert_eq!(used(&server, "type"), names::<ServerMessage>());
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
        for text in ["", "{", "null", "[]", r#"{"type":"restart"} {}"#] {
            let error = read_client_message(text).err();
            assert_eq!(error, Some(ErrorCode::InvalidMessage), "{text}");
        }
        let padded = |length| format!("{:length$}", r#"{"type":"restart"}"#);
        assert!(read_client_message(&padded(MAX_CLIENT_BYTES)).is_ok());
        assert!(read_client_message(&padded(MAX_CLIENT_BYTES + 1)).is_err());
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
        let mut sent = vec![ServerMessage::GameStarted {
            variant: Box::new(variant_rules(state.options.variant().unwrap()).unwrap()),
            players: players.map(Name).to_vec(),
            seat,
            events: PlayerEvents::for_player(&state, seat, 0).unwrap(),
        }];
        for (player, action) in [
            json!({ "type": "clue", "receiverIndex": 1, "clue": { "type": "rank", "rank": 1 } }),
            json!({ "type": "play", "order": 7 }),
        ]
        .into_iter()
        .enumerate()
        {
            let before = state.events.len();
            apply_action(&mut state, player, &from_value(action).unwrap(), None).unwrap();
            let events = PlayerEvents::for_player(&state, seat, before).unwrap();
            sent.push(ServerMessage::GameEvents { events });
        }

        let examples = examples("server");
        for message in sent {
            let json = message.to_json();
            assert!(
                examples.contains(&serde_json::from_str(&json).unwrap()),
                "{json}"
            );
        }
        // Ben is never shown a card that they draw, even after playing it.
        let history = PlayerEvents::for_player(&state, seat, 0).unwrap();
        let own_draws = history.0.iter().filter_map(|event| match event {
            GameEvent::Draw(card) if card.player_index == seat => Some(card.identity),
            _ => None,
        });
        assert_eq!(own_draws.collect::<Vec<_>>(), [None; 6]);
        assert!(PlayerEvents::for_player(&state, PlayerIndex::new(2).unwrap(), 0).is_err());
        // Too large a `skip` gives no events, not all of them.
        let none = PlayerEvents::for_player(&state, seat, usize::MAX).unwrap();
        assert!(none.0.is_empty());
    }
}
