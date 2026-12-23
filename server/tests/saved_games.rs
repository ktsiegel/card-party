//! Saves and rebuilds random games of every curated variant, across a killed process and a damaged
//! disk.

use hanabi_engine::{
    CompletionTiming, EndCondition, EngineState, GameSetup, Interpretation, Options, PlayerAction,
    RecordedActionType, Termination, Variant, add_variant, apply_action, canonical_recipe,
    create_game, create_shuffled_deck, every_variant, find_variant_by_recipe, int, recipe_name,
    terminate_game, variant_from_recipe,
};
use hanabi_server::saved_games::{SavedGame, SavedGames, SavedMove, Status};
use helpers::{Random, action};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime};

// Upstream's own test helpers.
#[path = "../../vendor/hanabi-live/server/engine/tests/support/helpers.rs"]
#[expect(dead_code, reason = "This test uses only some of the helpers.")]
mod helpers;

const CURATED: &str =
    include_str!("../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json");
/// Set for the process that gets killed. Its value is the database's path.
const VICTIM: &str = "HANABI_TEST_VICTIM";

fn recipes() -> Vec<String> {
    let groups: Vec<serde_json::Value> = serde_json::from_str(CURATED).unwrap();
    let recipes: Vec<String> = groups
        .iter()
        .flat_map(|group| group["recipes"].as_array().unwrap())
        .map(|recipe| recipe.as_str().unwrap().to_owned())
        .collect();
    assert_eq!(recipes.len(), 62);
    recipes
}

/// The variant of a recipe. It gets the next free ID if this process has not used it yet.
fn variant(recipe: &str) -> &'static Variant {
    if let Some(variant) = find_variant_by_recipe(recipe).unwrap() {
        return variant;
    }
    let recipe = canonical_recipe(recipe).unwrap();
    let id = every_variant()
        .unwrap()
        .last()
        .map_or(0, |last| last.id + 1);
    let name = recipe_name(&recipe).unwrap();
    add_variant(variant_from_recipe(&recipe, id, &name).unwrap()).unwrap()
}

fn rebuild(saved: &SavedGame) -> EngineState {
    let mut state = create_game(GameSetup {
        options: Options {
            num_players: saved.player_names.len(),
            variant_id: variant(&saved.variant).id,
            time_control: saved.time_control,
        },
        player_names: saved.player_names.clone(),
        seed: None,
        deck: Some(saved.deck.clone()),
        interpretation: Interpretation::Live,
    })
    .unwrap();
    for saved_move in &saved.moves {
        apply(&mut state, saved_move);
    }
    state
}

fn apply(state: &mut EngineState, saved_move: &SavedMove) {
    match saved_move.clone() {
        SavedMove::Action(action, timing) => {
            apply_action(state, state.active_player_index, &action, timing).unwrap();
        }
        SavedMove::Terminate(end, timing) => terminate_game(state, end, timing).unwrap(),
    }
}

/// A game in progress. The same number always plays the same game, in any process.
struct Game {
    number: usize,
    saved: SavedGame,
    state: EngineState,
    random: Random,
}

impl Game {
    fn new(number: usize, recipe: &str) -> Self {
        let time_control = r#"{"baseSeconds": 120, "perTurnSeconds": 20}"#;
        let saved = SavedGame {
            variant: recipe.to_owned(),
            time_control: number
                .is_multiple_of(2)
                .then(|| serde_json::from_str(time_control).unwrap()),
            player_names: (0..2 + number % 4)
                .map(|i| format!("Zoë \"{i}\""))
                .collect(),
            deck: create_shuffled_deck(variant(recipe), &number.to_string()),
            moves: vec![],
        };
        Self {
            number,
            state: rebuild(&saved),
            saved,
            random: Random(0x9E37_79B9_7F4A_7C15 ^ number as u64),
        }
    }

    fn code(&self) -> String {
        format!("ROOM{}", self.number)
    }

    fn finished(&self) -> bool {
        self.state.end.is_some()
    }

    fn save(&self, store: &SavedGames, status: Status) {
        let now = SystemTime::now();
        store.save(&self.code(), status, &self.saved, now).unwrap();
    }

    fn play_move(&mut self) {
        let num_players = self.state.players.len();
        let times: Vec<i64> = (0..num_players)
            .map(|_| int(self.random.below(100_000)).into())
            .collect();
        let timing = CompletionTiming::new(&times, times.iter().sum()).unwrap();
        // One game in five is ended by a vote.
        let next = if self.number.is_multiple_of(5) && self.saved.moves.len() == 20 {
            let end = Termination {
                actor_index: 0,
                condition: EndCondition::TerminatedByVote,
                player_index: None,
                votes: Some((0..num_players).rev().collect()),
            };
            SavedMove::Terminate(end, Some(timing))
        } else {
            SavedMove::Action(self.pick_action(), Some(timing))
        };
        apply(&mut self.state, &next);
        self.saved.moves.push(next);
    }

    /// A random legal move, mostly one that does no harm, so that games last.
    fn pick_action(&mut self) -> PlayerAction {
        let state = &self.state;
        let variant = state.options.variant().unwrap();
        let mut actions: Vec<PlayerAction> = vec![];
        for &order in &state.players[state.active_player_index].hand {
            actions.push(action(RecordedActionType::Play, int(order), 0));
            actions.push(action(RecordedActionType::Discard, int(order), 0));
        }
        for target in (0..state.players.len()).map(int) {
            for color in (0..variant.clue_colors.len()).map(int) {
                actions.push(action(RecordedActionType::ColorClue, target, color));
            }
            for &rank in &variant.clue_ranks {
                actions.push(action(RecordedActionType::RankClue, target, rank));
            }
        }
        // Try each on a copy of the game, to sort them by what they do.
        let (mut plays, mut harmless, mut mistakes) = (vec![], vec![], vec![]);
        for action in actions {
            let mut next = state.clone();
            if apply_action(&mut next, state.active_player_index, &action, None).is_err() {
                continue;
            }
            if next.score > state.score {
                plays.push(action);
            } else if next.strikes == state.strikes && next.max_score == state.max_score {
                harmless.push(action);
            } else {
                mistakes.push(action);
            }
        }
        let preferences = match self.random.below(20) {
            0 => [&mistakes, &harmless, &plays],
            1..10 => [&harmless, &plays, &mistakes],
            _ => [&plays, &harmless, &mistakes],
        };
        *preferences
            .into_iter()
            .find_map(|actions| self.random.pick(actions))
            .expect("a player always has a legal move in these variants")
    }
}

fn json(game: &SavedGame) -> String {
    serde_json::to_string(game).unwrap()
}

/// The path for a new database, in this test's own folder.
fn database(name: &str) -> PathBuf {
    let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{name}.db"));
    for file in [&path, &path.with_extension("db-journal")] {
        let _ = std::fs::remove_file(file); // Left by an earlier run.
    }
    path
}

/// Not a test itself: `a_kill_loses_no_saved_move` runs it in a second process, and kills it. It
/// plays all games at once, and reports each move once it is saved.
#[test]
fn victim() {
    let Some(path) = std::env::var_os(VICTIM) else {
        return;
    };
    let store = SavedGames::open(Path::new(&path)).unwrap();
    // The test runner doesn't capture this, as it would `eprintln`.
    let mut stderr = std::io::stderr();
    let mut games: Vec<Game> = (0..)
        .zip(recipes())
        .map(|(i, r)| Game::new(i, &r))
        .collect();
    while games.iter().any(|game| !game.finished()) {
        for game in games.iter_mut().filter(|game| !game.finished()) {
            game.play_move();
            let status = if game.finished() {
                Status::Finished
            } else {
                Status::Playing
            };
            game.save(&store, status);
            writeln!(stderr, "saved {} {}", game.number, game.saved.moves.len()).unwrap();
        }
    }
    writeln!(stderr, "done").unwrap();
    std::thread::sleep(Duration::from_secs(600)); // Until it is killed.
}

/// Kills the victim after some number of saves, and compares each save with the same game played
/// here. Here the variants get their IDs in another order.
fn kill_after(saves: usize) {
    let path = database(&format!("kill-{saves}"));
    let mut victim = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "victim"])
        .env(VICTIM, &path)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut reported = vec![0; recipes().len()];
    let lines = BufReader::new(victim.stderr.take().unwrap()).lines();
    // After the kill, this still reads what the victim had reported by then.
    for (index, line) in lines.enumerate() {
        let line = line.unwrap();
        if let Some(report) = line.strip_prefix("saved ") {
            let (number, moves) = report.split_once(' ').unwrap();
            reported[number.parse::<usize>().unwrap()] = moves.parse().unwrap();
        } else {
            assert_eq!(line, "done");
        }
        if index + 1 == saves || line == "done" {
            victim.kill().unwrap(); // SIGKILL
        }
    }
    victim.wait().unwrap();

    let store = SavedGames::open(&path).unwrap();
    let mut unfinished = vec![];
    for (number, recipe) in recipes().iter().enumerate().rev() {
        let mut game = Game::new(number, recipe);
        let Some(loaded) = store.load(&game.code()).unwrap() else {
            assert_eq!(reported[number], 0, "{recipe}: the game is missing");
            continue;
        };
        // The victim may have died between saving a move and reporting it.
        let extra = loaded.moves.len().checked_sub(reported[number]);
        assert!(matches!(extra, Some(0 | 1)), "{recipe}: lost a move");
        for _ in 0..loaded.moves.len() {
            game.play_move();
        }
        assert!(json(&loaded) == json(&game.saved), "{recipe}: wrong save");
        assert!(rebuild(&loaded) == game.state, "{recipe}: wrong game");
        if !game.finished() {
            unfinished.push(game.code());
        }
    }
    unfinished.sort();
    let listed = store.unfinished().unwrap().into_iter();
    let listed: Vec<String> = listed
        .map(|(code, game)| game.map(|_| code).unwrap())
        .collect();
    assert_eq!(listed, unfinished);
    println!(
        "{} saves reported, {} games unfinished",
        reported.iter().sum::<usize>(),
        listed.len()
    );
}

#[test]
fn a_kill_loses_no_saved_move() {
    std::thread::scope(|scope| {
        scope.spawn(|| kill_after(1));
        scope.spawn(|| kill_after(700)); // Each of the 62 games has about 11 moves.
        scope.spawn(|| kill_after(usize::MAX)); // Every game is finished.
    });
}

/// Wipes each 4 KB page of the database file in turn.
#[test]
fn a_damaged_disk_never_loads_a_wrong_game() {
    let path = database("damage");
    let store = SavedGames::open(&path).unwrap();
    let mut games: Vec<Game> = (0..12)
        .zip(recipes())
        .map(|(i, r)| Game::new(i, &r))
        .collect();
    for game in &mut games {
        while !game.finished() {
            game.play_move();
        }
        game.save(&store, Status::Playing); // So that it is listed.
    }
    drop(store);

    let file = std::fs::read(&path).unwrap();
    let pages = file.len() / 4096;
    let (mut lost_one, mut lost_all) = (0, 0);
    for page in 0..pages {
        let mut damaged = file.clone();
        damaged[page * 4096..][..4096].fill(0);
        std::fs::write(&path, damaged).unwrap();
        let Ok(listed) = SavedGames::open(&path).and_then(|store| store.unfinished()) else {
            lost_all += 1;
            continue;
        };
        assert_eq!(listed.len(), games.len());
        let mut bad = 0;
        for (code, loaded) in listed {
            let game = games.iter().find(|game| game.code() == code).unwrap();
            match loaded {
                Ok(loaded) => assert!(json(&loaded) == json(&game.saved)),
                Err(_) => bad += 1,
            }
        }
        println!("Page {page}: {bad} bad");
        lost_one += usize::from(bad == 1);
    }
    println!("{pages} pages: {lost_one} lost one game, {lost_all} lost all");
    // The first page describes the tables, and another lists the room codes.
    assert_eq!(lost_all, 2);
    assert!(lost_one > pages / 2);
}
