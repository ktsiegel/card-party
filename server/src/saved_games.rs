//! Saves games and rooms in SQLite, one row each, so that they survive a restart of the server.
//!
//! A room has a row in `rooms`, with its lobby and those who watch, and one in `games` while it has a
//! game. If the two differ, the game is right about who plays.
//!
//! When a `save` returns `Ok`, the game is on disk. A save replaces the room's row in one
//! statement, so a kill or a power cut leaves either the old save or the new one. The journal mode
//! is SQLite's default, a rollback journal, which keeps everything in one file between saves.
//! `synchronous=EXTRA` makes each save wait for the disk, including for the journal's deletion.
//!
//! A damaged row is an error for that row only. SQLite and the JSON parser catch most damage, but a
//! change that leaves valid JSON, such as one digit for another, can load as a different game.
//!
//! The same file has the players' feedback, in a table of its own that nothing here ever deletes from.
//!
//! The games reveal every card. `SavedGame` has no `Debug`, so that it can't be logged by mistake, and
//! the errors here never quote a row.
//!
//! A damaged page can make saves fail, even of other games. If the log says that the file is corrupt,
//! the owner moves it aside and restarts the server.

use crate::feedback::{Entry, Feedback};
use crate::messages::{Avatar, Hat, Name, SeatToken, Setting};
use hanabi_engine::{CompletionTiming, DeckCard, PlayerAction, Termination, TimeControl};
use rusqlite::{Connection, OptionalExtension, Params, params};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};
use std::fmt;
use std::path::Path;
use std::time::{Duration, SystemTime};

/// How long an unfinished game is kept with nobody connected, and a save without a room.
pub const EXPIRY: Duration = Duration::from_secs(24 * 60 * 60);
/// Increase this whenever the JSON of `SavedGame` changes, or an engine update changes the rules, as
/// old moves could then replay differently. Saves in other formats don't load, except `UNTIMED`.
const FORMAT: i64 = 4;
/// The same as `FORMAT`, but without `SavedGame::times`.
const UNTIMED: i64 = 3;
/// Increase this whenever the JSON of `SavedRoom` changes so that old ones no longer load. Rooms in other formats don't either.
const ROOM_FORMAT: i64 = 1;
/// 256 MB, in pages of 4 KB. If the file filled the disk, there would be no room for the journal, and
/// even deleting expired games would fail.
const MAX_PAGES: i64 = 65_536;
/// So that feedback, at up to 10 KB each, can never take the space of the games.
const MAX_FEEDBACK: i64 = 2000;

/// What the engine needs to rebuild a game.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedGame {
    /// The variant's recipe, such as "r-y-g-b-p". Not the engine's variant ID, which can mean
    /// another variant after a restart.
    pub variant: String,
    pub setting: Setting,
    pub time_control: Option<TimeControl>,
    /// The players, in seat order.
    pub seats: Vec<SavedSeat>,
    /// The shuffled deck. Not a seed: the engine has only 2^31 - 1 shuffles, so a player could try
    /// them all against the cards they see, and learn their own hand.
    pub deck: Vec<DeckCard>,
    pub moves: Vec<SavedMove>,
    /// How long it was each player's turn, by seat, in milliseconds. Without the turn that was going on.
    /// Empty in a save that is `UNTIMED`.
    #[serde(default)]
    pub times: Vec<u64>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedSeat {
    pub name: Name,
    pub avatar: Avatar,
    /// Left out if there is none, as in games saved before there were hats.
    #[serde(
        default,
        deserialize_with = "known_hat",
        skip_serializing_if = "Option::is_none"
    )]
    pub hat: Option<Hat>,
    pub token: TokenHash,
    /// Whether someone who watches has chosen their avatar. Left out for everyone else, and as in rooms saved
    /// before watchers had one.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub chosen: bool,
}

/// A room without its game: what the lobby shows, and who watches.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedRoom {
    /// A recipe, as in `SavedGame`.
    pub variant: String,
    pub setting: Setting,
    /// In the order of joining, also during a game.
    pub players: Vec<SavedSeat>,
    /// In the order of joining.
    pub watchers: Vec<SavedSeat>,
}

/// None for a hat that the game no longer has, so that a game saved with one still loads.
fn known_hat<'de, D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Option<Hat>, D::Error> {
    let name = Option::<String>::deserialize(deserializer)?;
    Ok(name.and_then(|name| serde_json::from_value(name.into()).ok()))
}

/// What the server keeps of a seat token, which can't be turned back into the token. It has no
/// `Debug`, so that it can't be logged by mistake.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenHash([u8; 32]);

impl TokenHash {
    /// A token is 128 random bits, so a plain hash is enough: nobody can try them all.
    pub fn new(token: &SeatToken) -> Self {
        Self(Sha256::digest(token.as_str()).into())
    }
}

/// What was passed to the engine. The engine's own list, `EngineState::actions`, is not enough: it
/// swaps the plays and discards of inverted cards, and leaves out votes and timing.
#[derive(Clone, Serialize, Deserialize)]
pub enum SavedMove {
    /// By the player whose turn it was, as the engine accepts no other.
    Action(PlayerAction, Option<CompletionTiming>),
    Terminate(Termination, Option<CompletionTiming>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Playing,
    Finished,
}

#[derive(Debug)]
pub enum Error {
    /// The row isn't what was saved.
    Damaged,
    /// The row was saved by a version of the server with this other format.
    OtherFormat(i64),
    /// SQLite failed. If it was reading one game, that can also mean a damaged row.
    Database(rusqlite::Error),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Damaged => write!(f, "the save is damaged"),
            Self::OtherFormat(format) => {
                write!(f, "the save has the format {format} of another version")
            }
            Self::Database(error) => write!(f, "saved games database: {error}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

pub type Result<T> = std::result::Result<T, Error>;

struct Row {
    format: i64,
    game: String,
}

impl Row {
    fn parse(&self) -> Result<SavedGame> {
        if ![FORMAT, UNTIMED].contains(&self.format) {
            return Err(Error::OtherFormat(self.format));
        }
        // Serde's error is dropped because it can quote the save.
        serde_json::from_str(&self.game).map_err(|_| Error::Damaged)
    }
}

pub struct SavedGames {
    db: Connection,
}

impl SavedGames {
    /// Opens the database file, or creates it. Its folder must exist.
    pub fn open(path: &Path) -> Result<Self> {
        Self::new(Connection::open(path)?)
    }

    fn new(db: Connection) -> Result<Self> {
        // `secure_delete` wipes deleted games from the file.
        db.execute_batch(&format!(
            "PRAGMA synchronous = EXTRA;
            PRAGMA secure_delete = ON;
            PRAGMA max_page_count = {MAX_PAGES};
            CREATE TABLE IF NOT EXISTS games (
                code TEXT PRIMARY KEY NOT NULL,
                changed_at INTEGER NOT NULL, -- Unix time in seconds
                format INTEGER NOT NULL,
                game TEXT NOT NULL -- JSON
            ) STRICT;
            CREATE TABLE IF NOT EXISTS rooms (
                code TEXT PRIMARY KEY NOT NULL,
                changed_at INTEGER NOT NULL, -- Unix time in seconds
                format INTEGER NOT NULL,
                room TEXT NOT NULL -- JSON
            ) STRICT;
            CREATE TABLE IF NOT EXISTS feedback (
                id INTEGER PRIMARY KEY NOT NULL,
                sent_at INTEGER NOT NULL, -- Unix time in seconds
                text TEXT NOT NULL,
                player TEXT NOT NULL,
                variant TEXT NOT NULL,
                device TEXT NOT NULL,
                version TEXT NOT NULL
            ) STRICT"
        ))?;
        Ok(Self { db })
    }

    /// Saves a room's game, replacing any game that the room had.
    pub fn save(&self, code: &str, game: &SavedGame, now: SystemTime) -> Result<()> {
        let game = serde_json::to_string(game).expect("a saved game is always valid JSON");
        self.db.execute(
            "INSERT OR REPLACE INTO games (code, changed_at, format, game)
             VALUES (?1, ?2, ?3, ?4)",
            params![code, unix_seconds(now), FORMAT, game],
        )?;
        Ok(())
    }

    /// A room's game, finished or not. `None` if the room has none.
    pub fn load(&self, code: &str) -> Result<Option<SavedGame>> {
        self.read(code)?.map(|row| row.parse()).transpose()
    }

    /// Every game with its room code, for when the server starts. Report the ones that are errors, and
    /// carry on with the others.
    pub fn all(&self) -> Result<Vec<(String, Result<SavedGame>)>> {
        let mut games = vec![];
        // SQLite reads the codes from the primary key's index, not from the rows, so a damaged row
        // can't end the list early.
        let sql = "SELECT rowid, code FROM games ORDER BY code";
        for (_, code) in self.codes(sql, [])? {
            let game = match self.read(&code) {
                Ok(Some(row)) => row.parse(),
                Ok(None) => Err(Error::Damaged), // The code itself is damaged.
                Err(error) => Err(error),
            };
            games.push((code, game));
        }
        Ok(games)
    }

    /// Saves a room without its game. Writes nothing if it is saved like this already.
    pub fn save_room(&self, code: &str, room: &SavedRoom, now: SystemTime) -> Result<()> {
        let room = serde_json::to_string(room).expect("a saved room is always valid JSON");
        self.db.execute(
            "INSERT INTO rooms (code, changed_at, format, room) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (code) DO UPDATE
             SET changed_at = excluded.changed_at, format = excluded.format, room = excluded.room
             WHERE format != excluded.format OR room != excluded.room",
            params![code, unix_seconds(now), ROOM_FORMAT, room],
        )?;
        Ok(())
    }

    /// Like `all`, but the rooms.
    pub fn all_rooms(&self) -> Result<Vec<(String, Result<SavedRoom>)>> {
        let mut rooms = vec![];
        let sql = "SELECT rowid, code FROM rooms ORDER BY code";
        for (row, code) in self.codes(sql, [])? {
            let sql = "SELECT format, room FROM rooms WHERE rowid = ?1";
            let room = self.db.query_row(sql, [row], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            });
            let room = room.map_err(Error::from).and_then(|(format, room)| {
                if format != ROOM_FORMAT {
                    return Err(Error::OtherFormat(format));
                }
                serde_json::from_str(&room).map_err(|_| Error::Damaged)
            });
            rooms.push((code, room));
        }
        Ok(rooms)
    }

    /// Deletes a room's game, if it has one. The room stays.
    pub fn delete_game(&self, code: &str) -> Result<()> {
        self.db
            .execute("DELETE FROM games WHERE code = ?1", [code])?;
        Ok(())
    }

    /// Deletes a room and its game.
    pub fn delete(&self, code: &str) -> Result<()> {
        self.delete_game(code)?;
        self.db
            .execute("DELETE FROM rooms WHERE code = ?1", [code])?;
        Ok(())
    }

    /// Deletes the saves without a room that were last saved `EXPIRY` ago or earlier, damaged ones
    /// too, and returns the room codes of the games.
    pub fn delete_expired(
        &self,
        now: SystemTime,
        has_room: impl Fn(&str) -> bool,
    ) -> Result<Vec<String>> {
        let cutoff = unix_seconds(now) - EXPIRY.as_secs().cast_signed();
        let delete = |table: &str| {
            let sql = format!("SELECT rowid, code FROM {table} WHERE changed_at <= ?1");
            let mut deleted = vec![];
            for (row, code) in self.codes(&sql, [cutoff])? {
                if !has_room(&code) {
                    // Not by its code, which can be damaged.
                    let sql = format!("DELETE FROM {table} WHERE rowid = ?1");
                    self.db.execute(&sql, [row])?;
                    deleted.push(code);
                }
            }
            Ok(deleted)
        };
        let games = delete("games");
        delete("rooms")?;
        games
    }

    /// Returns false if there is no room for more.
    pub fn add_feedback(&self, new: &Feedback, version: &str, now: SystemTime) -> Result<bool> {
        let added = self.db.execute(
            "INSERT INTO feedback (sent_at, text, player, variant, device, version)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT count(*) FROM feedback) < ?7",
            params![
                unix_seconds(now),
                new.text,
                new.player,
                new.variant,
                new.device,
                version,
                MAX_FEEDBACK
            ],
        )?;
        Ok(added == 1)
    }

    /// All feedback, the newest first.
    pub fn feedback(&self) -> Result<Vec<Entry>> {
        let mut query = self.db.prepare(
            "SELECT id, sent_at, text, player, variant, device, version FROM feedback
             ORDER BY id DESC",
        )?;
        let entries = query.query_map([], |row| {
            Ok(Entry {
                id: row.get(0)?,
                sent_at: row.get(1)?,
                feedback: Feedback {
                    text: row.get(2)?,
                    player: row.get(3)?,
                    variant: row.get(4)?,
                    device: row.get(5)?,
                },
                version: row.get(6)?,
            })
        })?;
        Ok(entries.collect::<rusqlite::Result<_>>()?)
    }

    /// The row numbers and room codes that a statement returns. A damaged code is returned as well as
    /// it can be.
    fn codes(&self, sql: &str, params: impl Params) -> Result<Vec<(i64, String)>> {
        let mut query = self.db.prepare(sql)?;
        let codes = query.query_map(params, |row| {
            let code = String::from_utf8_lossy(row.get_ref(1)?.as_bytes()?);
            Ok((row.get(0)?, code.into_owned()))
        })?;
        Ok(codes.collect::<rusqlite::Result<_>>()?)
    }

    fn read(&self, code: &str) -> Result<Option<Row>> {
        let sql = "SELECT format, game FROM games WHERE code = ?1";
        let row = self.db.query_row(sql, [code], |row| {
            Ok(Row {
                format: row.get(0)?,
                game: row.get(1)?,
            })
        });
        Ok(row.optional()?)
    }
}

fn unix_seconds(time: SystemTime) -> i64 {
    let since_1970 = time.duration_since(SystemTime::UNIX_EPOCH);
    since_1970.unwrap_or_default().as_secs().cast_signed()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small save in format 4. If this no longer matches, increase `FORMAT`.
    const JSON: &str = concat!(
        r#"{"variant":"r-y","setting":"river","time_control":{"baseSeconds":120,"perTurnSeconds":20},"#,
        r#""seats":[{"name":"Zoë \"1\"","avatar":"tRex","token":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,"#,
        r#"15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32]}],"deck":[{"suitIndex":1,"rank":5}],"#,
        r#""moves":[{"Action":[{"type":"play","order":3},null]},"#,
        r#"{"Terminate":[{"actorIndex":0,"condition":"terminatedByVote","votes":[1,0]},"#,
        r#"{"playerTimes":[5,6],"duration":11}]},"#,
        r#"{"Terminate":[{"actorIndex":1,"condition":"timeout","playerIndex":1,"votes":null},null]}],"times":[61500]}"#
    );

    fn store() -> SavedGames {
        SavedGames::new(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn game() -> SavedGame {
        serde_json::from_str(JSON).unwrap()
    }

    fn json(game: &SavedGame) -> String {
        serde_json::to_string(game).unwrap()
    }

    fn at(seconds: u64) -> SystemTime {
        SystemTime::UNIX_EPOCH + Duration::from_secs(seconds)
    }

    #[test]
    fn a_game_reads_back_identically() {
        let store = store();
        store.save("A", &game(), at(0)).unwrap();
        let stored: String = store
            .db
            .query_row("SELECT game FROM games", [], |row| row.get(0))
            .unwrap();
        assert_eq!(stored, JSON);
        assert_eq!(json(&store.load("A").unwrap().unwrap()), JSON);
        assert!(store.load("B").unwrap().is_none());

        let mut with_hat = game();
        with_hat.seats[0].hat = Some(Hat::Earmuffs);
        store.save("B", &with_hat, at(0)).unwrap();
        let seat = &store.load("B").unwrap().unwrap().seats[0];
        assert_eq!(seat.hat, Some(Hat::Earmuffs));
    }

    #[test]
    fn a_game_saved_with_a_hat_that_is_gone_still_loads() {
        let store = store();
        let mut with_hat = game();
        with_hat.seats[0].hat = Some(Hat::Earmuffs);
        store.save("A", &with_hat, at(0)).unwrap();
        let sql = r#"UPDATE games SET game = replace(game, '"earmuffs"', '"santa"')"#;
        assert_eq!(store.db.execute(sql, []).unwrap(), 1);
        assert_eq!(json(&store.load("A").unwrap().unwrap()), JSON);
    }

    #[test]
    fn a_game_saved_before_turns_were_timed_still_loads() {
        let store = store();
        store.save("A", &game(), at(0)).unwrap();
        let sql = r#"UPDATE games SET format = 3, game = replace(game, ',"times":[61500]', '')"#;
        store.db.execute(sql, []).unwrap();
        let old = store.load("A").unwrap().unwrap();
        assert!(old.times.is_empty());
        let timed = SavedGame {
            times: vec![61500],
            ..old
        };
        assert_eq!(json(&timed), JSON);
    }

    #[test]
    fn a_new_game_replaces_the_rooms_old_one() {
        let store = store();
        store.save("A", &game(), at(0)).unwrap();
        let new = SavedGame {
            moves: vec![],
            ..game()
        };
        store.save("A", &new, at(1)).unwrap();
        let games = store.all().unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(json(games[0].1.as_ref().ok().unwrap()), json(&new));
    }

    #[test]
    fn a_room_reads_back_and_is_only_written_when_it_changes() {
        let store = store();
        let SavedGame { seats, .. } = game();
        let mut room = SavedRoom {
            variant: "r-y".to_owned(),
            setting: Setting::River,
            players: seats.clone(),
            watchers: seats,
        };
        let saved = || -> (i64, String) {
            let sql = "SELECT changed_at, room FROM rooms";
            let row = |row: &rusqlite::Row| Ok((row.get(0)?, row.get(1)?));
            store.db.query_row(sql, [], row).unwrap()
        };
        store.save_room("A", &room, at(1)).unwrap();
        store.save_room("A", &room, at(2)).unwrap();
        let first = saved();
        assert_eq!(first.0, 1);
        // If this no longer matches, increase `ROOM_FORMAT`.
        let seat = &JSON[JSON.find("[{").unwrap()..=JSON.find("}],").unwrap() + 1];
        assert_eq!(
            first.1,
            format!(r#"{{"variant":"r-y","setting":"river","players":{seat},"watchers":{seat}}}"#)
        );
        // Only someone who has chosen an animal to watch as says so.
        room.watchers[0].chosen = true;
        store.save_room("A", &room, at(2)).unwrap();
        assert_eq!(saved().1.matches(r#","chosen":true}"#).count(), 1);
        assert!(store.all_rooms().unwrap()[0].1.as_ref().unwrap().watchers[0].chosen);
        room.watchers.clear();
        store.save_room("A", &room, at(3)).unwrap();
        assert_eq!(saved().0, 3);
        let mut rooms = store.all_rooms().unwrap();
        let (code, loaded) = rooms.pop().unwrap();
        assert_eq!((code.as_str(), rooms.len()), ("A", 0));
        let loaded = serde_json::to_string(&loaded.unwrap()).unwrap();
        assert_eq!(loaded, serde_json::to_string(&room).unwrap());

        // Only a room that isn't in use expires, and a damaged one is reported.
        store.save_room("B", &room, at(3)).unwrap();
        let day = EXPIRY.as_secs();
        store
            .delete_expired(at(day + 3), |code| code == "B")
            .unwrap();
        let sql = "UPDATE rooms SET room = '{}'";
        assert_eq!(store.db.execute(sql, []).unwrap(), 1);
        let rooms = store.all_rooms().unwrap();
        assert!(matches!(rooms[..], [(_, Err(Error::Damaged))]));
        let sql = "UPDATE rooms SET format = 0";
        store.db.execute(sql, []).unwrap();
        let rooms = store.all_rooms().unwrap();
        assert!(matches!(rooms[..], [(_, Err(Error::OtherFormat(0)))]));
    }

    #[test]
    fn games_without_a_room_expire_after_24_hours() {
        let store = store();
        let day = EXPIRY.as_secs();
        store.save("A", &game(), at(100)).unwrap();
        store.save("B", &game(), at(100)).unwrap();
        store.save("C", &game(), at(101)).unwrap();
        store.save("D", &game(), at(100)).unwrap();
        let expire = |now| store.delete_expired(at(now), |code| code == "D").unwrap();
        assert!(expire(day + 99).is_empty());
        assert_eq!(expire(day + 100), ["A", "B"]);
        assert!(store.load("D").unwrap().is_some());
        store.delete("D").unwrap();
        assert!(store.load("D").unwrap().is_none());
        assert!(store.load("A").unwrap().is_none());
        assert!(store.load("C").unwrap().is_some());
    }

    #[test]
    fn a_bad_row_is_reported_and_leaves_other_games_alone() {
        let mut changes = vec![
            "format = 1".to_owned(),
            "code = CAST(x'ff' AS TEXT)".to_owned(),
            "game = CAST(x'ff' AS TEXT)".to_owned(),
            // An unknown field.
            r#"game = replace(game, '{"variant"', '{"secret":1,"variant"')"#.to_owned(),
        ];
        // Every possible cut.
        changes.extend((0..JSON.chars().count()).map(|n| format!("game = substr(game, 1, {n})")));
        for change in changes {
            let store = store();
            for code in ["A", "B", "C"] {
                store.save(code, &game(), at(0)).unwrap();
            }
            let sql = format!("UPDATE games SET {change} WHERE code = 'B'");
            assert_eq!(store.db.execute(&sql, []).unwrap(), 1);

            let games = store.all().unwrap();
            let bad: Vec<_> = games
                .iter()
                .filter_map(|(_, game)| game.as_ref().err())
                .collect();
            assert_eq!((games.len(), bad.len()), (3, 1), "{change}");
            assert_eq!(
                matches!(bad[0], Error::OtherFormat(1)),
                change == "format = 1"
            );
            assert!(!format!("{} {0:?}", bad[0]).contains("secret"));
            assert!(!matches!(store.load("B"), Ok(Some(_))), "{change}");
            // Expiry deletes and returns the bad game too.
            let expired = store
                .delete_expired(at(EXPIRY.as_secs()), |_| false)
                .unwrap();
            assert_eq!(expired.len(), 3, "{change}");
            assert!(store.all().unwrap().is_empty(), "{change}");
        }
    }

    #[test]
    fn a_full_store_can_still_expire_games() {
        let store = store();
        store
            .db
            .execute_batch("PRAGMA max_page_count = 10")
            .unwrap();
        let save = |number| store.save(&format!("R{number}"), &game(), at(0));
        let saved = (0..1000).take_while(|&number| save(number).is_ok()).count();
        assert!((1..1000).contains(&saved));
        let expired = store
            .delete_expired(at(EXPIRY.as_secs()), |_| false)
            .unwrap();
        assert_eq!(expired.len(), saved);
        save(0).unwrap();
    }

    #[test]
    fn feedback_is_kept_up_to_a_limit() {
        let store = store();
        let feedback = |text: &str| Feedback {
            text: text.to_owned(),
            player: "Zoë".to_owned(),
            variant: String::new(),
            device: "Phone".to_owned(),
        };
        for n in 0..MAX_FEEDBACK.cast_unsigned() {
            let new = feedback(&n.to_string());
            assert!(store.add_feedback(&new, "abc", at(n)).unwrap());
        }
        assert!(!store.add_feedback(&feedback("more"), "abc", at(0)).unwrap());
        store
            .delete_expired(at(u32::MAX.into()), |_| false)
            .unwrap();
        let entries = store.feedback().unwrap();
        assert_eq!(entries.len() as i64, MAX_FEEDBACK);
        assert_eq!(entries[0].sent_at, MAX_FEEDBACK - 1);
        assert_eq!(entries[1999].feedback, feedback("0"));
        assert_eq!(entries[0].version, "abc");
    }

    #[test]
    fn the_file_is_durable_capped_and_wiped() {
        let path = std::env::temp_dir().join(format!("hanabi-{}.db", std::process::id()));
        let store = SavedGames::open(&path).unwrap();
        // SQLite ignores a misspelled setting, so read each one back. 3 is EXTRA.
        let setting = |name| -> String {
            let sql = format!("SELECT CAST({name} AS TEXT) FROM pragma_{name}");
            store.db.query_row(&sql, [], |row| row.get(0)).unwrap()
        };
        assert_eq!(setting("journal_mode"), "delete");
        assert_eq!(setting("synchronous"), "3");
        assert_eq!(setting("max_page_count"), MAX_PAGES.to_string());

        let name_in_file = || {
            let file = std::fs::read(&path).unwrap();
            file.windows(4).any(|bytes| bytes == "Zoë".as_bytes())
        };
        store.save("A", &game(), at(0)).unwrap();
        assert!(name_in_file());
        store
            .delete_expired(at(EXPIRY.as_secs()), |_| false)
            .unwrap();
        assert!(!name_in_file());
        std::fs::remove_file(&path).unwrap();
    }
}
