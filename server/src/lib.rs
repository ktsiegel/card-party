pub mod feedback;
pub mod game_session;
pub mod http;
pub mod join_limiter;
pub mod limits;
pub mod live;
pub mod messages;
pub mod rooms;
pub mod saved_games;
pub mod site;
pub mod socket;
pub mod variants;

#[cfg(test)]
mod tests {
    use hanabi_engine::{GameSetup, Interpretation, Options, create_game};

    #[test]
    fn the_engine_deals_a_game() {
        let game = create_game(GameSetup {
            options: Options::default(),
            player_names: vec!["A".into(), "B".into()],
            seed: Some("test".into()),
            deck: None,
            interpretation: Interpretation::Live,
        })
        .unwrap();

        assert_eq!(game.deck.len(), 50);
        assert!(game.players.iter().all(|player| player.hand.len() == 5));
    }
}
