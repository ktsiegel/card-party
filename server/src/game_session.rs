//! Runs one game: starts it, applies moves, and makes the messages that show it to each player and to
//! those who watch.
//!
//! `apply` saves a move before the game changes, so a move that can't be saved never happened:
//!
//! ```ignore
//! game.apply(seat, action, now, |saved| store.save(code, saved, now))?;
//! // Send everyone `game.last_move(place)`.
//! ```
//!
//! What the caller, `live`, takes care of:
//! - It holds the lock from the check of the game's number until `apply` returns. A restart saves its
//!   new game under the same lock, or the old game's save could replace the new one's.
//! - `apply` is never cancelled halfway: it runs inside one `spawn_blocking`.
//! - It saves what `saved` returns for a new game before showing it to anyone.
//! - It calls `keep_time` whenever someone comes or goes.
//! - `apply` answers a failed save with `ServerError` only, so `save` logs the reason.
//!
//! The room numbers its games, and ignores a move for any but the current one. Seat 0 always starts,
//! so the room must put the players in a random order first.

use crate::messages::{ErrorCode, GameStart, Place, PlayerEvents, ServerMessage};
use crate::rooms::NewGame;
use crate::saved_games::{Error, SavedGame, SavedMove, Status, TokenHash};
use crate::variants::CuratedVariant;
use hanabi_engine::{
    DeckCard, EngineState, GameSetup, Interpretation, Options, apply_action, create_deck,
    create_game, custom_deck_cards,
};
use hanabi_protocol::{MIN_PLAYERS, PlayerAction, PlayerIndex};
use std::time::{Duration, Instant};

/// A game in progress or finished. It has no `Debug`, because it holds every card, and no `Clone`,
/// so that two moves can't start from the same state.
pub struct GameSession {
    saved: SavedGame,
    state: EngineState,
    /// How many events came before the last move.
    events_before: usize,
    clock: Clock,
}

/// Times the current turn. It stands still at first, and while nobody is connected. A turn starts again
/// from 0 when the server restarts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Clock {
    /// Until it last stood still.
    before: Duration,
    running_since: Option<Instant>,
}

impl Clock {
    fn read(&self, now: Instant) -> Duration {
        let running = self.running_since.map(|since| now.duration_since(since));
        self.before + running.unwrap_or_default()
    }
}

impl GameSession {
    /// Deals a new game to these players, in seat order.
    pub fn start(new: NewGame) -> Result<Self, ErrorCode> {
        let NewGame {
            variant,
            setting,
            seats,
        } = new;
        if seats.len() < MIN_PLAYERS {
            return Err(ErrorCode::NotEnoughPlayers);
        }
        let times = vec![0; seats.len()];
        let saved = SavedGame {
            variant: variant.engine_variant().recipe.clone(),
            setting,
            time_control: None,
            seats,
            deck: new_deck(variant).map_err(|_| ErrorCode::ServerError)?,
            moves: vec![],
            times,
        };
        Self::rebuild(saved).map_err(|_| ErrorCode::ServerError)
    }

    /// Replays a saved game. Fails with `Error::Damaged` if `start` and `apply` can't have made it.
    pub fn rebuild(saved: SavedGame) -> Result<Self, Error> {
        Self::replay(saved).ok_or(Error::Damaged)
    }

    /// The engine's errors are dropped, because they can quote the save.
    fn replay(mut saved: SavedGame) -> Option<Self> {
        if saved.times.is_empty() {
            saved.times = vec![0; saved.seats.len()];
        }
        let variant = CuratedVariant::find(&saved.variant)?.engine_variant();
        if saved.time_control.is_some()
            || saved.times.len() != saved.seats.len()
            || custom_deck_cards(variant, saved.deck.iter().copied()).is_some()
        {
            return None;
        }
        let names = saved.seats.iter().map(|seat| seat.name.as_str().into());
        let mut state = create_game(GameSetup {
            options: Options {
                num_players: saved.seats.len(),
                variant_id: variant.id,
                time_control: None,
            },
            player_names: names.collect(),
            seed: None,
            deck: Some(saved.deck.clone()),
            interpretation: Interpretation::Live,
        })
        .ok()?;
        let mut events_before = state.events.len();
        for saved_move in &saved.moves {
            let SavedMove::Action(action, None) = saved_move else {
                return None; // We have no limits on time, and no votes to end a game.
            };
            events_before = state.events.len();
            let player = state.active_player_index;
            apply_action(&mut state, player, action, None).ok()?;
        }
        Some(Self {
            saved,
            state,
            events_before,
            clock: Clock::default(),
        })
    }

    /// Lets the clock run while someone is connected.
    pub fn keep_time(&mut self, connected: bool, now: Instant) {
        if connected != self.clock.running_since.is_some() {
            self.clock = Clock {
                before: self.clock.read(now),
                running_since: connected.then_some(now),
            };
        }
    }

    /// How long everyone has waited for the current player, as far as the clock knows.
    pub fn waited(&self, now: Instant) -> Duration {
        self.clock.read(now)
    }

    /// Makes this player's move, once `save` has saved the game as it is after it. If the move is
    /// refused or `save` fails, the game stays as it was.
    pub fn apply(
        &mut self,
        seat: PlayerIndex,
        action: PlayerAction,
        now: Instant,
        save: impl FnOnce(&SavedGame) -> Result<(), Error>,
    ) -> Result<(), ErrorCode> {
        if self.state.end.is_none() && seat.index() != self.state.active_player_index {
            return Err(ErrorCode::NotYourTurn);
        }
        let mut next = Self {
            saved: self.saved.clone(),
            state: self.state.clone(),
            events_before: self.state.events.len(),
            clock: Clock {
                before: Duration::ZERO,
                running_since: self.clock.running_since.map(|_| now),
            },
        };
        apply_action(&mut next.state, seat.index(), &action, None)
            .map_err(|_| ErrorCode::IllegalMove)?;
        next.saved.moves.push(SavedMove::Action(action, None));
        next.saved.times[seat.index()] += milliseconds(self.clock.read(now));
        save(&next.saved).map_err(|_| ErrorCode::ServerError)?;
        *self = next;
        Ok(())
    }

    /// Gives a seat a new token, once `save` has saved the game with it. If `save` fails, the old one
    /// still counts.
    pub fn change_token(
        &mut self,
        seat: PlayerIndex,
        token: TokenHash,
        save: impl FnOnce(&SavedGame) -> Result<(), Error>,
    ) -> Result<(), ErrorCode> {
        let mut saved = self.saved.clone();
        let changed = saved.seats.get_mut(seat.index());
        changed.ok_or(ErrorCode::ServerError)?.token = token;
        save(&saved).map_err(|_| ErrorCode::ServerError)?;
        self.saved = saved;
        Ok(())
    }

    /// `gameStarted`: everything that someone in this place may see of the game so far. `number` is the
    /// room's number for this game. Fails if the game has no such seat.
    pub fn view(
        &self,
        place: impl Into<Place>,
        number: u32,
    ) -> hanabi_engine::Result<ServerMessage> {
        let start = GameStart::for_place(&self.state, place.into(), number)?;
        Ok(ServerMessage::GameStarted(start))
    }

    /// `gameEvents`: what someone in this place may see of the last move. Fails if the game has no such seat.
    pub fn last_move(&self, place: impl Into<Place>) -> hanabi_engine::Result<ServerMessage> {
        let events = PlayerEvents::for_place(&self.state, place.into(), self.events_before)?;
        Ok(ServerMessage::GameEvents { events })
    }

    /// `turnTimes`: how long it has been each player's turn so far.
    pub fn turn_times(&self, now: Instant) -> ServerMessage {
        let mut times = self.saved.times.clone();
        if let Some(current) = self.current() {
            times[current.index()] += milliseconds(self.clock.read(now));
        }
        let times = times.into_iter().map(|time| time.try_into());
        ServerMessage::TurnTimes {
            times: times.map(|time| time.unwrap_or(u32::MAX)).collect(),
        }
    }

    /// What to save. It reveals every card.
    pub fn saved(&self) -> &SavedGame {
        &self.saved
    }

    /// Whose turn it is, unless the game is over.
    pub fn current(&self) -> Option<PlayerIndex> {
        let playing = self.state.end.is_none();
        playing.then(|| PlayerIndex::new(self.state.active_player_index))?
    }

    pub fn status(&self) -> Status {
        match self.state.end {
            None => Status::Playing,
            Some(_) => Status::Finished,
        }
    }
}

fn milliseconds(time: Duration) -> u64 {
    time.as_millis().try_into().unwrap_or(u64::MAX)
}

/// The variant's cards in an order that nobody can predict: each gets a secure random number, and
/// they are sorted by it. Never use the engine's own shuffle instead: see `SavedGame::deck`.
fn new_deck(variant: CuratedVariant) -> Result<Vec<DeckCard>, getrandom::Error> {
    let cards = create_deck(variant.engine_variant()).into_iter();
    let numbered = cards.map(|card| Ok((getrandom::u64()?, card)));
    let mut numbered = numbered.collect::<Result<Vec<_>, _>>()?;
    numbered.sort_by_key(|(number, _)| *number);
    Ok(numbered.into_iter().map(|(_, card)| card).collect())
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
    use crate::messages::{Avatar, Name, SeatToken, Setting};
    use crate::saved_games::{SavedSeat, TokenHash};
    use crate::variants::RECIPES;
    use hanabi_engine::{CompletionTiming, EndCondition, create_shuffled_deck};
    use serde_json::{Value, from_value, json, to_value};
    use std::collections::{BTreeMap, HashSet};

    fn seat(index: usize) -> PlayerIndex {
        PlayerIndex::new(index).unwrap()
    }

    fn action(json: Value) -> PlayerAction {
        from_value(json).unwrap()
    }

    fn find(recipe: &str) -> CuratedVariant {
        CuratedVariant::find(recipe).unwrap()
    }

    fn json(message: hanabi_engine::Result<ServerMessage>) -> Value {
        serde_json::from_str(&message.unwrap().to_json()).unwrap()
    }

    fn seats(count: usize) -> Vec<SavedSeat> {
        let seat = |i| SavedSeat {
            name: Name::try_from(format!("P{i}")).unwrap(),
            avatar: Avatar::Fox,
            hat: None,
            token: TokenHash::new(&SeatToken::try_from(format!("{i:032x}")).unwrap()),
            chosen: false,
        };
        (0..count).map(seat).collect()
    }

    fn new_game(variant: &str, players: usize) -> NewGame {
        NewGame {
            variant: find(variant),
            setting: Setting::default(),
            seats: seats(players),
        }
    }

    /// A game that is the same in every run, unlike those of `start`.
    fn fixed_save(variant: &str, players: usize, seed: usize) -> SavedGame {
        SavedGame {
            variant: variant.into(),
            setting: Setting::default(),
            time_control: None,
            seats: seats(players),
            deck: create_shuffled_deck(find(variant).engine_variant(), &seed.to_string()),
            moves: vec![],
            times: vec![0; players],
        }
    }

    fn copy(game: &GameSession) -> GameSession {
        GameSession {
            saved: game.saved.clone(),
            state: game.state.clone(),
            events_before: game.events_before,
            clock: game.clock,
        }
    }

    /// The game after a move that is saved.
    fn after(
        game: &GameSession,
        seat: PlayerIndex,
        action: PlayerAction,
    ) -> Result<GameSession, ErrorCode> {
        let mut next = copy(game);
        next.apply(seat, action, Instant::now(), |_| Ok(()))
            .map(|()| next)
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
        let nexts = actions.filter_map(|action| after(game, seat(player), action).ok());
        let nexts: Vec<_> = nexts.collect();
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
        copy(random.pick(choices).unwrap())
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
                let view = json(game.view(seat(player), 7));
                let start_keys = ["events", "game", "players", "seat", "type", "variant"];
                assert_eq!(keys(&view), start_keys);
                assert_eq!(view["seat"], player);
                assert_eq!(view["game"], 7);
                let all = view["events"].as_array().unwrap();
                assert!(all.ends_with(new));
                check_events(game, player, all);
            }
        }
    }

    /// A player's own draws must have no identity, even once played. Nor may anything about a card
    /// in their hand. Everyone else's draws must have the right one. In "Throw It in a Hole", nobody
    /// may learn what was played, or whether it worked.
    fn check_events(game: &GameSession, player: usize, events: &[Value]) {
        let in_a_hole = game.saved.variant.ends_with("t_hole");
        for event in events {
            let Some(order) = event["order"].as_u64() else {
                continue;
            };
            let card = &game.state.deck[usize::try_from(order).unwrap()];
            let draw = event["type"] == "draw";
            let in_hand = game.state.players[player].hand.contains(&card.order);
            let hidden_play = in_a_hole && event["type"] == "play";
            assert!(!in_a_hole || event["type"] != "misplay", "{event}");
            if in_hand || hidden_play || (draw && event["playerIndex"] == player) {
                assert_eq!(keys(event), ["order", "playerIndex", "type"]);
            } else if draw {
                let identity = json!({ "suitIndex": card.suit_index, "rank": card.rank });
                assert_eq!(event["identity"], identity);
            }
        }
    }

    /// Two games that differ only in what a variant hides must look the same to a player. In each,
    /// seat 0 makes the first move, and one card that the player can't see is another one.
    #[test]
    fn games_that_differ_only_in_what_is_hidden_look_the_same() {
        let clue = |clue: Value| json!({ "type": "clue", "receiverIndex": 1, "clue": clue });
        let color = |color: usize| clue(json!({ "type": "color", "color": color }));
        let rank = |rank: usize| clue(json!({ "type": "rank", "rank": rank }));
        let play = || json!({ "type": "play", "order": 0 });
        // The recipe, who looks, the card that differs, and what it and the move are in each game.
        let cases = [
            ("r-y-g-b-p-t_hole", 0, 0, (0, 1, play()), (1, 4, play())),
            ("r-y-g-b-p_duck", 1, 5, (0, 1, color(0)), (3, 4, rank(4))),
            ("r-y-g-b-p_cowpig", 1, 5, (0, 1, color(0)), (3, 1, color(3))),
            ("r-y-g-b-p_cowpig", 1, 5, (0, 1, rank(1)), (0, 4, rank(4))),
        ];
        for (recipe, player, order, one, other) in cases {
            let [one, other] = [one, other].map(|(suit, rank, first)| {
                let mut save = fixed_save(recipe, 2, 1);
                let deck = &mut save.deck;
                // From where nobody has drawn yet.
                let rest = 20..deck.len();
                // Neither the suit nor the rank is anywhere else in the player's hand.
                for own in player * 5..player * 5 + 5 {
                    let harmless = |card: &DeckCard| {
                        ![0, 3].contains(&card.suit_index) && ![1, 4].contains(&card.rank)
                    };
                    let from = rest.clone().find(|&i| harmless(&deck[i]));
                    deck.swap(own, from.unwrap());
                }
                let from = rest
                    .clone()
                    .find(|&i| (deck[i].suit_index, deck[i].rank) == (suit, rank))
                    .unwrap();
                deck.swap(order, from);
                let game = GameSession::rebuild(save).ok().unwrap();
                after(&game, seat(0), action(first)).ok().unwrap()
            });
            assert!(one.state.deck[order] != other.state.deck[order]);
            if recipe.ends_with("hole") {
                assert_eq!((one.state.strikes, other.state.strikes), (0, 1));
                // The teammate saw the card, but isn't told either what became of it.
                assert_eq!(json(one.last_move(seat(1))), json(other.last_move(seat(1))));
            }
            let seen = |game: &GameSession| json(game.view(seat(player), 7));
            assert_eq!(seen(&one), seen(&other), "{recipe}");
            assert_eq!(
                json(one.last_move(seat(player))),
                json(other.last_move(seat(player)))
            );
        }
    }

    fn assert_same(a: &GameSession, b: &GameSession) {
        assert!(a.state == b.state);
        assert_eq!((a.events_before, a.clock), (b.events_before, b.clock));
        assert_eq!(to_value(&a.saved).unwrap(), to_value(&b.saved).unwrap());
    }

    #[test]
    fn full_games_reach_every_ending_and_hide_own_cards() {
        let mut endings = BTreeMap::new();
        for (index, recipe) in RECIPES.iter().enumerate() {
            // "Throw It in a Hole" needs mistakes, as it must hide them.
            let hole = recipe.ends_with("t_hole");
            let careless = if hole { 60 } else { [0, 5, 60][index % 3] };
            let mut random = Random(index as u64 + 1);
            let save = fixed_save(recipe, 2 + index % 4, index);
            let mut game = GameSession::rebuild(save).ok().unwrap();
            check_views(&game);
            while game.status() == Status::Playing {
                let next = random_move(&game, &mut random, careless);
                assert_eq!(next.events_before, game.state.events.len());
                game = next;
                check_views(&game);
            }

            let state = &game.state;
            assert!(!hole || state.strikes > 0);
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
                after(&game, player, play).err(),
                Some(ErrorCode::IllegalMove)
            );

            let save = serde_json::to_string(game.saved()).unwrap();
            let rebuilt = GameSession::rebuild(serde_json::from_str(&save).unwrap());
            let rebuilt = rebuilt.ok().unwrap();
            assert_same(&rebuilt, &game);
        }
        println!("{endings:?}");
        assert_eq!(endings.len(), 4, "{endings:?}");
    }

    #[test]
    fn refused_moves_change_nothing() {
        let save = fixed_save("r-y-g-b-p", 2, 0);
        let mut game = GameSession::rebuild(save).ok().unwrap();
        let before = copy(&game);
        let play = |order| action(json!({ "type": "play", "order": order }));
        let clue = |to, rank| {
            let clue = json!({ "type": "rank", "rank": rank });
            action(json!({ "type": "clue", "receiverIndex": to, "clue": clue }))
        };
        let discard = action(json!({ "type": "discard", "order": 0 }));
        for (seat_index, action, error) in [
            (1, play(5), ErrorCode::NotYourTurn),
            (4, play(0), ErrorCode::NotYourTurn),
            (0, play(5), ErrorCode::IllegalMove), // The other player's card.
            (0, play(49), ErrorCode::IllegalMove), // Still in the deck.
            (0, clue(0, 1), ErrorCode::IllegalMove), // To themselves.
            (0, clue(4, 1), ErrorCode::IllegalMove), // To nobody.
            (0, discard, ErrorCode::IllegalMove), // With all 8 clues left.
        ] {
            let result = game.apply(seat(seat_index), action, Instant::now(), |_| {
                panic!("saved")
            });
            assert_eq!(result, Err(error));
            assert_same(&game, &before);
        }
        assert!(game.view(seat(2), 7).is_err() && game.last_move(seat(2)).is_err());
    }

    #[test]
    fn a_move_counts_only_once_saved() {
        let mut game = GameSession::rebuild(fixed_save("r-y-g-b-p", 2, 0))
            .ok()
            .unwrap();
        let before = copy(&game);
        let play = |order| action(json!({ "type": "play", "order": order }));
        let now = Instant::now();
        let failed = game.apply(seat(0), play(0), now, |_| Err(Error::Damaged));
        assert_eq!(failed, Err(ErrorCode::ServerError));
        assert_same(&game, &before);

        // It is still their turn, and they can choose another card.
        let mut saves = vec![];
        let mut save = |saved: &SavedGame| {
            saves.push(to_value(saved).unwrap());
            Ok(())
        };
        assert_eq!(game.apply(seat(0), play(1), now, &mut save), Ok(()));
        // The same player can't also play the first card.
        let again = game.apply(seat(0), play(0), now, &mut save);
        assert_eq!(again, Err(ErrorCode::NotYourTurn));
        assert_eq!(saves, [to_value(game.saved()).unwrap()]);
        assert_same(&game, &after(&before, seat(0), play(1)).ok().unwrap());
    }

    #[test]
    fn each_turn_counts_for_its_player_while_someone_is_connected() {
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let times =
            |game: &GameSession, seconds| json(Ok(game.turn_times(at(seconds))))["times"].clone();
        let play = |order| action(json!({ "type": "play", "order": order }));
        let mut save = fixed_save("r-y-g-b-p", 2, 0);
        save.times.clear(); // As in a save from before turns were timed.
        let mut game = GameSession::rebuild(save).ok().unwrap();
        assert_eq!(times(&game, 5), json!([0, 0]), "nobody has come yet");
        game.keep_time(true, at(10));
        game.keep_time(true, at(12)); // Another player.
        assert_eq!(times(&game, 14), json!([4000, 0]));
        let failed = game.apply(seat(0), play(0), at(15), |_| Err(Error::Damaged));
        assert_eq!(failed, Err(ErrorCode::ServerError));
        game.apply(seat(0), play(0), at(20), |_| Ok(())).unwrap();
        assert_eq!(times(&game, 23), json!([10_000, 3000]));
        assert_eq!(game.waited(at(23)), Duration::from_secs(3));
        // Everyone is away for a while.
        game.keep_time(false, at(25));
        assert_eq!(times(&game, 1000), json!([10_000, 5000]));
        game.keep_time(true, at(1000));
        assert_eq!(times(&game, 1001), json!([10_000, 6000]));
        game.apply(seat(1), play(5), at(1002), |_| Ok(())).unwrap();
        assert_eq!(game.saved().times, [10_000, 7000]);

        // The save has all turns but the current one.
        let mut game = GameSession::rebuild(game.saved().clone()).ok().unwrap();
        assert_eq!(times(&game, 2000), json!([10_000, 7000]));
        game.keep_time(true, at(2000));
        while game.status() == Status::Playing {
            let player = game.current().unwrap();
            let order = game.state.players[player.index()].hand[0];
            game.apply(player, play(order), at(2000), |_| Ok(()))
                .unwrap();
        }
        assert_eq!(
            times(&game, 3000),
            json!([10_000, 7000]),
            "the game is over"
        );
    }

    #[test]
    fn damaged_saves_are_errors() {
        let mut game = GameSession::rebuild(fixed_save("r-y-g-b-p", 2, 0))
            .ok()
            .unwrap();
        let mut random = Random(1);
        while game.status() == Status::Playing {
            game = random_move(&game, &mut random, 60);
        }
        let damages: [fn(&mut SavedGame); 14] = [
            |save| save.times.truncate(1),
            |save| save.variant = "r-y".into(), // A real variant, but not a curated one.
            |save| save.variant = "?".into(),
            |save| save.seats.truncate(1),
            |save| save.seats = seats(6),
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
            // The engine would accept the rest, but nothing here makes them.
            |save| {
                save.time_control =
                    from_value(json!({ "baseSeconds": 60, "perTurnSeconds": 5 })).unwrap()
            },
            |save| {
                let SavedMove::Action(_, timing) = &mut save.moves[0] else {
                    panic!()
                };
                *timing = CompletionTiming::new(&[1, 1], 2).ok();
            },
            |save| {
                let end =
                    json!({ "actorIndex": 0, "condition": "terminatedByVote", "votes": [0, 1] });
                *save.moves.last_mut().unwrap() =
                    SavedMove::Terminate(from_value(end).unwrap(), None);
            },
        ];
        for (index, damage) in damages.iter().enumerate() {
            let mut save = game.saved().clone();
            damage(&mut save);
            let result = GameSession::rebuild(save);
            assert!(matches!(result, Err(Error::Damaged)), "damage {index}");
        }
    }

    #[test]
    fn start_deals_every_curated_variant() {
        let mut decks = HashSet::new();
        for recipe in RECIPES.iter() {
            for players in 2..=5 {
                let game = GameSession::start(new_game(recipe, players)).ok().unwrap();
                assert_eq!(game.status(), Status::Playing);
                assert_eq!(game.state.seed, None);
                let deck = to_value(&game.saved.deck).unwrap().to_string();
                assert!(decks.insert(deck), "{recipe}: the same deck again");
            }
        }
        let error = GameSession::start(new_game("r-y-g-b-p", 1)).err();
        assert_eq!(error, Some(ErrorCode::NotEnoughPlayers));
    }

    /// The engine can only make 2^31 - 1 decks, so about 5 of 150,000 would be repeats.
    #[test]
    fn decks_are_random_and_do_not_come_from_an_engine_seed() {
        let variant = find("r-y-g-b-p");
        let red_5 = DeckCard {
            suit_index: 0,
            rank: 5,
        };
        let make_decks = || {
            let decks = (0..50_000).map(|_| new_deck(variant).unwrap());
            let summaries = decks.map(|deck| {
                // The first 24 cards, which is enough to tell any two decks apart.
                let start = deck[..24].iter().fold(0, |start: u128, card| {
                    start << 5 | (card.suit_index as u128 * 5 + card.rank as u128 - 1)
                });
                (start, deck.iter().position(|card| *card == red_5).unwrap())
            });
            summaries.collect::<Vec<_>>()
        };
        let decks: Vec<_> = std::thread::scope(|scope| {
            let threads = [(); 3].map(|()| scope.spawn(make_decks));
            threads
                .into_iter()
                .flat_map(|thread| thread.join().unwrap())
                .collect()
        });

        let different: HashSet<_> = decks.iter().map(|(start, _)| start).collect();
        assert_eq!(different.len(), decks.len(), "a deck came twice");
        // The only red 5 is in each of the 50 places 3000 times, give or take 7 standard deviations.
        let mut places = [0; 50];
        decks.iter().for_each(|(_, place)| places[*place] += 1);
        assert!(
            places.iter().all(|count| (2620..3380).contains(count)),
            "{places:?}"
        );
    }

    /// If `start` used the engine's shuffle with a random seed, no other test would notice.
    #[test]
    fn the_engine_shuffle_is_never_used() {
        let code = include_str!("game_session.rs")
            .split("#[cfg(test)]")
            .next()
            .unwrap();
        assert!(code.contains("seed: None,"));
        for name in [
            "create_shuffled_deck",
            "prepare_deck",
            "seed: Some",
            "hanabi_engine::*",
        ] {
            assert!(!code.contains(name), "{name}");
        }
    }
}
