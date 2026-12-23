//! Plays seeded random games with the Rust engine, for `client/rules-agreement.js` to check against
//! the TypeScript rules. Prints one line of JSON per game: the events that each player is sent, and
//! what the engine says after each move.
//!
//! Arguments: how many games to play of No Variant and of Rainbow, how many to play of each curated
//! variant.

use hanabi_engine::{
    EngineCard, EngineState, Interpretation, Options, PlayerAction, Recipient, RecordedActionType,
    Result, Variant, add_variant, apply_action, canonical_recipe, create_game,
    events_for_recipient, find_variant_by_recipe, int, touched_orders, validate_action,
    variant_from_recipe, variant_rules, wire_event,
};
use helpers::{Random, action, setup};
use serde_json::{Value, json};
use std::io::Write;

// Upstream's own test helpers: a seeded random number generator, and shorthands.
#[path = "../../vendor/hanabi-live/server/engine/tests/support/helpers.rs"]
mod helpers;

const CURATED: &str =
    include_str!("../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json");

/// How often, in percent, players make a random move instead of a sensible one. Each game uses one
/// of these, so that some games are perfect, some strike out, and the rest end in between.
const CARELESSNESS: [u64; 4] = [0, 5, 20, 60];

fn main() -> Result<()> {
    let args: Vec<usize> = std::env::args()
        .skip(1)
        .map(|arg| arg.parse())
        .collect::<std::result::Result<_, _>>()?;
    let [main_games, curated_games] = args[..] else {
        panic!("usage: agreement_games <main games> <curated games>");
    };

    let groups: Value = serde_json::from_str(CURATED)?;
    let curated = groups
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|group| group["recipes"].as_array().expect("a group has recipes"))
        .map(|recipe| (recipe.as_str().expect("a recipe"), curated_games));
    let main = ["r-y-g-b-p", "r-y-g-b-ra"].map(|recipe| (recipe, main_games));

    let mut out = std::io::stdout().lock();
    let mut seed = 0;
    for (id, (recipe, games)) in (1..).zip(main.into_iter().chain(curated)) {
        let recipe = canonical_recipe(recipe)?;
        let variant = match find_variant_by_recipe(&recipe)? {
            Some(variant) => variant,
            None => add_variant(variant_from_recipe(&recipe, id, &recipe)?)?,
        };
        for _ in 0..games {
            writeln!(out, "{}", play_game(variant, seed)?)?;
            seed += 1;
        }
    }
    Ok(())
}

/// Plays a whole game. The seed decides everything: the deck, the number of players and the moves.
fn play_game(variant: &'static Variant, seed: usize) -> Result<Value> {
    let num_players = 2 + seed % 4;
    // 16 games in a row cover every number of players with every carelessness.
    let careless = CARELESSNESS[(seed + seed / 4) % 4];
    let mut random = Random(0x9E37_79B9_7F4A_7C15 ^ (seed as u64 * 2)); // Must not be 0.
    let options = Options {
        num_players,
        variant_id: variant.id,
        ..Options::default()
    };
    let mut state = create_game(setup(options, &seed.to_string()))?;

    let mut moves = vec![report(&state, 0)?];
    while state.end.is_none() {
        let events_before = state.events.len();
        let action = pick_move(&state, &mut random, careless);
        let actor = state.active_player_index;
        apply_action(&mut state, actor, &action, None)?;
        moves.push(report(&state, events_before)?);
    }
    let deck = state.deck.iter().map(|card| (card.suit_index, card.rank));
    Ok(json!({
        "recipe": variant.recipe,
        "seed": seed,
        "numPlayers": num_players,
        "rules": variant_rules(variant)?,
        "deck": deck.collect::<Vec<_>>(),
        "moves": moves,
    }))
}

/// The events since `events_before` as each player is sent them, then with nothing hidden, and the
/// engine's state after them.
fn report(state: &EngineState, events_before: usize) -> Result<Value> {
    let new_events = Some(&state.events[events_before..]);
    let everything = Recipient::Spectator {
        shadowing_player_index: None,
    };
    let events = (0..state.players.len())
        .map(|player_index| Recipient::Player { player_index })
        .chain([everything])
        .map(|recipient| {
            let events = events_for_recipient(state, recipient, new_events)?;
            Ok(events.iter().map(wire_event).collect::<Vec<_>>())
        })
        .collect::<Result<Vec<_>>>()?;
    let hands: Vec<_> = state.players.iter().map(|player| &player.hand).collect();
    let orders = |matches: fn(&EngineCard) -> bool| -> Vec<usize> {
        let cards = state.deck.iter().filter(|card| matches(card));
        cards.map(|card| card.order).collect()
    };
    let legal_moves: Vec<_> = legal_moves(state)
        .iter()
        .map(|action| json!({ "action": action, "touched": touched_orders(state, action) }))
        .collect();
    Ok(json!({
        "events": events,
        "state": {
            "turn": state.turn,
            "currentPlayer": state.end.is_none().then_some(state.active_player_index),
            "score": state.score,
            "maxScore": state.max_score,
            "clueTokens": state.clue_tokens,
            "strikes": state.strikes,
            "cardsLeft": state.deck.len() - state.deck_index,
            "endTurn": state.end_turn,
            "ending": state.end.map(|end| end.condition),
            "hands": hands,
            "played": orders(|card| card.played),
            "discarded": orders(|card| card.discarded && !card.failed),
            "misplayed": orders(|card| card.failed),
            "directions": state.play_stack_directions,
            "stackStarts": state.stack_starts,
            "playable": playable_cards(state),
            "legalMoves": legal_moves,
        },
    }))
}

/// Each suit and rank that would play successfully now. The engine doesn't expose this, so it tries
/// each one: it turns a card in someone's hand into that card and plays it, in a copy of the game.
fn playable_cards(state: &EngineState) -> Vec<(usize, i32)> {
    let mut base = state.clone();
    base.events.clear();
    base.end = None;
    // Otherwise, playing an Orange card would discard it.
    base.interpretation = Interpretation::Recorded;
    let holder = (0..base.players.len())
        .find(|&player| !base.players[player].hand.is_empty())
        .expect("someone has a card");
    base.active_player_index = holder;
    let order = base.players[holder].hand[0];
    let play = action(RecordedActionType::Play, int(order), 0);

    let variant = state.options.variant().expect("a variant");
    (0..variant.suits.len())
        .flat_map(|suit| variant.ranks.iter().map(move |&rank| (suit, rank)))
        .filter(|&(suit, rank)| {
            let mut copy = base.clone();
            copy.deck[order].suit_index = suit;
            copy.deck[order].rank = rank;
            apply_action(&mut copy, holder, &play, None).expect("a legal play");
            copy.strikes == base.strikes
        })
        .collect()
}

fn legal_moves(state: &EngineState) -> Vec<PlayerAction> {
    use RecordedActionType::{ColorClue, Discard, Play, RankClue};
    let actor = state.active_player_index;
    let variant = state.options.variant().expect("a variant");
    let cards = state.players[actor].hand.iter().map(|&order| int(order));
    let card_moves = cards.flat_map(|order| [action(Play, order, 0), action(Discard, order, 0)]);
    let clues = (0..state.players.len()).flat_map(|target| {
        let colors = (0..variant.clue_colors.len()).map(|color| (ColorClue, int(color)));
        let ranks = variant.clue_ranks.iter().map(|&rank| (RankClue, rank));
        let values = colors.chain(ranks);
        values.map(move |(kind, value)| action(kind, int(target), value))
    });
    card_moves
        .chain(clues)
        .filter(|action| validate_action(state, actor, action).is_ok())
        .collect()
}

/// A careless move is any legal one. A sensible one plays a card that works or, if there is none,
/// does something that neither misplays nor lowers the best score the team can still reach. Players
/// "see" their own cards here, because the aim is varied games, not fair ones.
fn pick_move(state: &EngineState, random: &mut Random, careless: u64) -> PlayerAction {
    let legal = legal_moves(state);
    let mut good = Vec::new();
    let mut safe = Vec::new();
    if !random.chance(careless) {
        for &action in &legal {
            let mut next = state.clone();
            apply_action(&mut next, state.active_player_index, &action, None).expect("legal");
            if next.score > state.score {
                good.push(action);
            } else if next.strikes == state.strikes && next.max_score == state.max_score {
                safe.push(action);
            }
        }
    }
    let choices = [good, safe, legal]
        .into_iter()
        .find(|moves| !moves.is_empty());
    *random
        .pick(&choices.expect("a legal move"))
        .expect("a move")
}
