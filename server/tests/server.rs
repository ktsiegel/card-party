//! Runs the real server program, and talks to it over the network.

use hanabi_engine::{
    EndCondition, EngineEvent, EngineState, EventClue, GameSetup, Interpretation, Options,
    PlayerAction, apply_action, create_game, create_shuffled_deck, validate_action, variant_rules,
    wire_event,
};
use hanabi_server::messages::{Avatar, MAX_CLIENT_BYTES, Name, SeatToken, Setting, VERSION};
use hanabi_server::rooms::RESTART_COOLDOWN;
use hanabi_server::saved_games::{SavedGame, SavedGames, SavedSeat, TokenHash};
use hanabi_server::variants::{CuratedVariant, RECIPES};
use helpers::Random;
use serde_json::{Value, from_value, json};
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

// Upstream's own test helpers.
#[path = "../../vendor/hanabi-live/server/engine/tests/support/helpers.rs"]
#[expect(dead_code, reason = "The tests use only some of the helpers.")]
mod helpers;

/// How long to wait for the server, so that a test fails instead of waiting forever.
const LIMIT: Option<Duration> = Some(Duration::from_secs(15));

/// A running server, with a folder of its own that is removed at the end.
struct Server {
    process: Child,
    address: String,
    folder: PathBuf,
    /// Everything that it logged so far.
    log: Arc<Mutex<String>>,
    settings: Vec<(&'static str, &'static str)>,
}

impl Server {
    /// `name` must be different in every test.
    fn start(name: &str) -> Self {
        Self::start_with(name, &[])
    }

    fn start_with(name: &str, settings: &[(&'static str, &'static str)]) -> Self {
        Self::try_start(name, settings, |_| {}).unwrap_or_else(|line| panic!("{line}"))
    }

    /// Starts after `change` has changed the site's folder. If that fails, returns what it logged.
    fn try_start(
        name: &str,
        settings: &[(&'static str, &'static str)],
        change: impl FnOnce(&Path),
    ) -> Result<Self, String> {
        let folder = std::env::temp_dir().join(format!("hanabi-{name}-{}", std::process::id()));
        let site = folder.join("site");
        std::fs::create_dir_all(site.join("assets")).unwrap();
        std::fs::write(site.join("index.html"), "<p>Hanabi</p>").unwrap();
        std::fs::write(site.join("feedback.html"), "<p>Feedback</p>").unwrap();
        std::fs::write(site.join("assets/index-1a2b.js"), "start()").unwrap();
        std::fs::write(site.join("assets/index-3c4d.css"), "p {}").unwrap();
        std::fs::write(folder.join("private.txt"), "private").unwrap();
        change(&site);
        let mut server = Self {
            process: Self::spawn(&folder, settings),
            address: String::new(),
            folder,
            log: Arc::default(),
            settings: settings.to_vec(),
        };
        server.read_log()?;
        Ok(server)
    }

    fn spawn(folder: &Path, settings: &[(&str, &str)]) -> Child {
        Command::new(env!("CARGO_BIN_EXE_hanabi-server"))
            .env("HANABI_ADDRESS", "127.0.0.1:0")
            .env("HANABI_SITE", folder.join("site"))
            .env("HANABI_SAVES", folder.join("games.db"))
            .envs(settings.iter().copied())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap()
    }

    /// Reads the address, or returns why the server didn't start. Keeps reading the log until the
    /// server ends.
    fn read_log(&mut self) -> Result<(), String> {
        let mut lines = BufReader::new(self.process.stderr.take().unwrap()).lines();
        let line = lines.next().unwrap().unwrap();
        let address = line.strip_prefix("Listening on http://").ok_or(&line)?;
        self.address = address.to_owned();
        let log = self.log.clone();
        std::thread::spawn(move || {
            for line in lines.map_while(Result::ok) {
                *log.lock().unwrap() += &(line + "\n");
            }
        });
        Ok(())
    }

    /// Kills the server, as a power cut would, and starts it again with the same saves.
    fn kill_and_restart(&mut self) {
        self.process.kill().unwrap(); // SIGKILL
        self.process.wait().unwrap();
        self.process = Self::spawn(&self.folder, &self.settings);
        self.read_log().unwrap();
    }

    /// The answer to a request for this path, which is sent exactly as it is.
    fn get(&self, path: &str) -> String {
        self.request("GET", path, "", "")
    }

    /// `headers` each end with a line break.
    fn request(&self, method: &str, path: &str, headers: &str, body: &str) -> String {
        let mut connection = TcpStream::connect(&self.address).unwrap();
        connection.set_read_timeout(LIMIT).unwrap();
        let host = &self.address;
        write!(
            connection,
            "{method} {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut answer = String::new();
        connection.read_to_string(&mut answer).unwrap();
        answer
    }

    /// Opens a connection with these headers, or returns the HTTP status that refuses it.
    fn open(&self, headers: &[(&'static str, &str)]) -> Result<Browser, u16> {
        let mut request = format!("ws://{}/socket", self.address)
            .into_client_request()
            .unwrap();
        for (name, value) in headers {
            request.headers_mut().append(*name, value.parse().unwrap());
        }
        let stream = TcpStream::connect(&self.address).unwrap();
        stream.set_read_timeout(LIMIT).unwrap();
        match tungstenite::client(request, stream) {
            Ok((socket, _)) => {
                let mut browser = Browser { socket, alive: 0 };
                let hello = json!({ "type": "hello", "version": VERSION });
                assert_eq!(browser.next(), Some(hello));
                Ok(browser)
            }
            Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(answer))) => {
                Err(answer.status().as_u16())
            }
            Err(error) => panic!("{error}"),
        }
    }

    /// Opens a connection as our own page does.
    fn browser(&self) -> Browser {
        let origin = format!("http://{}", self.address);
        self.open(&[("origin", &origin)]).unwrap()
    }

    /// The only game, as it is saved now.
    fn save(&self) -> SavedGame {
        let store = SavedGames::open(&self.folder.join("games.db")).unwrap();
        let (_, game) = store.all().unwrap().pop().expect("there is a game");
        game.unwrap()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

/// The other end of a connection.
struct Browser {
    socket: WebSocket<TcpStream>,
    /// How many `alive` messages came. The tests get only the others.
    alive: u32,
}

impl Browser {
    fn send(&mut self, message: Value) {
        self.send_text(&message.to_string());
    }

    fn send_text(&mut self, text: &str) {
        self.socket.send(Message::text(text)).unwrap();
    }

    /// The next message, or `None` if the server has ended the connection. It checks the `turnTimes` that
    /// come after what happens in a game, and leaves them out.
    fn next(&mut self) -> Option<Value> {
        let message = self.next_of_all()?;
        if message["type"] == "gameStarted" || message["type"] == "gameEvents" {
            let next = self.next_of_all().expect("the connection is open");
            assert_eq!(next["type"], "turnTimes", "{next}");
            let times = next["times"].as_array().unwrap();
            if let Some(players) = message["players"].as_array() {
                assert_eq!(times.len(), players.len());
            }
        }
        Some(message)
    }

    fn next_of_all(&mut self) -> Option<Value> {
        loop {
            match self.socket.read() {
                Ok(Message::Text(text)) => {
                    let message: Value = serde_json::from_str(&text).unwrap();
                    // `message` doesn't show the order of the fields, or one that came twice.
                    assert!(text.starts_with(r#"{"type":"#), "{text}");
                    assert_eq!(message.to_string().len(), text.len(), "{text}");
                    if message != json!({ "type": "alive" }) {
                        return Some(message);
                    }
                    self.alive += 1;
                    assert!(self.alive < 5, "nothing else came");
                }
                Ok(Message::Ping(data) | Message::Pong(data)) => assert!(data.is_empty()),
                Err(tungstenite::Error::Io(error)) if error.kind() == READ_TIMEOUT => {
                    panic!("no message came")
                }
                Ok(end) => {
                    assert_eq!(end, Message::Close(None));
                    return None;
                }
                Err(_) => return None,
            }
        }
    }

    /// The next message, which must have this type.
    fn expect(&mut self, kind: &str) -> Value {
        let message = self.next().expect("the connection is open");
        assert_eq!(message["type"], kind, "{message}");
        message
    }

    fn expect_error(&mut self, code: &str) {
        assert_eq!(self.expect("error")["code"], code);
    }

    /// Checks that nothing else had been sent to this browser, by asking for an error.
    fn expect_nothing(&mut self) {
        self.send_text("{}");
        self.expect_error("invalidMessage");
    }

    /// Creates or joins a room, and returns its code and the seat's token.
    fn sit(&mut self, message: Value) -> (String, String) {
        self.send(message);
        let joined = self.expect("joined");
        self.expect("room");
        let text = |field: &str| joined[field].as_str().unwrap().to_owned();
        (text("code"), text("token"))
    }
}

/// How Linux and macOS say that nothing came in time.
const READ_TIMEOUT: std::io::ErrorKind = std::io::ErrorKind::WouldBlock;

fn create(name: &str) -> Value {
    json!({ "type": "createRoom", "name": name })
}

fn join(code: &str, name: &str) -> Value {
    json!({ "type": "joinRoom", "code": code, "name": name })
}

fn reconnect(token: &str) -> Value {
    json!({ "type": "reconnect", "token": token })
}

fn play(game: u64, order: usize) -> Value {
    json!({ "type": "move", "game": game, "action": { "type": "play", "order": order } })
}

fn error(code: &str) -> Value {
    json!({ "type": "error", "code": code })
}

/// In place of a seat, for someone who watches.
const WATCHER: usize = 99;

/// A message as it is for someone who watches, if that is who gets it.
fn without_seat(seat: usize, mut message: Value) -> Value {
    if seat == WATCHER {
        message.as_object_mut().unwrap().remove("seat");
    }
    message
}

/// A game that the test also plays by itself, on the deck in the save. So it knows every card, and
/// exactly what each player must be sent: anything more or less fails.
struct Table {
    server: Server,
    code: String,
    /// The room's number for this game.
    number: u32,
    /// As it was dealt.
    save: SavedGame,
    state: EngineState,
    random: Random,
    /// How often, in percent, a move is any legal one instead of a sensible one.
    careless: u64,
    /// These three are by seat. Someone who is away has a browser that hasn't asked for the seat.
    browsers: Vec<Browser>,
    tokens: Vec<String>,
    here: Vec<bool>,
    /// Someone who came later. They stand for `WATCHER`, which is nobody's seat.
    watcher: Option<Browser>,
    /// What happened, of what `HIDING` must test.
    reached: BTreeSet<&'static str>,
}

impl Table {
    /// Starts a game from the lobby.
    fn start(server: Server, names: &[&str]) -> Self {
        let lobby = |seat, count| {
            let player = |name| json!({ "name": name, "connected": true, "holdsSeat": true });
            let players: Vec<_> = names[..count].iter().map(player).collect();
            json!({ "type": "room", "seat": seat, "players": players, "watchers": [], "host": 0, "variant": "r-y-g-b-p", "setting": "nightLake" })
        };
        let mut code = String::new();
        let mut players: Vec<(Browser, String)> = vec![];
        for (seat, name) in names.iter().enumerate() {
            let mut browser = server.browser();
            browser.send(if seat == 0 {
                create(name)
            } else {
                join(&code, name)
            });
            let joined = browser.expect("joined");
            code = joined["code"].as_str().unwrap().into();
            players.push((browser, joined["token"].as_str().unwrap().into()));
            for (other, (browser, _)) in players.iter_mut().enumerate() {
                let mut room = browser.expect("room");
                for player in room["players"].as_array_mut().unwrap() {
                    // It is a random one.
                    assert!(player.as_object_mut().unwrap().remove("avatar").is_some());
                }
                assert_eq!(room, lobby(other, seat + 1));
            }
        }
        players[0].0.send(json!({ "type": "startGame" }));
        Self::deal(server, code, 1, players)
    }

    /// Checks what everyone is sent when a game starts or restarts.
    fn deal(
        server: Server,
        code: String,
        number: u32,
        mut players: Vec<(Browser, String)>,
    ) -> Self {
        // Once this has come, the game is saved.
        let rooms = players
            .iter_mut()
            .map(|(browser, token)| (token.clone(), browser.expect("room")));
        let rooms: Vec<_> = rooms.collect();
        let mut table = Self::new(server, code, number, players);
        table.here.fill(true);
        for (token, room) in rooms {
            let seat = table
                .tokens
                .iter()
                .position(|other| *other == token)
                .unwrap();
            assert_eq!(room, table.room(seat));
            assert_eq!(table.browsers[seat].next(), Some(table.view(seat)));
        }
        table
    }

    /// The game in the save, with these browsers and tokens. Nobody is here yet.
    fn new(server: Server, code: String, number: u32, mut players: Vec<(Browser, String)>) -> Self {
        let save = server.save();
        players.sort_by_key(|(_, token)| {
            let token = TokenHash::new(&SeatToken::try_from(token.clone()).unwrap());
            save.seats.iter().position(|seat| seat.token == token)
        });
        let (browsers, tokens): (Vec<_>, _) = players.into_iter().unzip();
        let variant = CuratedVariant::find(&save.variant).unwrap();
        let names = save.seats.iter().map(|seat| seat.name.as_str().into());
        let state = create_game(GameSetup {
            options: Options {
                num_players: save.seats.len(),
                variant_id: variant.engine_variant().id,
                time_control: None,
            },
            player_names: names.collect(),
            seed: None,
            deck: Some(save.deck.clone()),
            interpretation: Interpretation::Live,
        });
        Self {
            server,
            code,
            number,
            state: state.unwrap(),
            save,
            random: Random(1),
            careless: 0,
            here: vec![false; browsers.len()],
            watcher: None,
            reached: BTreeSet::new(),
            browsers,
            tokens,
        }
    }

    /// `room`, as this player must get it now.
    fn room(&self, seat: usize) -> Value {
        let player = |(seat, here): (&SavedSeat, _)| json!({ "name": seat.name, "avatar": seat.avatar, "connected": here, "holdsSeat": true });
        let players: Vec<_> = self.save.seats.iter().zip(&self.here).map(player).collect();
        let watchers = if self.watcher.is_some() {
            vec![json!({ "name": "Eve" })]
        } else {
            vec![]
        };
        let mut room = without_seat(
            seat,
            json!({ "type": "room", "seat": seat, "players": players, "watchers": watchers, "host": 0, "variant": self.save.variant, "setting": self.save.setting }),
        );
        if seat == WATCHER {
            room["watcher"] = json!(0);
        }
        room
    }

    /// `gameStarted`, as this player must get it now.
    fn view(&self, seat: usize) -> Value {
        let names: Vec<_> = self.save.seats.iter().map(|seat| &seat.name).collect();
        let view = json!({
            "type": "gameStarted",
            "game": self.number,
            "variant": variant_rules(self.state.options.variant().unwrap()).unwrap(),
            "players": names,
            "seat": seat,
            "events": self.events(seat, 0),
        });
        without_seat(seat, view)
    }

    /// What this player may know of the game's events, without the first `skip`. It doesn't use the
    /// engine's own filter, as that is what the server uses.
    ///
    /// A card has the number of its place in the deck, which says nothing about it. Everyone sees
    /// a card when it is drawn, but for the player who draws it. They see it when it leaves their
    /// hand. Someone who watches sees every card. Three variants hide more, also from them:
    /// - "Throw It in a Hole": which card was played, and whether that worked.
    /// - "Duck": the clue, but not the cards that it touches.
    /// - "Cow & Pig": which color or number the clue names, but not which of the two it is.
    fn events(&self, seat: usize, skip: usize) -> Vec<Value> {
        let variant = self.save.variant.as_str();
        let hole = variant == "r-y-g-b-p-t_hole";
        let card = |kind: &str, player: usize, order: usize, shown: bool| {
            let mut event = json!({ "type": kind, "playerIndex": player, "order": order });
            if shown {
                event["identity"] = json!(self.save.deck[order]);
            }
            event
        };
        let event = |event: &EngineEvent| match *event {
            EngineEvent::Draw {
                player_index,
                order,
                ..
            } => card("draw", player_index, order, player_index != seat),
            EngineEvent::Play {
                player_index,
                order,
                ..
            } => card("play", player_index, order, !hole),
            EngineEvent::Discard {
                player_index,
                order,
                failed,
                ..
            } => match (failed, hole) {
                (false, _) => card("discard", player_index, order, true),
                (true, false) => card("misplay", player_index, order, true),
                (true, true) => card("play", player_index, order, false),
            },
            EngineEvent::Clue {
                clue,
                giver,
                target,
                ref list,
            } => {
                let mut event = json!({ "type": "clue", "playerIndex": giver, "receiverIndex": target, "orders": list });
                let EventClue::Full(clue) = clue else {
                    panic!("the test itself doesn't know the clue")
                };
                match variant {
                    "r-y-g-b-p_duck" => {}
                    "r-y-g-b-p_cowpig" => event["clue"] = json!({ "type": clue.clue_type() }),
                    _ => event["clue"] = json!(clue),
                }
                event
            }
            EngineEvent::Turn { .. } | EngineEvent::GameOver { .. } => json!(wire_event(event)),
        };
        self.state.events[skip..].iter().map(event).collect()
    }

    /// Checks that everyone who is here is sent exactly this next.
    fn expect_all(&mut self, message: impl Fn(&Self, usize) -> Value) {
        for seat in 0..self.browsers.len() {
            if self.here[seat] {
                let expected = message(self, seat);
                assert_eq!(self.browsers[seat].next(), Some(expected), "seat {seat}");
            }
        }
        if let Some(mut watcher) = self.watcher.take() {
            let next = watcher.next();
            self.watcher = Some(watcher);
            assert_eq!(next, Some(message(self, WATCHER)), "watching");
        }
    }

    /// Someone comes to watch, and tries to take part.
    fn watch(&mut self) {
        let mut eve = self.server.browser();
        eve.send(join(&self.code, "P0"));
        assert_eq!(eve.next(), Some(error("nameTaken")));
        eve.send(join(&self.code, "Eve"));
        eve.expect("joined");
        assert_eq!(eve.next(), Some(self.view(WATCHER)));
        self.watcher = Some(eve);
        self.expect_all(Self::room);
        let eve = self.watcher.as_mut().unwrap();
        for message in [
            play(self.number.into(), 0),
            json!({ "type": "restart", "game": self.number }),
            json!({ "type": "returnToLobby", "game": self.number }),
            json!({ "type": "avatarAction", "action": "yay" }),
        ] {
            eve.send(message);
            assert_eq!(eve.next(), Some(error("invalidMessage")));
        }
    }

    fn stop_watching(&mut self) {
        if let Some(mut watcher) = self.watcher.take() {
            watcher.send(json!({ "type": "leaveRoom" }));
            self.expect_all(Self::room);
            watcher.expect_nothing();
        }
    }

    fn leave(&mut self, seat: usize) {
        // The new page doesn't ask for the seat yet, so it must be sent nothing.
        self.browsers[seat] = self.server.browser();
        self.here[seat] = false;
        self.expect_all(Self::room);
    }

    fn come_back(&mut self, seat: usize) {
        let (code, token) = (&self.code, &self.tokens[seat]);
        let browser = &mut self.browsers[seat];
        browser.send(reconnect(token));
        let joined = json!({ "type": "joined", "code": code, "token": token });
        assert_eq!(browser.next(), Some(joined));
        self.here[seat] = true;
        assert_eq!(self.browsers[seat].next(), Some(self.view(seat)));
        self.expect_all(Self::room);
        if self.state.strikes > 0 && self.state.end.is_none() {
            self.reached.insert("a return after a failed play");
        }
    }

    fn all_come_back(&mut self) {
        for seat in 0..self.browsers.len() {
            if !self.here[seat] {
                self.come_back(seat);
            }
        }
    }

    /// The player opens the game on a second page, and tries something from the lobby there.
    fn open_elsewhere(&mut self, seat: usize) {
        let new = self.server.browser();
        let mut old = std::mem::replace(&mut self.browsers[seat], new);
        self.come_back(seat);
        assert_eq!(old.next(), Some(error("openedElsewhere")));
        assert_eq!(old.next(), None);
        let browser = &mut self.browsers[seat];
        browser.send(json!({ "type": "chooseAvatar", "avatar": "bear" }));
        assert_eq!(browser.next(), Some(error("gameAlreadyStarted")));

        // This is the same in every game.
        static HEALTH: OnceLock<String> = OnceLock::new();
        let health = self.server.get("/health");
        let lines = health.lines().filter(|line| !line.starts_with("date: "));
        let health = lines.collect::<Vec<_>>().join("\n");
        assert_eq!(HEALTH.get_or_init(|| health.clone()), &health);
    }

    /// Makes a random move, and checks what everyone is told of it.
    fn make_move(&mut self) {
        let seat = self.state.active_player_index;
        let next = (seat + 1) % self.browsers.len();
        if !self.here[seat] {
            self.come_back(seat);
        }
        let (mut legal, refused) = self.moves();
        let send = |browser: &mut Browser, action| {
            browser.send(json!({ "type": "move", "game": self.number, "action": action }));
        };
        // With all 8 clues left, a player can't discard. The answer must not depend on the card.
        let hand = &self.state.players[seat].hand;
        let own = |action: &&PlayerAction| matches!(action, PlayerAction::Discard(card) if hand.contains(&card.order.index()));
        let own: Vec<_> = refused.iter().filter(own).collect();
        let wrong = match self.random.pick(&own) {
            Some(&action) => Some(action),
            None if self.random.chance(10) => self.random.pick(&refused),
            None => None,
        };
        if let Some(action) = wrong {
            send(&mut self.browsers[seat], action);
            assert_eq!(self.browsers[seat].next(), Some(error("illegalMove")));
            if self.here[next] {
                send(&mut self.browsers[next], action);
                assert_eq!(self.browsers[next].next(), Some(error("notYourTurn")));
            }
        }
        if !self.random.chance(self.careless) {
            // Plays a card that fits, or else does no harm, if possible.
            let harm = |after: &EngineState| (after.strikes, -after.max_score);
            let best = legal.iter().map(|(_, after)| (-after.score, harm(after)));
            let best = best.min_by_key(|&(score, harm)| (harm, score)).unwrap();
            legal.retain(|(_, after)| (-after.score, harm(after)) == best);
        }
        let choice = self.random.below(legal.len());
        let (action, after) = legal.swap_remove(choice);
        send(&mut self.browsers[seat], &action);
        let events_before = self.state.events.len();
        self.state = after;
        self.expect_all(|table, seat| json!({ "type": "gameEvents", "events": table.events(seat, events_before) }));
        assert_eq!(
            self.server.save().moves.len(),
            self.state.turn as usize,
            "not saved"
        );
        // They miss the others' moves, and are back on their turn. With 2 to 5 players, everyone
        // leaves sometimes, and so nobody reaches the limit of 50 messages.
        if self.state.turn % 7 == 0 {
            self.leave(seat);
        } else if self.state.turn % 23 == 5 {
            self.open_elsewhere(seat);
        }
    }

    /// Goes on until this turn, or the end.
    fn play_until(&mut self, turn: i32) {
        while self.state.end.is_none() && self.state.turn < turn {
            self.make_move();
        }
    }

    /// The legal moves now, each with the game after it, and others that must be refused.
    fn moves(&self) -> (Vec<(PlayerAction, EngineState)>, Vec<PlayerAction>) {
        let player = self.state.active_player_index;
        let variant = self.state.options.variant().unwrap();
        let cards = 0..self.save.deck.len();
        let cards = cards.flat_map(|order| {
            ["play", "discard"].map(|kind| json!({ "type": kind, "order": order }))
        });
        let colors =
            (0..variant.clue_colors.len()).map(|color| json!({ "type": "color", "color": color }));
        let ranks = variant
            .clue_ranks
            .iter()
            .map(|rank| json!({ "type": "rank", "rank": rank }));
        let clues = colors.chain(ranks).flat_map(|clue| {
            let clue = move |to| json!({ "type": "clue", "receiverIndex": to, "clue": clue });
            (0..self.browsers.len()).map(clue)
        });
        let actions = cards.chain(clues).map(|action| from_value(action).unwrap());
        let (legal, refused): (Vec<PlayerAction>, _) =
            actions.partition(|action| validate_action(&self.state, player, action).is_ok());
        // If only some discards were refused, that would tell the player something about their cards.
        let hand = self.state.players[player].hand.len();
        let count = |kind: fn(&&PlayerAction) -> bool| legal.iter().filter(kind).count();
        assert_eq!(
            count(|action| matches!(action, PlayerAction::Play(_))),
            hand
        );
        assert!([0, hand].contains(&count(|action| matches!(action, PlayerAction::Discard(_)))));
        let legal = legal.into_iter().map(|action| {
            let mut after = self.state.clone();
            apply_action(&mut after, player, &action, None).unwrap();
            (action, after)
        });
        (legal.collect(), refused)
    }

    /// Plays to the end. Then everyone tries another move, leaves and comes back.
    fn finish(&mut self) {
        self.play_until(i32::MAX);
        self.all_come_back();
        for seat in 0..self.browsers.len() {
            let late = play(self.number.into(), self.state.players[seat].hand[0]);
            self.browsers[seat].send(late);
            assert_eq!(self.browsers[seat].next(), Some(error("illegalMove")));
            self.leave(seat);
            self.come_back(seat);
        }
        for browser in self.browsers.iter_mut().chain(&mut self.watcher) {
            browser.expect_nothing();
        }
        assert_eq!(*self.server.log.lock().unwrap(), "");

        for event in &self.state.events {
            self.reached.extend(match event {
                EngineEvent::Play { .. } => Some("a play that worked"),
                EngineEvent::Discard { failed: true, .. } => Some("a failed play"),
                EngineEvent::Discard { .. } => Some("a discard"),
                EngineEvent::GameOver {
                    end_condition: EndCondition::Normal,
                    ..
                } => Some("a normal end"),
                _ => None,
            });
        }
    }

    /// Restarts, and plays some moves. The server deals the new game at random.
    fn restart(mut self) -> Self {
        self.all_come_back();
        self.stop_watching();
        std::thread::sleep(RESTART_COOLDOWN);
        let restart = json!({ "type": "restart", "game": self.number });
        self.browsers[1].send(restart.clone());
        self.expect_all(|_, _| json!({ "type": "restarted", "seat": 1 }));
        let players = self.browsers.into_iter().zip(self.tokens).collect();
        let mut new = Self {
            random: self.random,
            careless: self.careless,
            ..Self::deal(self.server, self.code, self.number + 1, players)
        };
        assert!(new.save.deck != self.save.deck);
        new.browsers[0].send(json!({ "type": "restart", "game": new.number }));
        new.browsers[0].expect_error("tooManyAttempts");
        new.play_until(20);
        new.all_come_back();
        for browser in &mut new.browsers {
            // Late messages for the old game are ignored.
            browser.send(play(self.number.into(), 0));
            browser.send(restart.clone());
            browser.expect_nothing();
        }
        new
    }
}

#[test]
fn serves_the_site_and_nothing_else() {
    let server = Server::start("site");
    for (path, content_type, cache, body) in [
        ("/", "text/html", "no-cache", "<p>Hanabi</p>"),
        ("/feedback", "text/html", "no-cache", "<p>Feedback</p>"),
        (
            "/assets/index-1a2b.js",
            "text/javascript",
            "immutable",
            "start()",
        ),
        ("/assets/index-3c4d.css", "text/css", "immutable", "p {}"),
        ("/health", "text/plain", "", "ok"),
    ] {
        let answer = server.get(path);
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        assert!(
            answer.contains(&format!("content-type: {content_type}")),
            "{answer}"
        );
        assert!(answer.contains(cache), "{answer}");
        assert!(answer.ends_with(&format!("\r\n\r\n{body}")), "{answer}");
    }
    for path in [
        "/private.txt",
        "/../private.txt",
        "/assets/../../private.txt",
        "/%2e%2e/private.txt",
        "//private.txt",
        "/assets",
        "/assets/",
        "/H7KM2X",
    ] {
        assert!(server.get(path).starts_with("HTTP/1.1 404"), "{path}");
    }
}

#[test]
fn code_is_sent_compressed_to_browsers_that_can_read_it() {
    let server = Server::try_start("brotli", &[], |site| {
        std::fs::write(site.join("assets/index-1a2b.js.br"), "squeezed").unwrap();
    })
    .unwrap();
    let path = "/assets/index-1a2b.js";
    for accepted in ["br", "gzip, deflate, br, zstd", "gzip;q=0.5, BR; q=0.8"] {
        let answer = server.request("GET", path, &format!("Accept-Encoding: {accepted}\r\n"), "");
        for part in [
            "content-type: text/javascript",
            "immutable",
            "vary: accept-encoding\r\n",
            "content-encoding: br\r\n",
            "content-security-policy: ",
        ] {
            assert!(answer.contains(part), "{accepted}: {answer}");
        }
        assert!(answer.ends_with("\r\n\r\nsqueezed"), "{accepted}: {answer}");
    }
    for refused in [
        "",
        "Accept-Encoding: gzip, zstd\r\n",
        "Accept-Encoding: br;q=0, gzip\r\n",
    ] {
        let answer = server.request("GET", path, refused, "");
        assert!(answer.contains("vary: accept-encoding\r\n"), "{answer}");
        assert!(!answer.contains("content-encoding"), "{answer}");
        assert!(answer.ends_with("\r\n\r\nstart()"), "{answer}");
    }
    // The style sheet has no compressed copy here, and the copies have no address of their own.
    let answer = server.request(
        "GET",
        "/assets/index-3c4d.css",
        "Accept-Encoding: br\r\n",
        "",
    );
    assert!(answer.ends_with("\r\n\r\np {}"), "{answer}");
    let copy = server.get("/assets/index-1a2b.js.br");
    assert!(copy.starts_with("HTTP/1.1 404"), "{copy}");
}

#[test]
fn only_the_key_opens_the_feedback() {
    let key = "a made-up key that is long enough";
    let settings = [("HANABI_FEEDBACK_KEY", key), ("HANABI_VERSION", "1a2b3c4")];
    let mut server = Server::start_with("feedback", &settings);
    let new = json!({
        "text": "The <b>fox</b>\nis stuck 🦊",
        "player": "Zoë",
        "variant": "Rainbow",
        "device": "iPhone",
    });
    let send = |server: &Server, origin: &str, body: &str| {
        let headers = format!("Origin: {origin}\r\n");
        let answer = server.request("POST", "/feedback/entries", &headers, body);
        answer[9..12].parse::<u16>().unwrap()
    };
    let ours = format!("http://{}", server.address);
    assert_eq!(send(&server, "http://example.com", &new.to_string()), 403);
    for (field, value) in [
        ("text", json!(" \n")),
        ("text", json!("x".repeat(2001))),
        ("player", json!("x".repeat(101))),
        ("device", json!(null)),
        ("other", json!("")),
    ] {
        let mut bad = new.clone();
        bad[field] = value;
        assert_eq!(send(&server, &ours, &bad.to_string()), 400, "{field}");
    }
    assert_eq!(send(&server, &ours, &"x".repeat(20_000)), 413);
    let sent: Vec<_> = (0..6)
        .map(|_| send(&server, &ours, &new.to_string()))
        .collect();
    assert_eq!(sent, [204, 204, 204, 204, 204, 429]);

    server.kill_and_restart();
    let list = |key: &str| {
        let headers = format!("Authorization: Bearer {key}\r\n");
        server.request("GET", "/feedback/entries", &headers, "")
    };
    for answer in [server.get("/feedback/entries"), list(""), list(&key[1..])] {
        assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
        assert!(!answer.contains("fox"), "{answer}");
    }
    let answer = list(key);
    assert!(answer.contains("cache-control: no-store"), "{answer}");
    let (_, body) = answer.split_once("\r\n\r\n").unwrap();
    let entries: Vec<Value> = serde_json::from_str(body).unwrap();
    assert_eq!(entries.len(), 5);
    for field in ["text", "player", "variant", "device"] {
        assert_eq!(entries[0][field], new[field]);
    }
    assert_eq!(entries[0]["version"], "1a2b3c4");
    assert!(entries[0]["sent_at"].as_i64().unwrap() > 1_700_000_000);
}

#[test]
fn without_a_key_nobody_can_read_the_feedback() {
    let server = Server::start("no-key");
    let empty = "Authorization: Bearer \r\n";
    let answer = server.request("GET", "/feedback/entries", empty, "");
    assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
    let short = [("HANABI_FEEDBACK_KEY", "short")];
    let line = Server::try_start("short-key", &short, |_| {})
        .err()
        .unwrap();
    assert!(
        line.contains("too short") && !line.contains("\"short\""),
        "{line}"
    );
}

#[test]
fn every_answer_has_the_security_headers() {
    let server = Server::start("headers");
    for path in ["/", "/assets/index-1a2b.js", "/health", "/missing"] {
        let answer = server.get(path);
        for header in [
            "content-security-policy: default-src 'none'; script-src 'self'; style-src 'self'; ",
            "connect-src 'self'; ",
            "frame-ancestors 'none'; ",
            "x-content-type-options: nosniff\r\n",
            "require-trusted-types-for 'script'; trusted-types 'none'",
            "cross-origin-opener-policy: same-origin\r\n",
        ] {
            assert!(answer.contains(header), "{path}: {answer}");
        }
        for unsafe_source in ["unsafe-", "*", "http:", "https:"] {
            assert!(!answer.contains(unsafe_source), "{path}: {answer}");
        }
    }
}

#[test]
fn a_site_that_is_not_as_built_is_refused() {
    let error = |name, change: fn(&Path)| Server::try_start(name, &[], change).err().unwrap();
    let line = error("no-index", |site| {
        std::fs::remove_file(site.join("index.html")).unwrap();
    });
    assert!(line.contains("no index.html"), "{line}");
    let line = error("leftover", |site| {
        std::fs::write(site.join("assets/old-5e6f.js.br"), "").unwrap();
    });
    assert!(
        line.contains("/assets/old-5e6f.js.br has no original"),
        "{line}"
    );
    #[cfg(unix)]
    {
        let line = error("link", |site| {
            std::os::unix::fs::symlink("../../private.txt", site.join("assets/link.txt")).unwrap();
        });
        assert!(line.contains("/assets/link.txt is not a file"), "{line}");
    }
}

/// The variants that hide more than your own cards.
const HIDING: [&str; 3] = ["r-y-g-b-p-t_hole", "r-y-g-b-p_duck", "r-y-g-b-p_cowpig"];

/// `HANABI_SEED=2 cargo test every_variant` plays other games.
#[test]
fn in_every_variant_nobody_learns_what_they_may_not_know() {
    let recipes: Vec<_> = RECIPES.iter().map(String::as_str).enumerate().collect();
    let seed = std::env::var("HANABI_SEED").map_or(1, |seed| seed.parse().unwrap());
    // A failure names its thread.
    let thread = |recipe| std::thread::Builder::new().name(format!("{recipe}, HANABI_SEED={seed}"));
    std::thread::scope(|scope| {
        for recipe in HIDING {
            let games = move || {
                let games = (0..4).map(|number| play_variant(number, recipe, 6, seed));
                let mut games: Vec<_> = games.collect();
                let reached: BTreeSet<_> = games.iter().flat_map(|game| &game.reached).collect();
                assert_eq!(reached.len(), 5, "only {reached:?}");
                // Once after the end, and once in the middle.
                games.swap_remove(1).restart().restart();
            };
            thread(recipe).spawn_scoped(scope, games).unwrap();
        }
        for games in recipes.chunks(4) {
            std::thread::scope(|scope| {
                for &(number, recipe) in games {
                    let careless = [60, 5, 0][number % 3];
                    let game = move || drop(play_variant(number, recipe, careless, seed));
                    thread(recipe).spawn_scoped(scope, game).unwrap();
                }
            });
        }
    });
}

/// Plays a game that depends on nothing but these four.
fn play_variant(number: usize, recipe: &str, careless: u64, seed: u64) -> Table {
    let tokens: Vec<_> = (0..2 + number % 4).map(|n| format!("{n:032x}")).collect();
    let seat = |(n, token): (usize, &String)| SavedSeat {
        name: Name::try_from(format!("P{n}")).unwrap(),
        avatar: Avatar::Fox,
        hat: None,
        token: TokenHash::new(&SeatToken::try_from(token.clone()).unwrap()),
        chosen: false,
    };
    let variant = CuratedVariant::find(recipe).unwrap().engine_variant();
    let save = SavedGame {
        variant: recipe.into(),
        setting: Setting::River,
        time_control: None,
        seats: tokens.iter().enumerate().map(seat).collect(),
        deck: create_shuffled_deck(variant, &format!("{number} {seed}")),
        moves: vec![],
        times: vec![],
    };
    let code = "H7KM2X";
    let server = Server::try_start(&format!("{recipe}-{number}-{careless}"), &[], |site| {
        let store = SavedGames::open(&site.with_file_name("games.db")).unwrap();
        store.save(code, &save, SystemTime::now()).unwrap();
    });
    let server = server.unwrap_or_else(|line| panic!("{line}"));

    // Someone without a seat here can do nothing, also with a seat in another room.
    let mut eve = server.browser();
    let restart = json!({ "type": "restart", "game": 1 });
    for (message, code) in [
        (reconnect(&"f".repeat(32)), "seatNotFound"),
        (play(1, 0), "invalidMessage"),
        (restart.clone(), "invalidMessage"),
    ] {
        eve.send(message);
        assert_eq!(eve.next(), Some(error(code)));
    }
    eve.sit(create("Eve"));
    for message in [play(1, 0), restart] {
        eve.send(message);
        assert_eq!(eve.next(), Some(error("gameNotStarted")));
    }

    let players = tokens.into_iter().map(|token| (server.browser(), token));
    let players = players.collect();
    let mut table = Table {
        random: Random(seed << 8 | (number as u64 + 1)),
        careless,
        ..Table::new(server, code.into(), 1, players)
    };
    table.all_come_back();
    eve.send(join(code, "P0"));
    eve.expect_error("nameTaken");
    table.watch();
    table.finish();
    eve.expect_nothing();
    table
}

#[test]
fn a_kill_in_the_middle_of_a_game_loses_nothing() {
    let mut table = Table::start(Server::start("kill"), &["Ana", "Ben", "Zoë"]);
    table.play_until(20);
    table.server.kill_and_restart();
    table.here.fill(false);
    for seat in 0..3 {
        assert!(table.browsers[seat].next().is_none());
        table.browsers[seat] = table.server.browser();
        table.come_back(seat);
    }
    table.finish();
}

#[test]
fn the_lobby_is_the_same_for_everyone() {
    let server = Server::start("lobby");
    let (mut ana, mut ben) = (server.browser(), server.browser());
    let (code, _) = ana.sit(create("Ana"));
    ben.sit(join(&code, "Ben"));
    let room = ana.expect("room");
    let is_free = |avatar: &&str| room["players"][1]["avatar"] != **avatar;
    let free = ["fox", "bear"].into_iter().find(is_free).unwrap();
    for (message, field, value) in [
        (
            json!({ "type": "chooseAvatar", "avatar": free }),
            "/players/0/avatar",
            free,
        ),
        (
            json!({ "type": "chooseHat", "hat": "earmuffs" }),
            "/players/0/hat",
            "earmuffs",
        ),
        (
            json!({ "type": "chooseVariant", "variant": "r-y-g-b-ra" }),
            "/variant",
            "r-y-g-b-ra",
        ),
        (
            json!({ "type": "chooseSetting", "setting": "river" }),
            "/setting",
            "river",
        ),
    ] {
        ana.send(message);
        for browser in [&mut ana, &mut ben] {
            assert_eq!(browser.expect("room").pointer(field).unwrap(), value);
        }
    }
    ben.send(json!({ "type": "startGame" }));
    ben.expect_error("hostOnly");
    // With another room, the old one is left, and also without one.
    for step in 0..2 {
        if step == 0 {
            ben.sit(create("Ben"));
        } else {
            ben.sit(join(&code, "Ben"));
            ana.expect("room");
            ben.send(json!({ "type": "leaveRoom" }));
        }
        let players = &ana.expect("room")["players"];
        assert_eq!(players.as_array().unwrap().len(), 1);
    }
    // Leaving again tells nobody anything.
    ben.send(json!({ "type": "leaveRoom" }));
    ben.expect_nothing();
    ana.expect_nothing();
    drop(ana);
    ben.expect_nothing();
}

#[test]
fn a_group_goes_back_to_the_lobby_and_the_host_removes_someone() {
    let mut server = Server::start("back-to-lobby");
    let (mut ana, mut ben) = (server.browser(), server.browser());
    let (code, ana_token) = ana.sit(create("Ana"));
    let (_, ben_token) = ben.sit(join(&code, "Ben"));
    ana.expect("room");
    ana.send(json!({ "type": "startGame" }));
    let seat = ana.expect("room")["seat"].clone();
    ana.expect("gameStarted");
    ben.expect("room");
    ben.expect("gameStarted");
    let back = json!({ "type": "returnToLobby", "game": 1 });
    ana.send(back.clone()); // However soon after the start.
    for (browser, index) in [(&mut ana, 0), (&mut ben, 1)] {
        assert_eq!(browser.expect("returnedToLobby")["seat"], seat);
        let room = browser.expect("room");
        assert_eq!((&room["seat"], &room["host"]), (&json!(index), &json!(0)));
    }
    // Ben pressed it at the same moment, and also tried to move.
    ben.send(back);
    ben.expect_nothing();
    ben.send(play(1, 0));
    ben.expect_error("gameNotStarted");

    // Ben is removed, and both tries something at once and joins again, on the same connection.
    let remove = |name: &str| json!({ "type": "removePlayer", "name": name });
    ben.send(remove("Ana"));
    ben.expect_error("hostOnly");
    ana.send(remove("Ben"));
    ben.expect_error("removed");
    assert_eq!(ana.expect("room")["players"].as_array().unwrap().len(), 1);
    ben.send(json!({ "type": "avatarAction", "action": "yay" }));
    ben.expect_error("seatNotFound");
    ben.send(reconnect(&ben_token));
    ben.expect_error("seatNotFound");
    ben.sit(join(&code, "Ben"));
    assert_eq!(ana.expect("room")["players"].as_array().unwrap().len(), 2);
    ana.expect_nothing();

    // The lobby comes back after a restart, without the ended game.
    server.kill_and_restart();
    let mut ana = server.browser();
    assert_eq!(ana.sit(reconnect(&ana_token)).0, code);
    ana.expect_nothing();
}

#[test]
fn a_restart_of_the_server_sends_nobody_out_of_their_room() {
    let mut server = Server::start("deploy");
    let (mut ana, mut ben) = (server.browser(), server.browser());
    let (code, ana_token) = ana.sit(create("Ana"));
    let (_, ben_token) = ben.sit(join(&code, "Ben"));
    ana.expect("room");
    for message in [
        json!({ "type": "chooseHat", "hat": "earmuffs" }),
        json!({ "type": "chooseVariant", "variant": "r-y-g-b-ra" }),
        json!({ "type": "chooseSetting", "setting": "river" }),
    ] {
        ana.send(message);
        ana.expect("room");
    }
    ana.send(json!({ "type": "chooseHat", "hat": "crown" }));
    let before = ana.expect("room");

    // In the lobby. The guest is back first, and the host is still the host.
    server.kill_and_restart();
    let mut ben = server.browser();
    ben.sit(reconnect(&ben_token));
    let mut ana = server.browser();
    ana.send(reconnect(&ana_token));
    let joined = json!({ "type": "joined", "code": code, "token": ana_token });
    assert_eq!(ana.expect("joined"), joined);
    assert_eq!(ana.expect("room"), before);
    ben.expect("room");

    // In a game that someone watches.
    ana.send(json!({ "type": "startGame" }));
    ana.expect("room");
    ana.expect("gameStarted");
    let mut eve = server.browser();
    eve.send(join(&code, "Eve"));
    let token = eve.expect("joined")["token"].as_str().unwrap().to_owned();
    let game = eve.expect("gameStarted");
    let taken = |room: &Value, avatar: &str| {
        let players = room["players"].as_array().unwrap();
        players.iter().any(|player| player["avatar"] == avatar)
    };
    let room = eve.expect("room");
    // The animals of the players are random.
    let animals = ["fox", "cow", "bear"];
    let free = animals.into_iter().find(|avatar| !taken(&room, avatar)).unwrap();
    eve.send(json!({ "type": "chooseAvatar", "avatar": free }));
    eve.expect("room");
    eve.send(json!({ "type": "chooseHat", "hat": "bow" }));
    let chosen = json!([{ "name": "Eve", "avatar": free, "hat": "bow" }]);
    assert_eq!(eve.expect("room")["watchers"], chosen);
    eve.send(json!({ "type": "avatarAction", "action": "wave" }));
    let waved = json!({ "type": "watcherAction", "name": "Eve", "action": "wave" });
    assert_eq!(eve.expect("watcherAction"), waved);
    server.kill_and_restart();
    let mut eve = server.browser();
    eve.send(reconnect(&token));
    eve.expect("joined");
    assert_eq!(eve.expect("gameStarted"), game);
    let room = eve.expect("room");
    assert_eq!(
        (room.get("seat"), &room["watchers"], &room["watcher"]),
        (None, &chosen, &json!(0))
    );
    for token in [ana_token, ben_token] {
        let mut player = server.browser();
        player.send(reconnect(&token));
        player.expect("joined");
        assert!(player.expect("gameStarted").get("seat").is_some());
    }
}

#[test]
fn those_who_come_late_watch_and_play_in_the_next_game() {
    let server = Server::start("late");
    let (mut ana, mut ben, mut eve) = (server.browser(), server.browser(), server.browser());
    let (code, _) = ana.sit(create("Ana"));
    ben.sit(join(&code, "Ben"));
    ana.expect("room");
    ana.send(json!({ "type": "startGame" }));
    for browser in [&mut ana, &mut ben] {
        browser.expect("room");
        browser.expect("gameStarted");
    }
    eve.send(join(&code, "Eve"));
    let token = eve.expect("joined")["token"].as_str().unwrap().to_owned();
    assert_eq!(eve.expect("gameStarted").get("seat"), None);
    for browser in [&mut ana, &mut ben, &mut eve] {
        let room = browser.expect("room");
        assert_eq!(room["watchers"], json!([{ "name": "Eve" }]));
        assert_eq!(room["players"].as_array().unwrap().len(), 2);
    }
    // Their phone reconnects.
    let mut eve = server.browser();
    eve.send(reconnect(&token));
    eve.expect("joined");
    eve.expect("gameStarted");
    assert_eq!(eve.expect("room").get("seat"), None);
    for browser in [&mut ana, &mut ben] {
        // The old connection ended before or after that.
        while browser.next().unwrap()["watchers"] != json!([{ "name": "Eve" }]) {}
    }

    std::thread::sleep(RESTART_COOLDOWN);
    ben.send(json!({ "type": "restart", "game": 1 }));
    let game = loop {
        let message = eve.next().unwrap();
        if message["type"] == "gameStarted" {
            break message;
        }
    };
    let seat = usize::try_from(game["seat"].as_u64().unwrap()).unwrap();
    assert_eq!(game["players"][seat], "Eve");
    assert_eq!(game["players"].as_array().unwrap().len(), 3);
}

#[test]
fn a_seat_belongs_to_the_page_that_opened_it_last() {
    let server = Server::start("elsewhere");
    let (mut old, mut other) = (server.browser(), server.browser());
    let (code, token) = old.sit(create("Ana"));
    other.sit(join(&code, "Ben"));
    old.expect("room");

    let mut new = server.browser();
    assert_eq!(new.sit(reconnect(&token)), (code, token));
    old.expect_error("openedElsewhere");
    assert!(old.next().is_none());
    // The end of the old connection doesn't make the player look disconnected.
    let room = other.expect("room");
    assert_eq!(room["players"][0]["connected"], true);
    std::thread::sleep(Duration::from_millis(50));
    other.expect_nothing();

    drop(new);
    assert_eq!(other.expect("room")["players"][0]["connected"], false);
}

#[test]
fn a_player_comes_back_to_a_game_from_another_browser_with_the_code_and_their_name() {
    let mut table = Table::start(Server::start("by-name"), &["Ana", "Ben", "Cleo"]);
    table.make_move();
    let mut stranger = table.server.browser();
    let name = table.save.seats[1].name.as_str().to_owned();
    stranger.send(join(&table.code, &name));
    stranger.expect_error("nameTaken");

    table.leave(1);
    table.browsers[1].send(join(&table.code, &name));
    let joined = table.browsers[1].expect("joined");
    let old = std::mem::replace(
        &mut table.tokens[1],
        joined["token"].as_str().unwrap().into(),
    );
    assert_ne!(old, table.tokens[1]);
    table.here[1] = true;
    // Their own view, so still without their own cards.
    assert_eq!(table.browsers[1].next(), Some(table.view(1)));
    table.expect_all(Table::room);
    stranger.send(reconnect(&old));
    stranger.expect_error("seatNotFound");
    table.make_move();

    // The new token is saved, too.
    table.server.kill_and_restart();
    table.here.fill(false);
    for seat in 0..3 {
        table.browsers[seat] = table.server.browser();
    }
    table.all_come_back();
    table.make_move();
}

#[test]
fn a_browser_whose_seat_is_gone_can_join_again() {
    let server = Server::start("seat-gone");
    let mut browser = server.browser();
    browser.send(json!({ "type": "startGame" }));
    browser.expect_error("invalidMessage");
    browser.send(reconnect(&"0".repeat(32)));
    browser.expect_error("seatNotFound");
    let (_, token) = browser.sit(create("Ana"));
    // With a seat, it can't take another one like this.
    browser.send(reconnect(&token));
    browser.expect_error("invalidMessage");
}

#[test]
fn bad_messages_harm_nobody() {
    let server = Server::start("bad-messages");
    let (mut good, mut bad) = (server.browser(), server.browser());
    let (code, _) = good.sit(create("Ana"));
    bad.sit(join(&code, "Ben"));
    good.expect("room");
    for text in [
        "",
        "{",
        "null",
        r#"{"type":"cheat"}"#,
        &" ".repeat(MAX_CLIENT_BYTES),
    ] {
        bad.send_text(text);
        bad.expect_error("invalidMessage");
    }
    bad.socket.send(Message::binary(vec![0; 10])).unwrap();
    bad.expect_error("invalidMessage");
    // Too long. The connection ends, and its player is disconnected.
    bad.send_text(&" ".repeat(MAX_CLIENT_BYTES + 1));
    assert!(bad.next().is_none());
    assert_eq!(good.expect("room")["players"][1]["connected"], false);
    good.expect_nothing();
}

#[test]
fn only_our_own_site_can_connect() {
    let server = Server::start("origin");
    let ours = format!("http://{}", server.address);
    let refused = |headers: &[(&'static str, &str)]| server.open(headers).err();
    assert_eq!(refused(&[]), Some(403));
    assert_eq!(refused(&[("origin", &ours), ("origin", &ours)]), Some(403));
    for origin in [
        "null",
        "http://example.com",
        &format!("https://{}", server.address),
        &format!("{ours}.example.com"),
        &format!("{ours}/"),
    ] {
        assert_eq!(refused(&[("origin", origin)]), Some(403), "{origin}");
    }
    assert_eq!(refused(&[("origin", &ours)]), None);
}

#[test]
fn our_site_can_have_two_addresses() {
    let both = "https://one.example,https://two.example";
    let server = Server::start_with("origins", &[("HANABI_ORIGIN", both)]);
    let refused = |origin: &str| server.open(&[("origin", origin)]).err();
    assert_eq!(refused("https://one.example"), None);
    assert_eq!(refused("https://two.example"), None);
    for origin in [both, "", "https://three.example"] {
        assert_eq!(refused(origin), Some(403), "{origin}");
    }
}

/// Uses up what one connection may guess, from an address that may be made up. Returns the answers.
fn guess(server: &Server, address: &str) -> Vec<Value> {
    let origin = format!("http://{}", server.address);
    let headers = [("origin", origin.as_str()), ("fly-client-ip", address)];
    let mut browser = server.open(&headers).unwrap();
    let mut guess = || {
        browser.send(join("222222", "Eve"));
        browser.expect("error")["code"].clone()
    };
    (0..10).map(|_| guess()).collect()
}

#[test]
fn a_made_up_address_is_ignored_and_so_are_guesses_after_the_limit() {
    let server = Server::start("forged");
    for n in 0..3 {
        assert_eq!(guess(&server, &format!("203.0.{n}.1")), ["wrongCode"; 10]);
    }
    assert_eq!(guess(&server, "203.0.113.1"), ["tooManyAttempts"; 10]);
    // Neither does a made-up token tell anything about codes.
    let mut browser = server.browser();
    browser.send(reconnect(&"0".repeat(32)));
    browser.expect_error("seatNotFound");
    browser.send(join("222222", "Eve"));
    browser.expect_error("tooManyAttempts");
    // Someone who has a room isn't affected.
    browser.sit(create("Ana"));
}

#[test]
fn behind_fly_each_player_has_their_own_address() {
    let server = Server::start_with("fly", &[("HANABI_BEHIND_FLY", "true")]);
    for _ in 0..3 {
        assert_eq!(guess(&server, "203.0.113.1"), ["wrongCode"; 10]);
    }
    assert_eq!(guess(&server, "203.0.113.1"), ["tooManyAttempts"; 10]);
    assert_eq!(guess(&server, "2001:db8::1"), ["wrongCode"; 10]);
    let ours = format!("http://{}", server.address);
    let ours = ("origin", ours.as_str());
    let refused = |headers: &[(&'static str, &str)]| server.open(headers).err();
    assert_eq!(refused(&[ours]), Some(400));
    assert_eq!(refused(&[ours, ("fly-client-ip", "home")]), Some(400));
    let address = ("fly-client-ip", "203.0.113.2");
    assert_eq!(refused(&[ours, address, address]), Some(400));
}

#[test]
fn one_players_wrong_codes_do_not_lock_out_the_others_at_home() {
    let server = Server::start("typos");
    let (mut ana, mut ben, mut eve) = (server.browser(), server.browser(), server.browser());
    let (code, _) = ana.sit(create("Ana"));
    for n in 0..40 {
        eve.send(join("222222", "Eve"));
        eve.expect_error(if n < 10 {
            "wrongCode"
        } else {
            "tooManyAttempts"
        });
    }
    ben.sit(join(&code, "Ben"));
}

#[test]
fn floods_are_cut_off_and_harm_nobody() {
    let server = Server::start("floods");
    let (mut good, mut bad) = (server.browser(), server.browser());
    let (code, _) = good.sit(create("Ana"));
    bad.sit(join(&code, "Eve"));
    good.expect("room");
    // They count before they are read, so it doesn't matter what they are.
    for _ in 0..100 {
        let _ = bad.socket.send(Message::Ping(Default::default()));
    }
    assert!(bad.next().is_none());
    assert_eq!(good.expect("room")["players"][1]["connected"], false);

    let origin = format!("http://{}", server.address);
    let opened = (0..60).filter_map(|_| server.open(&[("origin", &origin)]).err());
    let refused: Vec<_> = opened.collect();
    assert!(
        (30..35).contains(&refused.len()),
        "refused {}",
        refused.len()
    );
    assert!(refused.iter().all(|&status| status == 429));
    good.expect_nothing();
}

/// Takes 25 seconds, as it can't move the server's clock.
#[test]
fn a_connection_that_dies_silently_is_noticed_within_half_a_minute() {
    let server = Server::start("silent");
    let (mut ana, mut ben) = (server.browser(), server.browser());
    let (code, _) = ana.sit(create("Ana"));
    ben.sit(join(&code, "Ben"));
    ana.expect("room");
    // Ben's connection stays open, but nothing answers the pings. Ana's page only reads.
    let start = Instant::now();
    assert_eq!(ana.expect("room")["players"][1]["connected"], false);
    assert!((20..30).contains(&start.elapsed().as_secs()));
    assert_eq!(ana.alive, 2);
    ana.expect_nothing();
}

/// Takes 10 seconds, as it can't move the server's clock.
#[test]
fn requests_that_never_end_do_not_block_the_others() {
    let server = Server::start("half-sent");
    let start = Instant::now();
    let mut stuck: Vec<_> = (0..310)
        .map(|n| {
            let mut connection = TcpStream::connect(&server.address).unwrap();
            // Some send nothing at all.
            if n % 2 == 0 {
                write!(connection, "GET / HTTP/1.1\r\nHost: ").unwrap();
            }
            connection
        })
        .collect();
    // It waits for its turn, until the first ones are cut off.
    assert!(server.get("/health").ends_with("ok"));
    assert!(
        (8..15).contains(&start.elapsed().as_secs()),
        "{:?}",
        start.elapsed()
    );
    for connection in &mut stuck[..300] {
        connection
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let _ = connection.read_to_end(&mut vec![]).unwrap();
    }
    let long = "x".repeat(20_000);
    assert!(server.get(&format!("/{long}")).starts_with("HTTP/1.1 431"));
}
