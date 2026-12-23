//! Runs one game: starts it, applies moves, and makes the messages that show it to each player.
//!
//! A move gives a new `GameSession` and leaves the old one as it was. So C15 can save first, and
//! if that fails, drop the new one and still have the game as the players know it:
//!
//! ```ignore
//! let Some(next) = room.game.apply(game, seat, action)? else { return }; // For an older game.
//! store.save(code, next.status(), next.saved(), now)?;
//! room.game = next;
//! // Send each seat `room.game.last_move(seat)`.
//! ```
//!
//! For later parts:
//! - C13: seat 0 always starts. So `shuffle` the seats before `start`, or the host always starts.
//! - C13: `curated_variant` says whether a recipe is one that players may choose.

use crate::messages::{ErrorCode, GameStart, Name, PlayerEvents, Recipe, ServerMessage};
use crate::saved_games::{Error, SavedGame, SavedMove, Status};
use hanabi_engine::{
    EngineState, GameSetup, Interpretation, Options, Variant, add_variant, apply_action,
    canonical_recipe, create_deck, create_game, custom_deck_cards, recipe_name, terminate_game,
    variant_from_recipe,
};
use hanabi_protocol::{MIN_PLAYERS, PlayerAction, PlayerIndex};
use std::sync::LazyLock;

/// The recipes that players may choose.
static CURATED: LazyLock<Vec<String>> = LazyLock::new(|| {
    #[derive(serde::Deserialize)]
    struct Group {
        recipes: Vec<String>,
    }
    let json = include_str!("../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json");
    let groups: Vec<Group> = serde_json::from_str(json).expect("the curated variants are valid");
    groups.into_iter().flat_map(|group| group.recipes).collect()
});

/// A game in progress or finished. It has no `Debug`, because it holds every card.
#[derive(Clone)]
pub struct GameSession {
    number: u32,
    saved: SavedGame,
    state: EngineState,
    /// How many events came before the last move.
    events_before: usize,
}

impl GameSession {
    /// Deals a new game to these players, in seat order. `number` tells it from the room's others.
    pub fn start(number: u32, variant: &Recipe, players: &[Name]) -> Result<Self, ErrorCode> {
        if players.len() < MIN_PLAYERS {
            return Err(ErrorCode::NotEnoughPlayers);
        }
        let recipe = variant.as_str();
        // Never use the engine's own shuffle: see `SavedGame::deck`.
        let mut deck = create_deck(curated_variant(recipe).ok_or(ErrorCode::UnknownVariant)?);
        shuffle(&mut deck);
        let saved = SavedGame {
            variant: recipe.to_owned(),
            time_control: None,
            player_names: players.iter().map(|name| name.as_str().into()).collect(),
            deck,
            moves: vec![],
        };
        Self::rebuild(number, saved).map_err(|_| ErrorCode::ServerError)
    }

    /// Replays a saved game. Fails with `Error::Damaged` if it isn't a game that could be played.
    pub fn rebuild(number: u32, saved: SavedGame) -> Result<Self, Error> {
        Self::replay(number, saved).ok_or(Error::Damaged)
    }

    /// The engine's errors are dropped, because they can quote the save.
    fn replay(number: u32, saved: SavedGame) -> Option<Self> {
        let variant = curated_variant(&saved.variant)?;
        let mut names = saved.player_names.iter().cloned();
        if !names.all(|name| Name::try_from(name).is_ok())
            || custom_deck_cards(variant, saved.deck.iter().copied()).is_some()
        {
            return None;
        }
        let mut state = create_game(GameSetup {
            options: Options {
                num_players: saved.player_names.len(),
                variant_id: variant.id,
                time_control: saved.time_control,
            },
            player_names: saved.player_names.clone(),
            seed: None,
            deck: Some(saved.deck.clone()),
            interpretation: Interpretation::Live,
        })
        .ok()?;
        let mut events_before = state.events.len();
        for saved_move in &saved.moves {
            events_before = state.events.len();
            match saved_move.clone() {
                SavedMove::Action(action, timing) => {
                    let player = state.active_player_index;
                    apply_action(&mut state, player, &action, timing)
                }
                SavedMove::Terminate(end, timing) => terminate_game(&mut state, end, timing),
            }
            .ok()?;
        }
        Some(Self {
            number,
            saved,
            state,
            events_before,
        })
    }

    /// The game after this player's move. `None` if the move is for another of the room's games:
    /// ignore it, as its sender hadn't seen the new game yet.
    pub fn apply(
        &self,
        game: u32,
        seat: PlayerIndex,
        action: PlayerAction,
    ) -> Result<Option<Self>, ErrorCode> {
        if game != self.number {
            return Ok(None);
        }
        if self.state.end.is_none() && seat.index() != self.state.active_player_index {
            return Err(ErrorCode::NotYourTurn);
        }
        let mut next = self.clone();
        next.events_before = next.state.events.len();
        apply_action(&mut next.state, seat.index(), &action, None)
            .map_err(|_| ErrorCode::IllegalMove)?;
        next.saved.moves.push(SavedMove::Action(action, None));
        Ok(Some(next))
    }

    /// `gameStarted`: everything that this player may see of the game so far. Fails if the game has
    /// no such seat.
    pub fn view(&self, seat: PlayerIndex) -> hanabi_engine::Result<ServerMessage> {
        let start = GameStart::for_player(&self.state, seat, self.number)?;
        Ok(ServerMessage::GameStarted(start))
    }

    /// `gameEvents`: what this player may see of the last move. Fails if the game has no such seat.
    pub fn last_move(&self, seat: PlayerIndex) -> hanabi_engine::Result<ServerMessage> {
        let events = PlayerEvents::for_player(&self.state, seat, self.events_before)?;
        Ok(ServerMessage::GameEvents { events })
    }

    /// What to save. It reveals every card.
    pub fn saved(&self) -> &SavedGame {
        &self.saved
    }

    pub fn status(&self) -> Status {
        match self.state.end {
            None => Status::Playing,
            Some(_) => Status::Finished,
        }
    }
}

/// The variant of a curated recipe, or `None` for any other. The engine never frees a variant, so
/// nothing else may add one.
pub fn curated_variant(recipe: &str) -> Option<&'static Variant> {
    let index = CURATED.iter().position(|curated| curated == recipe)?;
    // An ID that depends only on the list, so that two rooms can't give one ID to two variants.
    let id = u32::try_from(index).ok()?;
    let recipe = canonical_recipe(recipe).ok()?;
    let variant = variant_from_recipe(&recipe, id, &recipe_name(&recipe).ok()?).ok()?;
    add_variant(variant).ok()
}

/// Puts the items in a random order that nobody can predict, by giving each a secure random number
/// and sorting by it. Panics if the operating system has no random numbers, which a running Linux
/// always has.
pub fn shuffle<T>(items: &mut [T]) {
    items.sort_by_cached_key(|_| getrandom::u64().expect("secure random numbers"));
}

// Upstream's own test helpers.
#[cfg(test)]
#[path = "../../vendor/hanabi-live/server/engine/tests/support/helpers.rs"]
#[expect(dead_code, reason = "The tests use only some of the helpers.")]
mod helpers;

#[cfg(test)]
mod tests {
    use super::helpers::Random;
    use super::*;
    use hanabi_engine::{EndCondition, create_shuffled_deck};
    use serde_json::{Value, from_value, json, to_value};
    use std::collections::{BTreeMap, HashSet};

    fn seat(index: usize) -> PlayerIndex {
        PlayerIndex::new(index).unwrap()
    }

    fn action(json: Value) -> PlayerAction {
        from_value(json).unwrap()
    }

    fn json(message: hanabi_engine::Result<ServerMessage>) -> Value {
        serde_json::from_str(&message.unwrap().to_json()).unwrap()
    }

    /// A game that is the same in every run, unlike those of `start`.
    fn fixed_save(variant: &str, players: usize, seed: usize) -> SavedGame {
        SavedGame {
            variant: variant.into(),
            time_control: None,
            player_names: (0..players).map(|i| format!("P{i}")).collect(),
            deck: create_shuffled_deck(curated_variant(variant).unwrap(), &seed.to_string()),
            moves: vec![],
        }
    }

    /// The game after a random legal move. It is mostly a sensible one, unless they are careless.
    fn random_move(game: &GameSession, random: &mut Random, careless: u64) -> GameSession {
        let state = &game.state;
        let player = state.active_player_index;
        let mut actions = vec![];
        for order in &state.players[player].hand {
            actions.push(json!({ "type": "play", "order": order }));
            actions.push(json!({ "type": "discard", "order": order }));
        }
        let variant = state.options.variant().unwrap();
        let colors = (0..variant.clue_colors.len()).map(|i| json!({ "type": "color", "color": i }));
        let ranks = variant.clue_ranks.iter();
        let ranks = ranks.map(|rank| json!({ "type": "rank", "rank": rank }));
        for clue in colors.chain(ranks) {
            for to in 0..state.players.len() {
                actions.push(json!({ "type": "clue", "receiverIndex": to, "clue": clue }));
            }
        }
        let actions = actions.into_iter().map(action);
        let nexts = actions.filter_map(|action| game.apply(7, seat(player), action).ok());
        let nexts: Vec<_> = nexts.map(Option::unwrap).collect();
        let (mut good, mut safe) = (vec![], vec![]);
        if !random.chance(careless) {
            for next in &nexts {
                if next.state.score > state.score {
                    good.push(next);
                } else if (next.state.strikes, next.state.max_score)
                    == (state.strikes, state.max_score)
                {
                    safe.push(next);
                }
            }
        }
        let choices = [good, safe, nexts.iter().collect()];
        let choices = choices.iter().find(|choices| !choices.is_empty()).unwrap();
        (*random.pick(choices).unwrap()).clone()
    }

    fn keys(json: &Value) -> Vec<&str> {
        let mut keys: Vec<_> = json.as_object().unwrap().keys().collect();
        keys.sort();
        keys.into_iter().map(String::as_str).collect()
    }

    /// Checks what each player would be sent now, and on most turns skips the slower full view.
    fn check_views(game: &GameSession) {
        for player in 0..game.state.players.len() {
            let last_move = json(game.last_move(seat(player)));
            assert_eq!(keys(&last_move), ["events", "type"]);
            let new = last_move["events"].as_array().unwrap();
            check_events(game, player, new);
            if game.state.turn % 5 == 0 || game.status() == Status::Finished {
                let view = json(game.view(seat(player)));
                let start_keys = ["events", "game", "players", "seat", "type", "variant"];
                assert_eq!(keys(&view), start_keys);
                assert_eq!(view["seat"], player);
                let all = view["events"].as_array().unwrap();
                assert!(all.ends_with(new));
                check_events(game, player, all);
            }
        }
    }

    /// A player's own draws must have no identity, even once played. Nor may anything about a card
    /// in their hand. Everyone else's draws must have the right one.
    fn check_events(game: &GameSession, player: usize, events: &[Value]) {
        for event in events {
            let Some(order) = event["order"].as_u64() else {
                continue;
            };
            let card = &game.state.deck[usize::try_from(order).unwrap()];
            let draw = event["type"] == "draw";
            let in_hand = game.state.players[player].hand.contains(&card.order);
            if in_hand || (draw && event["playerIndex"] == player) {
                assert_eq!(keys(event), ["order", "playerIndex", "type"]);
            } else if draw {
                let identity = json!({ "suitIndex": card.suit_index, "rank": card.rank });
                assert_eq!(event["identity"], identity);
            }
        }
    }

    #[test]
    fn full_games_reach_every_ending_and_hide_own_cards() {
        let mut endings = BTreeMap::new();
        for (index, recipe) in CURATED.iter().enumerate() {
            let careless = [0, 5, 60][index % 3];
            let mut random = Random(index as u64 + 1);
            let save = fixed_save(recipe, 2 + index % 4, index);
            let mut game = GameSession::rebuild(7, save).ok().unwrap();
            check_views(&game);
            while game.status() == Status::Playing {
                let next = random_move(&game, &mut random, careless);
                assert_eq!(next.events_before, game.state.events.len());
                game = next;
                check_views(&game);
            }

            let state = &game.state;
            let last_events = json(game.last_move(seat(0)))["events"].clone();
            let events = last_events.as_array().unwrap();
            let over = events.iter().find(|event| event["type"] == "gameOver");
            let condition = state.end.unwrap().condition;
            assert_eq!(over.unwrap()["endCondition"], to_value(condition).unwrap());
            let variant = state.options.variant().unwrap();
            let ending = match condition {
                EndCondition::Strikeout => {
                    assert_eq!((state.strikes, state.score), (3, 0));
                    "three strikes"
                }
                EndCondition::Normal if state.score == variant.max_score => "perfect score",
                EndCondition::Normal if Some(state.turn) == state.end_turn => "deck ran out",
                EndCondition::Normal => "no more points possible",
                other => panic!("{recipe}: {other:?}"),
            };
            *endings.entry(ending).or_insert(0) += 1;

            // Nobody can move after the end.
            let player = seat(state.active_player_index);
            let order = state.players[player.index()].hand[0];
            let play = action(json!({ "type": "play", "order": order }));
            assert_eq!(
                game.apply(7, player, play).err(),
                Some(ErrorCode::IllegalMove)
            );

            let save = serde_json::to_string(game.saved()).unwrap();
            let rebuilt = GameSession::rebuild(7, serde_json::from_str(&save).unwrap());
            let rebuilt = rebuilt.ok().unwrap();
            assert!(rebuilt.state == game.state, "{recipe}");
            assert_eq!(rebuilt.events_before, game.events_before);
        }
        println!("{endings:?}");
        assert_eq!(endings.len(), 4, "{endings:?}");
    }

    #[test]
    fn refused_moves_change_nothing() {
        let save = fixed_save("r-y-g-b-p", 2, 0);
        let game = GameSession::rebuild(7, save).ok().unwrap();
        let play = |order| action(json!({ "type": "play", "order": order }));
        let clue = |to, rank| {
            let clue = json!({ "type": "rank", "rank": rank });
            action(json!({ "type": "clue", "receiverIndex": to, "clue": clue }))
        };
        let before = game.clone();
        for (seat_index, action, error) in [
            (1, play(5), ErrorCode::NotYourTurn),
            (4, play(0), ErrorCode::NotYourTurn),
            (0, play(5), ErrorCode::IllegalMove), // The other player's card.
            (0, play(49), ErrorCode::IllegalMove), // Still in the deck.
            (0, clue(0, 1), ErrorCode::IllegalMove), // To themselves.
            (0, clue(4, 1), ErrorCode::IllegalMove), // To nobody.
            // With all 8 clues left.
            (
                0,
                action(json!({ "type": "discard", "order": 0 })),
                ErrorCode::IllegalMove,
            ),
        ] {
            assert_eq!(game.apply(7, seat(seat_index), action).err(), Some(error));
        }
        // A legal move, but for the game before or after this one.
        for number in [6, 8] {
            assert!(matches!(game.apply(number, seat(0), play(0)), Ok(None)));
        }
        // An accepted move doesn't change this game either, in case saving it fails.
        let next = game.apply(7, seat(0), play(0)).ok().flatten().unwrap();
        assert_eq!((next.saved.moves.len(), next.state.turn), (1, 1));
        assert!(game.state == before.state);
        assert_eq!(
            to_value(game.saved()).unwrap(),
            to_value(before.saved()).unwrap()
        );
        assert!(game.view(seat(2)).is_err() && game.last_move(seat(2)).is_err());
    }

    #[test]
    fn damaged_saves_are_errors() {
        let mut game = GameSession::rebuild(7, fixed_save("r-y-g-b-p", 2, 0))
            .ok()
            .unwrap();
        let mut random = Random(1);
        while game.status() == Status::Playing {
            game = random_move(&game, &mut random, 60);
        }
        let damages: [fn(&mut SavedGame); 11] = [
            |save| save.variant = "r-y".into(), // A real variant, but not a curated one.
            |save| save.variant = "?".into(),
            |save| save.player_names[0] = String::new(),
            |save| save.player_names.truncate(1),
            |save| save.player_names = vec!["A".into(); 6],
            |save| save.deck.clear(),
            |save| save.deck.truncate(49),
            |save| save.deck[0].suit_index = 99,
            |save| {
                save.deck[0] = save
                    .deck
                    .iter()
                    .copied()
                    .find(|c| *c != save.deck[0])
                    .unwrap()
            },
            |save| save.moves.push(save.moves[0].clone()), // After the end.
            |save| {
                let play = json!({ "type": "play", "order": 49 });
                save.moves[0] = SavedMove::Action(from_value(play).unwrap(), None);
            },
        ];
        for (index, damage) in damages.iter().enumerate() {
            let mut save = game.saved().clone();
            damage(&mut save);
            let result = GameSession::rebuild(7, save);
            assert!(matches!(result, Err(Error::Damaged)), "damage {index}");
        }
    }

    #[test]
    fn start_deals_every_curated_variant() {
        let recipe = |text: &str| Recipe::try_from(text.to_owned()).ok().unwrap();
        let names = |count| vec![Name::try_from("A".to_owned()).unwrap(); count];
        assert_eq!(CURATED.len(), 62);
        let mut decks = HashSet::new();
        for text in CURATED.iter() {
            for players in 2..=5 {
                let game = GameSession::start(3, &recipe(text), &names(players))
                    .ok()
                    .unwrap();
                assert_eq!(game.status(), Status::Playing);
                assert_eq!(json(game.view(seat(0)))["game"], 3);
                assert_eq!(game.state.seed, None);
                let deck = to_value(&game.saved.deck).unwrap().to_string();
                assert!(decks.insert(deck), "{text}: the same deck again");
            }
        }
        let error = |text, players| GameSession::start(3, &recipe(text), &names(players)).err();
        assert_eq!(error("r-y-g-b-p", 1), Some(ErrorCode::NotEnoughPlayers));
        assert_eq!(error("r-y", 2), Some(ErrorCode::UnknownVariant));
    }

    /// The engine can only shuffle in 2^31 - 1 ways, so about 9 of 200,000 would be repeats.
    #[test]
    fn shuffles_do_not_come_from_an_engine_seed() {
        let mut seen = HashSet::new();
        for _ in 0..200_000 {
            let mut cards: [u8; 50] = std::array::from_fn(|i| i as u8);
            shuffle(&mut cards);
            assert!(seen.insert(cards), "the same shuffle came twice");
        }
    }

    #[test]
    fn every_order_is_equally_likely() {
        let mut counts = BTreeMap::new();
        for _ in 0..6000 {
            let mut items = [0, 1, 2];
            shuffle(&mut items);
            *counts.entry(items).or_insert(0) += 1;
        }
        // 1000 each, give or take 7 standard deviations.
        assert_eq!(counts.len(), 6);
        assert!(
            counts.values().all(|count| (800..1200).contains(count)),
            "{counts:?}"
        );
    }
}
