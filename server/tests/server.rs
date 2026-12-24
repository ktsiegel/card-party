//! Runs the real server program, and talks to it over the network.

use hanabi_engine::DeckCard;
use hanabi_server::messages::MAX_CLIENT_BYTES;
use hanabi_server::saved_games::{SavedGame, SavedGames};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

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
        let mut connection = TcpStream::connect(&self.address).unwrap();
        connection.set_read_timeout(LIMIT).unwrap();
        let host = &self.address;
        write!(
            connection,
            "GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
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
                browser.expect("hello");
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

    /// The next message, or `None` if the server has ended the connection.
    fn next(&mut self) -> Option<Value> {
        loop {
            match self.socket.read() {
                Ok(Message::Text(text)) => {
                    let message: Value = serde_json::from_str(&text).unwrap();
                    if message["type"] != "alive" {
                        return Some(message);
                    }
                    self.alive += 1;
                    assert!(self.alive < 5, "nothing else came");
                }
                Ok(Message::Ping(_) | Message::Pong(_)) => {}
                Err(tungstenite::Error::Io(error)) if error.kind() == READ_TIMEOUT => {
                    panic!("no message came")
                }
                _ => return None,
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

/// A game, with everything that each browser was sent of it.
struct Table {
    server: Server,
    deck: Vec<DeckCard>,
    /// These three are by seat.
    browsers: Vec<Browser>,
    tokens: Vec<String>,
    events: Vec<Vec<Value>>,
    hands: Vec<Vec<usize>>,
    /// The highest card played, by suit.
    stacks: HashMap<usize, i32>,
    turn: usize,
    moves: usize,
    over: bool,
}

impl Table {
    fn start(server: Server, names: &[&str]) -> Self {
        let mut host = server.browser();
        let (code, token) = host.sit(create(names[0]));
        let mut players = vec![(host, token)];
        for name in &names[1..] {
            let mut browser = server.browser();
            let (_, token) = browser.sit(join(&code, name));
            for (browser, _) in &mut players {
                browser.expect("room");
            }
            players.push((browser, token));
        }
        players[0].0.send(json!({ "type": "startGame" }));

        let mut seated = vec![];
        for (mut browser, token) in players {
            let room = browser.expect("room");
            let start = browser.expect("gameStarted");
            assert_eq!(start["seat"], room["seat"]);
            seated.push((start["seat"].as_u64().unwrap(), browser, token, start));
        }
        seated.sort_by_key(|(seat, ..)| *seat);
        let mut table = Self {
            deck: server.save().deck,
            server,
            browsers: vec![],
            tokens: vec![],
            events: vec![vec![]; names.len()],
            hands: vec![vec![]; names.len()],
            stacks: HashMap::new(),
            turn: 0,
            moves: 0,
            over: false,
        };
        let mut starts = vec![];
        for (_, browser, token, start) in seated {
            table.browsers.push(browser);
            table.tokens.push(token);
            starts.push(start);
        }
        table.see(&starts);
        table
    }

    /// Checks what each browser was sent of the same events, against the deck in the save: a card
    /// is named to everyone, but not to the player who draws it.
    fn see(&mut self, messages: &[Value]) {
        for (seat, message) in messages.iter().enumerate() {
            let events = message["events"].as_array().unwrap().clone();
            for event in &events {
                let drawn = event["type"] == "draw";
                let expected = event["order"]
                    .as_u64()
                    .map(|order| self.deck[order as usize]);
                let expected = expected.filter(|_| !drawn || event["playerIndex"] != seat);
                let expected = expected.map_or(Value::Null, |card| json!(card));
                assert_eq!(event["identity"], expected, "seat {seat}: {event}");
            }
            self.events[seat].extend(events);
        }
        for event in messages[0]["events"].as_array().unwrap() {
            let order = event["order"].as_u64().unwrap_or(0) as usize;
            let kind = event["type"].as_str().unwrap();
            if let Some(player) = event["playerIndex"].as_u64()
                && ["draw", "play", "discard", "misplay"].contains(&kind)
            {
                let hand = &mut self.hands[player as usize];
                hand.retain(|&card| card != order);
                if kind == "draw" {
                    hand.push(order);
                }
            }
            match kind {
                "play" => drop(
                    self.stacks
                        .insert(self.deck[order].suit_index, self.deck[order].rank),
                ),
                "turn" => self.turn = event["currentPlayerIndex"].as_u64().unwrap_or(0) as usize,
                "gameOver" => self.over = true,
                _ => {}
            }
        }
    }

    fn playable(&self, order: usize) -> bool {
        let card = self.deck[order];
        card.rank == self.stacks.get(&card.suit_index).unwrap_or(&0) + 1
    }

    /// Plays a card that fits, or else gives a clue, or else discards. All browsers must be told
    /// at once, when it is saved.
    fn make_move(&mut self) {
        let hand = &self.hands[self.turn];
        let next = (self.turn + 1) % self.hands.len();
        let rank = self.deck[self.hands[next][0]].rank;
        let mut actions = vec![
            json!({ "type": "clue", "receiverIndex": next, "clue": { "type": "rank", "rank": rank } }),
            json!({ "type": "discard", "order": hand[0] }),
        ];
        if let Some(&order) = hand.iter().find(|&&order| self.playable(order)) {
            actions.insert(0, json!({ "type": "play", "order": order }));
        }
        let browser = &mut self.browsers[self.turn];
        for action in actions {
            browser.send(json!({ "type": "move", "game": 1, "action": action }));
            let message = browser.next().unwrap();
            if message["type"] == "gameEvents" {
                self.moves += 1;
                assert_eq!(self.server.save().moves.len(), self.moves, "not saved");
                let told = self.browsers.iter_mut().enumerate().map(|(seat, browser)| {
                    if seat == self.turn {
                        message.clone()
                    } else {
                        browser.expect("gameEvents")
                    }
                });
                let told: Vec<_> = told.collect();
                return self.see(&told);
            }
            assert_eq!(message["code"], "illegalMove");
        }
        panic!("no move was legal");
    }
}

#[test]
fn serves_the_site_and_nothing_else() {
    let server = Server::start("site");
    for (path, content_type, cache, body) in [
        ("/", "text/html", "no-cache", "<p>Hanabi</p>"),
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
    #[cfg(unix)]
    {
        let line = error("link", |site| {
            std::os::unix::fs::symlink("../../private.txt", site.join("assets/link.txt")).unwrap();
        });
        assert!(line.contains("/assets/link.txt is not a file"), "{line}");
    }
}

#[test]
fn a_full_game_shows_each_player_only_their_own_view() {
    let mut table = Table::start(Server::start("full-game"), &["Ana", "Ben", "Cleo", "Zoë"]);
    // A move out of turn is only answered to the player who tried it.
    let other = (table.turn + 1) % 4;
    let card = table.hands[other][0];
    table.browsers[other].send(play(1, card));
    table.browsers[other].expect_error("notYourTurn");
    while !table.over {
        table.make_move();
    }
    for browser in &mut table.browsers {
        browser.expect_nothing();
    }
}

#[test]
fn a_kill_in_the_middle_of_a_game_loses_nothing() {
    let mut table = Table::start(Server::start("kill"), &["Ana", "Ben", "Cleo"]);
    for _ in 0..20 {
        table.make_move();
    }
    table.server.kill_and_restart();
    for seat in 0..3 {
        assert!(table.browsers[seat].next().is_none());
        table.browsers[seat] = table.server.browser();
        let browser = &mut table.browsers[seat];
        browser.send(reconnect(&table.tokens[seat]));
        assert_eq!(browser.expect("joined")["token"], table.tokens[seat]);
        browser.expect("room");
        let start = browser.expect("gameStarted");
        assert_eq!(start["seat"], seat);
        assert_eq!(start["events"], json!(table.events[seat]));
        for browser in &mut table.browsers[..seat] {
            browser.expect("room");
        }
    }
    while !table.over {
        table.make_move();
    }
    let log = table.server.log.lock().unwrap();
    assert!(table.tokens.iter().all(|token| !log.contains(token)));
}

#[test]
fn a_restart_deals_a_new_game_to_everyone() {
    let mut table = Table::start(Server::start("restart"), &["Ana", "Ben"]);
    let restart = json!({ "type": "restart", "game": 1 });
    table.browsers[1].send(restart.clone());
    let refused = table.browsers[1].expect("error");
    assert_eq!(refused["code"], "tooManyAttempts");
    std::thread::sleep(Duration::from_secs(
        refused["retryAfterSeconds"].as_u64().unwrap(),
    ));
    table.browsers[1].send(restart);
    for browser in &mut table.browsers {
        assert_eq!(browser.expect("restarted")["seat"], 1);
        let room = browser.expect("room");
        let start = browser.expect("gameStarted");
        assert_eq!((&start["game"], &start["seat"]), (&json!(2), &room["seat"]));
        // A late move for the old game is ignored.
        browser.send(play(1, 0));
        browser.expect_nothing();
    }
    assert!(table.server.save().deck != table.deck);
}

#[test]
fn the_lobby_is_the_same_for_everyone() {
    let server = Server::start("lobby");
    let (mut ana, mut ben) = (server.browser(), server.browser());
    let (code, _) = ana.sit(create("Ana"));
    ben.sit(join(&code, "Ben"));
    ana.expect("room");
    for (message, field, value) in [
        (
            json!({ "type": "chooseAvatar", "avatar": "fox" }),
            "/players/0/avatar",
            "fox",
        ),
        (
            json!({ "type": "chooseVariant", "variant": "r-y-g-b-ra" }),
            "/variant",
            "r-y-g-b-ra",
        ),
    ] {
        ana.send(message);
        for browser in [&mut ana, &mut ben] {
            assert_eq!(browser.expect("room").pointer(field).unwrap(), value);
        }
    }
    ben.send(json!({ "type": "startGame" }));
    ben.expect_error("hostOnly");
    // With another room, the old one is left.
    ben.sit(create("Ben"));
    let players = &ana.expect("room")["players"];
    assert_eq!(players.as_array().unwrap().len(), 1);
    ana.expect_nothing();
    drop(ana);
    ben.expect_nothing();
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
