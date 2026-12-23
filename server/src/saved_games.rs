//! Saves games in SQLite, one row each, so that they survive a restart of the server.
//!
//! When a `save` returns `Ok`, the game is on disk. A save replaces the room's row in one
//! statement, so a kill or a power cut leaves either the old save or the new one. The journal mode
//! is SQLite's default, a rollback journal, which keeps everything in one file between saves.
//! `synchronous=EXTRA` makes each save wait for the disk, including for the journal's deletion.
//!
//! A damaged save could load as a different, valid game. So each row has a checksum of all its
//! other columns, and a bad row is an error for that row only. It is never deleted, but a new save
//! of the same room replaces it.
//!
//! For later parts:
//! - The rows reveal every card. `SavedGame` has no `Debug`, so that it can't be logged by mistake,
//!   and the errors here never quote a row.
//! - C11: shuffle the deck with a secure random source. Save each move before telling the players
//!   about it, and if that fails, don't tell them.
//! - C13: a save replaces whatever the room had, so give a new room a code for which `load` returns
//!   `Ok(None)`. An error means that the code is taken.
//! - C15: these calls block, so run them in `tokio::task::spawn_blocking` with the store in an
//!   `Arc<Mutex<_>>`, and finish one save of a room before starting its next.

use hanabi_engine::{CompletionTiming, DeckCard, PlayerAction, Termination, TimeControl};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::Path;
use std::time::{Duration, SystemTime};

/// How long a game is kept after its last save.
pub const EXPIRY: Duration = Duration::from_secs(24 * 60 * 60);
/// Increase this whenever the JSON of `SavedGame` changes. Saves in other formats don't load.
const FORMAT: i64 = 1;

/// What the engine needs to rebuild a game.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedGame {
    /// The variant's recipe, such as "r-y-g-b-p". Not the engine's variant ID, which can mean
    /// another variant after a restart.
    pub variant: String,
    pub time_control: Option<TimeControl>,
    /// In seat order. C13 can replace this with a list of seats, each with a name, an avatar and a
    /// hash of the seat token, never the token itself.
    pub player_names: Vec<String>,
    /// The shuffled deck. Not a seed: the engine has only 2^31 - 1 shuffles, so a player could try
    /// them all against the cards they see, and learn their own hand.
    pub deck: Vec<DeckCard>,
    pub moves: Vec<SavedMove>,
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

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Self::Playing => "playing",
            Self::Finished => "finished",
        }
    }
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
            Self::Damaged => write!(f, "the saved game is damaged"),
            Self::OtherFormat(format) => {
                write!(f, "the saved game has format {format}, not {FORMAT}")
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

/// A row whose checksum is right.
struct Row {
    status: String,
    changed_at: i64,
    format: i64,
    game: String,
}

impl Row {
    /// 64-bit FNV-1a. It is for accidents: someone who can edit the file can also fix the checksum.
    /// Rust's own hashers may change between versions, so they can't be used for this.
    fn checksum(&self, code: &str) -> i64 {
        let Self {
            status,
            changed_at,
            format,
            game,
        } = self;
        let hash = format!("{code}\n{status}\n{changed_at}\n{format}\n{game}")
            .bytes()
            .fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
                (hash ^ u64::from(byte)).wrapping_mul(0x100_0000_01b3)
            });
        hash.cast_signed()
    }

    fn parse(&self) -> Result<SavedGame> {
        if self.format != FORMAT {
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
        db.pragma_update(None, "synchronous", "EXTRA")?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS games (
                code TEXT PRIMARY KEY NOT NULL,
                status TEXT NOT NULL,
                changed_at INTEGER NOT NULL, -- Unix time in seconds
                format INTEGER NOT NULL,
                checksum INTEGER NOT NULL,
                game TEXT NOT NULL -- JSON
            ) STRICT",
        )?;
        Ok(Self { db })
    }

    /// Saves a room's game, replacing any game that the room had.
    pub fn save(
        &self,
        code: &str,
        status: Status,
        game: &SavedGame,
        now: SystemTime,
    ) -> Result<()> {
        let row = Row {
            status: status.as_str().to_owned(),
            changed_at: unix_seconds(now),
            format: FORMAT,
            game: serde_json::to_string(game).expect("a saved game is always valid JSON"),
        };
        self.db.execute(
            "INSERT OR REPLACE INTO games (code, status, changed_at, format, checksum, game)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                code,
                row.status,
                row.changed_at,
                row.format,
                row.checksum(code),
                row.game
            ],
        )?;
        Ok(())
    }

    /// A room's game, finished or not. `None` if the room has none.
    pub fn load(&self, code: &str) -> Result<Option<SavedGame>> {
        self.read(code)?.map(|row| row.parse()).transpose()
    }

    /// Every unfinished game with its room code, for when the server starts. Report the ones that
    /// are errors, and carry on with the others. Damaged rows of finished games are also listed.
    pub fn unfinished(&self) -> Result<Vec<(String, Result<SavedGame>)>> {
        let mut games = vec![];
        for code in self.codes()? {
            let game = match self.read(&code) {
                Ok(Some(row)) if row.status == Status::Finished.as_str() => continue,
                Ok(Some(row)) => row.parse(),
                Ok(None) => Err(Error::Damaged), // The code itself is damaged.
                Err(error) => Err(error),
            };
            games.push((code, game));
        }
        Ok(games)
    }

    /// Deletes the games last saved `EXPIRY` ago or earlier, and returns their room codes. It keeps
    /// damaged rows, because their times can't be trusted.
    pub fn delete_expired(&self, now: SystemTime) -> Result<Vec<String>> {
        let cutoff = unix_seconds(now) - EXPIRY.as_secs().cast_signed();
        let mut deleted = vec![];
        for code in self.codes()? {
            if matches!(self.read(&code), Ok(Some(row)) if row.changed_at <= cutoff) {
                self.db
                    .execute("DELETE FROM games WHERE code = ?1", [&code])?;
                deleted.push(code);
            }
        }
        Ok(deleted)
    }

    /// Every room code. SQLite reads them from the primary key's index, not from the rows, so a
    /// damaged row can't end the list early.
    fn codes(&self) -> Result<Vec<String>> {
        let mut query = self.db.prepare("SELECT code FROM games ORDER BY code")?;
        let codes = query.query_map([], |row| {
            Ok(String::from_utf8_lossy(row.get_ref(0)?.as_bytes()?).into_owned())
        })?;
        Ok(codes.collect::<rusqlite::Result<_>>()?)
    }

    fn read(&self, code: &str) -> Result<Option<Row>> {
        let found = self
            .db
            .query_row(
                "SELECT status, changed_at, format, game, checksum FROM games WHERE code = ?1",
                [code],
                |row| {
                    let checksum: i64 = row.get(4)?;
                    let row = Row {
                        status: row.get(0)?,
                        changed_at: row.get(1)?,
                        format: row.get(2)?,
                        game: row.get(3)?,
                    };
                    Ok((row, checksum))
                },
            )
            .optional()?;
        match found {
            Some((row, checksum)) if row.checksum(code) != checksum => Err(Error::Damaged),
            found => Ok(found.map(|(row, _)| row)),
        }
    }
}

fn unix_seconds(time: SystemTime) -> i64 {
    let since_1970 = time.duration_since(SystemTime::UNIX_EPOCH);
    since_1970.unwrap_or_default().as_secs().cast_signed()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small save in format 1. If this no longer matches, increase `FORMAT`.
    const JSON: &str = concat!(
        r#"{"variant":"r-y","time_control":{"baseSeconds":120,"perTurnSeconds":20},"#,
        r#""player_names":["Zoë \"1\"","B"],"deck":[{"suitIndex":1,"rank":5}],"#,
        r#""moves":[{"Action":[{"type":"play","order":3},null]},"#,
        r#"{"Terminate":[{"actorIndex":0,"condition":"terminatedByVote","votes":[1,0]},"#,
        r#"{"playerTimes":[5,6],"duration":11}]}]}"#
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

    /// Stores a row with a right checksum, as another version of the server could.
    fn store_row(store: &SavedGames, code: &str, format: i64, game: &str) {
        store
            .save(code, Status::Playing, &self::game(), at(0))
            .unwrap();
        let row = Row {
            status: "playing".into(),
            changed_at: 0,
            format,
            game: game.into(),
        };
        let sql = "UPDATE games SET format = ?2, game = ?3, checksum = ?4 WHERE code = ?1";
        let values = params![code, format, game, row.checksum(code)];
        assert_eq!(store.db.execute(sql, values).unwrap(), 1);
    }

    #[test]
    fn a_game_reads_back_identically() {
        let store = store();
        store.save("A", Status::Playing, &game(), at(0)).unwrap();
        let stored: String = store
            .db
            .query_row("SELECT game FROM games", [], |row| row.get(0))
            .unwrap();
        assert_eq!(stored, JSON);
        assert_eq!(json(&store.load("A").unwrap().unwrap()), JSON);
        assert!(store.load("B").unwrap().is_none());
    }

    #[test]
    fn a_new_game_replaces_the_rooms_old_one() {
        let store = store();
        store.save("A", Status::Finished, &game(), at(0)).unwrap();
        assert!(store.unfinished().unwrap().is_empty());
        let new = SavedGame {
            moves: vec![],
            ..game()
        };
        store.save("A", Status::Playing, &new, at(1)).unwrap();
        let games = store.unfinished().unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(json(games[0].1.as_ref().ok().unwrap()), json(&new));
    }

    #[test]
    fn games_expire_after_24_idle_hours() {
        let store = store();
        let day = EXPIRY.as_secs();
        store.save("A", Status::Playing, &game(), at(100)).unwrap();
        store.save("B", Status::Finished, &game(), at(100)).unwrap();
        store.save("C", Status::Playing, &game(), at(101)).unwrap();
        assert!(store.delete_expired(at(day + 99)).unwrap().is_empty());
        assert_eq!(store.delete_expired(at(day + 100)).unwrap(), ["A", "B"]);
        assert!(store.load("A").unwrap().is_none());
        assert!(store.load("C").unwrap().is_some());
    }

    #[test]
    fn damage_is_reported_and_leaves_other_games_alone() {
        let mut damages: Vec<String> = [
            "status = 'finished'",
            "changed_at = 1",
            "format = 2",
            "checksum = 0",
            "code = 'AB'",
            "code = CAST(x'ff' AS TEXT)",
            "game = CAST(x'ff' AS TEXT)",
        ]
        .map(String::from)
        .into();
        for length in 0..JSON.chars().count() {
            damages.push(format!("game = substr(game, 1, {length})"));
            // Changes one character, which often leaves valid JSON.
            damages.push(format!(
                "game = substr(game, 1, {length}) || \
                 iif(substr(game, {length} + 1, 1) = '1', '2', '1') || substr(game, {length} + 2)"
            ));
        }
        for damage in damages {
            let store = store();
            for code in ["A", "B", "C"] {
                store.save(code, Status::Playing, &game(), at(0)).unwrap();
            }
            let sql = format!("UPDATE games SET {damage} WHERE code = 'B'");
            assert_eq!(store.db.execute(&sql, []).unwrap(), 1);

            let games = store.unfinished().unwrap();
            let (bad, good): (Vec<_>, Vec<_>) = games.iter().partition(|(_, game)| game.is_err());
            assert_eq!((bad.len(), good.len()), (1, 2), "{damage}");
            assert!(!matches!(store.load("B"), Ok(Some(_))), "{damage}");
            // Expiry deletes the good games and keeps the bad one.
            let expired = store.delete_expired(at(EXPIRY.as_secs() * 2)).unwrap();
            assert_eq!(expired, ["A", "C"], "{damage}");
            assert_eq!(store.unfinished().unwrap().len(), 1, "{damage}");
        }
    }

    #[test]
    fn other_formats_and_unknown_fields_are_refused() {
        let store = store();
        store_row(&store, "A", 1, JSON);
        store_row(&store, "B", 2, JSON);
        store_row(&store, "C", 1, &JSON.replacen('{', r#"{"secret":1,"#, 1));
        assert!(store.load("A").unwrap().is_some());
        assert!(matches!(store.load("B"), Err(Error::OtherFormat(2))));
        let error = store.load("C").err().unwrap();
        assert!(matches!(error, Error::Damaged));
        assert!(!format!("{error} {error:?}").contains("secret"));
    }

    #[test]
    fn saves_wait_for_the_disk() {
        // SQLite ignores a misspelled setting, so read it back. 3 is EXTRA.
        let setting = store()
            .db
            .pragma_query_value(None, "synchronous", |row| row.get(0));
        assert_eq!(setting, Ok(3));
    }
}
