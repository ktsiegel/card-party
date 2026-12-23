//! Tests that a game can be rebuilt exactly from its saved setup and moves, as the server will do
//! after a restart. It is a throwaway test, and `SavedGame` is not the production save format.
//!
//! It plays seeded random games of every curated variant. After each move it writes the game as
//! JSON, rebuilds it from that JSON alone, and compares the two. Then a second process, which has
//! none of this one's memory, rebuilds each game again: once unfinished and once finished.
//!
//! Run it from `server/`: `cargo test --locked --release --test rebuild_games`
//!
//! Without `--release`, as in CI, it is slow. So it then plays a quarter of the games: every
//! variant, but each with one number of players.

use anyhow::ensure;
use hanabi_engine::{
    CompletionTiming, EndCondition, EngineEvent, EngineState, GameSetup, Interpretation, Options,
    PlayerAction, Recipient, RecordedActionType, Result, Termination, TimeControl, Variant,
    add_variant, apply_action, canonical_recipe, create_game, events_for_recipient, every_variant,
    find_variant_by_recipe, int, recipe_name, terminate_game, validate_action, variant_from_recipe,
};
use helpers::{Random, action};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    io::Write,
    process::{Command, ExitCode, Stdio},
    time::{Duration, Instant},
};

#[path = "../../vendor/hanabi-live/server/engine/tests/support/helpers.rs"]
#[expect(dead_code, reason = "This test uses only some of the helpers.")]
mod helpers;

const CURATED: &str =
    include_str!("../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json");
const NUM_CURATED: usize = 62;
const TIME_LIMIT: Duration = Duration::from_millis(100);
/// Tells this program to act as the second process.
const SECOND_PROCESS: &str = "--second-process";

#[derive(Serialize, Deserialize)]
struct SavedGame {
    /// The variant's recipe, such as "r-y-g-b-p". The engine's variant IDs are given out while the
    /// server runs, so after a restart an ID could mean another variant.
    variant: String,
    time_control: Option<TimeControl>,
    /// In seat order.
    player_names: Vec<String>,
    seed: String,
    moves: Vec<SavedMove>,
}

/// What the server passed to the engine. The engine's own list, `EngineState::actions`, is not
/// enough: it swaps the plays and discards of inverted cards, and leaves out votes and timing.
#[derive(Clone, Serialize, Deserialize)]
enum SavedMove {
    Action(PlayerAction, CompletionTiming),
    Terminate(Termination, CompletionTiming),
}

/// The variant of a recipe. It gets the next free ID if this process has not used it yet.
fn variant(recipe: &str) -> Result<&'static Variant> {
    if let Some(variant) = find_variant_by_recipe(recipe)? {
        return Ok(variant);
    }
    let recipe = canonical_recipe(recipe)?;
    let id = every_variant()?.last().map_or(0, |last| last.id + 1);
    add_variant(variant_from_recipe(&recipe, id, &recipe_name(&recipe)?)?)
}

fn deal(saved: &SavedGame) -> Result<EngineState> {
    create_game(GameSetup {
        options: Options {
            num_players: saved.player_names.len(),
            variant_id: variant(&saved.variant)?.id,
            time_control: saved.time_control,
        },
        player_names: saved.player_names.clone(),
        seed: Some(saved.seed.clone()),
        deck: None,
        interpretation: Interpretation::Live,
    })
}

fn apply(state: &mut EngineState, saved_move: &SavedMove) -> Result<()> {
    match saved_move.clone() {
        SavedMove::Action(action, timing) => {
            apply_action(state, state.active_player_index, &action, Some(timing))
        }
        SavedMove::Terminate(end, timing) => terminate_game(state, end, Some(timing)),
    }
}

/// Rebuilds a game from its JSON, and times it.
fn rebuild(json: &str) -> Result<(EngineState, Duration)> {
    let start = Instant::now();
    let saved: SavedGame = serde_json::from_str(json)?;
    let mut state = deal(&saved)?;
    for saved_move in &saved.moves {
        apply(&mut state, saved_move)?;
    }
    Ok((state, start.elapsed()))
}

/// What each player sees of the game.
fn views(state: &EngineState) -> Result<Vec<Vec<EngineEvent>>> {
    (0..state.players.len())
        .map(|player_index| events_for_recipient(state, Recipient::Player { player_index }, None))
        .collect()
}

/// Everything in a game as one line of text, to compare between processes. It leaves out the
/// variant's ID, which differs between them.
fn snapshot(state: &EngineState) -> Result<String> {
    let mut state = state.clone();
    state.options.variant_id = 0;
    Ok(format!("{state:?} {:?}", views(&state)?))
}

/// How the random players behave, so that games have varied lengths and endings.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Style {
    /// Plays cards that fit and keeps cards that are needed, for high scores.
    Careful,
    /// Clues whenever possible, for long games.
    Slow,
    /// Often misplays or discards needed cards, so it mostly strikes out.
    Reckless,
    /// Like `Careful`, but the game is ended early, such as by a vote.
    Terminated,
}

fn pick_action(state: &EngineState, style: Style, random: &mut Random) -> Result<PlayerAction> {
    let actor = state.active_player_index;
    let variant = state.options.variant()?;
    let legal = |action: &PlayerAction| validate_action(state, actor, action).is_ok();

    // Try each card on a copy of the game, to sort the moves by what they do.
    let (mut plays, mut safe_discards, mut mistakes) = (vec![], vec![], vec![]);
    for &order in &state.players[actor].hand {
        for kind in [RecordedActionType::Play, RecordedActionType::Discard] {
            let action = action(kind, int(order), 0);
            let mut next = state.clone();
            if apply_action(&mut next, actor, &action, None).is_err() {
                continue;
            }
            if next.score > state.score {
                plays.push(action);
            } else if next.strikes == state.strikes && next.max_score == state.max_score {
                safe_discards.push(action);
            } else {
                mistakes.push(action);
            }
        }
    }
    let colors = (0..variant.clue_colors.len()).map(|c| (RecordedActionType::ColorClue, int(c)));
    let ranks = variant.clue_ranks.iter();
    let clues: Vec<_> = colors
        .chain(ranks.map(|&rank| (RecordedActionType::RankClue, rank)))
        .flat_map(|(kind, value)| {
            (0..state.players.len()).map(move |target| action(kind, int(target), value))
        })
        .filter(legal)
        .collect();

    let coin = random.chance(50);
    let preferences = match style {
        Style::Slow => [&clues, &safe_discards, &plays, &mistakes],
        Style::Reckless if coin => [&mistakes, &plays, &safe_discards, &clues],
        _ if coin => [&plays, &safe_discards, &clues, &mistakes],
        _ => [&plays, &clues, &safe_discards, &mistakes],
    };
    let picked = preferences.into_iter().find_map(|moves| random.pick(moves));
    Ok(*picked.expect("a player always has a legal move in these variants"))
}

/// The next move, with made-up clock times. The engine keeps the times of the last move only.
fn pick_move(state: &EngineState, style: Style, random: &mut Random) -> Result<SavedMove> {
    let num_players = state.players.len();
    let times: Vec<i64> = (0..num_players)
        .map(|_| int(random.below(100_000)).into())
        .collect();
    let timing = CompletionTiming::new(&times, times.iter().sum())?;
    if style != Style::Terminated || !random.chance(5) {
        return Ok(SavedMove::Action(
            pick_action(state, style, random)?,
            timing,
        ));
    }
    let player = random.below(num_players);
    let (condition, player_index, votes) = match random.below(4) {
        0 => (EndCondition::Timeout, Some(player), None),
        1 => (EndCondition::TerminatedByPlayer, Some(player), None),
        2 => (EndCondition::IdleTimeout, None, None),
        _ => {
            let voters = (0..num_players).rev().collect();
            (EndCondition::TerminatedByVote, None, Some(voters))
        }
    };
    let end = Termination {
        actor_index: player,
        condition,
        player_index,
        votes,
    };
    Ok(SavedMove::Terminate(end, timing))
}

#[derive(Default)]
struct Report {
    games: usize,
    rebuilds: usize,
    mismatches: usize,
    endings: BTreeMap<String, usize>,
    /// The number of moves in the longest game, and the time to rebuild it.
    longest: (usize, Duration),
    slowest: Duration,
    for_second_process: Vec<ForSecondProcess>,
}

/// A saved game for the second process to rebuild, and the snapshot that it must get.
struct ForSecondProcess {
    label: String,
    json: String,
    expected: String,
}

fn compare(original: &EngineState, copy: &EngineState, what: &str) -> Result<()> {
    let same_state = original == copy;
    let same_views = views(original)? == views(copy)?;
    ensure!(
        same_state && same_views,
        "{what} differs (same state: {same_state}, same views: {same_views})"
    );
    Ok(())
}

/// Plays one game, and rebuilds it after the deal and after each move. It stops at the first
/// mismatch.
fn test_game(
    saved: &mut SavedGame,
    style: Style,
    mut random: Random,
    report: &mut Report,
) -> Result<()> {
    let label = format!(
        "variant={} seed={} players={}",
        saved.variant,
        saved.seed,
        saved.player_names.len()
    );
    let mut original = deal(saved)?;
    // The previous rebuilt game, which has to continue in the same way as the original.
    let mut previous: Option<EngineState> = None;
    loop {
        if let Some(mut continued) = previous.take() {
            let last = saved.moves.last().expect("a move was made");
            apply(&mut continued, last)?;
            compare(&original, &continued, "the continued game")?;
        }
        let json = serde_json::to_string(saved)?;
        let (rebuilt, time) = rebuild(&json)?;
        compare(&original, &rebuilt, "the rebuilt game")?;
        report.rebuilds += 1;
        report.slowest = report.slowest.max(time);
        let finished = original.end.is_some();
        // Move 10 stands for a game that a restart interrupts.
        if finished || saved.moves.len() == 10 {
            report.for_second_process.push(ForSecondProcess {
                label: format!("{label} move={}", saved.moves.len()),
                json,
                expected: snapshot(&original)?,
            });
        }
        if let Some(end) = original.end {
            let perfect = original.score == variant(&saved.variant)?.max_score;
            let ending = if perfect {
                "Perfect score".to_owned()
            } else {
                format!("{:?}", end.condition)
            };
            *report.endings.entry(ending).or_default() += 1;
            report.longest = report.longest.max((saved.moves.len(), time));
            return Ok(());
        }
        previous = Some(rebuilt);
        let next = pick_move(&original, style, &mut random)?;
        apply(&mut original, &next)?;
        saved.moves.push(next);
    }
}

/// The second process: reads a saved game from each line, and prints the snapshot of each.
fn run_second_process() -> Result<()> {
    let (mut first, mut slowest) = (None, Duration::ZERO);
    for json in std::io::read_to_string(std::io::stdin())?.lines() {
        let (state, time) = rebuild(json)?;
        first.get_or_insert(time);
        slowest = slowest.max(time);
        println!("{}", snapshot(&state)?);
    }
    eprintln!(
        "Second process: the first rebuild took {:?}, which includes loading the engine's data. \
         The slowest took {slowest:?}.",
        first.unwrap_or_default()
    );
    Ok(())
}

/// Rebuilds the games in a second process, and returns the number of mismatches. The games are in
/// reverse, so that the variants get other IDs than in this process.
fn check_in_second_process(mut games: Vec<ForSecondProcess>) -> Result<usize> {
    games.reverse();
    let mut child = Command::new(std::env::current_exe()?)
        .arg(SECOND_PROCESS)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let input: String = games.iter().map(|game| game.json.clone() + "\n").collect();
    // The child reads all of its input before it prints, and this drops its stdin.
    child
        .stdin
        .take()
        .expect("a piped stdin")
        .write_all(input.as_bytes())?;
    let output = child.wait_with_output()?;
    let output = String::from_utf8(output.stdout)?;
    let mut lines = output.lines();
    let mut mismatches = 0;
    for game in &games {
        // A missing line means that the child failed. Its error is on stderr.
        if lines.next() != Some(game.expected.as_str()) {
            println!("MISMATCH {}: in the second process", game.label);
            mismatches += 1;
        }
    }
    println!("Rebuilt {} saves in the second process.", games.len());
    Ok(mismatches)
}

fn main() -> Result<ExitCode> {
    if std::env::args().any(|arg| arg == SECOND_PROCESS) {
        run_second_process()?;
        return Ok(ExitCode::SUCCESS);
    }
    let groups: Vec<serde_json::Value> = serde_json::from_str(CURATED)?;
    let recipes: Vec<&str> = groups
        .iter()
        .flat_map(|group| group["recipes"].as_array().expect("a list of recipes"))
        .map(|recipe| recipe.as_str().expect("a recipe is a string"))
        .collect();
    assert_eq!(recipes.len(), NUM_CURATED);

    let mut report = Report::default();
    let time_control: TimeControl =
        serde_json::from_str(r#"{"baseSeconds": 120, "perTurnSeconds": 20}"#)?;
    let mut number = 0; // The same game has the same number in the short version.
    for (index, &recipe) in recipes.iter().enumerate() {
        for num_players in 2..=5 {
            for style in [
                Style::Careful,
                Style::Slow,
                Style::Reckless,
                Style::Terminated,
            ] {
                number += 1;
                if cfg!(debug_assertions) && num_players != 2 + index % 4 {
                    continue;
                }
                let mut saved = SavedGame {
                    variant: recipe.to_owned(),
                    time_control: (number % 2 == 0).then_some(time_control),
                    player_names: (0..num_players).map(|i| format!("Zoë \"{i}\"")).collect(),
                    seed: format!("rebuild-{number}"),
                    moves: vec![],
                };
                let random = Random(0x9E37_79B9_7F4A_7C15 ^ number);
                if let Err(error) = test_game(&mut saved, style, random, &mut report) {
                    println!(
                        "MISMATCH variant={recipe} seed={} players={num_players} move={}: {error:#}",
                        saved.seed,
                        saved.moves.len()
                    );
                    report.mismatches += 1;
                }
                report.games += 1;
            }
        }
    }
    report.mismatches += check_in_second_process(report.for_second_process)?;

    println!(
        "{} variants, {} games, {} rebuilds in the first process, {} mismatches",
        recipes.len(),
        report.games,
        report.rebuilds,
        report.mismatches
    );
    println!("Endings: {:?}", report.endings);
    let (moves, time) = report.longest;
    println!(
        "The longest game ({moves} moves) rebuilt in {time:?}. The slowest rebuild took {:?}.",
        report.slowest
    );
    let passed = report.mismatches == 0 && time < TIME_LIMIT;
    println!("{}", if passed { "PASS" } else { "FAIL" });
    Ok(ExitCode::from(u8::from(!passed)))
}
