//! Runs the real server program, and talks to it over the network.

use hanabi_server::messages::MAX_CLIENT_BYTES;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

/// A running server, with a folder of its own that is removed at the end.
struct Server {
    process: Child,
    address: String,
    folder: PathBuf,
    /// Everything that it logged so far.
    log: Arc<Mutex<String>>,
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

    /// The answer to a request for this path, which is sent exactly as it is.
    fn get(&self, path: &str) -> String {
        let mut connection = TcpStream::connect(&self.address).unwrap();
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
        // So that a missing message fails the test instead of blocking it.
        let limit = Some(Duration::from_secs(10));
        stream.set_read_timeout(limit).unwrap();
        match tungstenite::client(request, stream) {
            Ok((socket, _)) => {
                let mut browser = Browser { socket };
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
                Ok(Message::Text(text)) => return Some(serde_json::from_str(&text).unwrap()),
                Ok(Message::Ping(_)) => {}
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
    ben.send(json!({ "type": "chooseVariant", "variant": "r-y-g-b" }));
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

/// Tries to join a room that doesn't exist, from a made-up address.
fn guess(server: &Server, address: &str) -> Value {
    let origin = format!("http://{}", server.address);
    let headers = [("origin", origin.as_str()), ("fly-client-ip", address)];
    let mut browser = server.open(&headers).unwrap();
    browser.send(join("222222", "Eve"));
    browser.expect("error")["code"].clone()
}

#[test]
fn a_made_up_address_is_ignored_and_so_are_guesses_after_the_limit() {
    let server = Server::start("forged");
    for n in 0..30 {
        assert_eq!(guess(&server, &format!("203.0.{n}.1")), "wrongCode");
    }
    assert_eq!(guess(&server, "203.0.113.1"), "tooManyAttempts");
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
    for _ in 0..30 {
        assert_eq!(guess(&server, "203.0.113.1"), "wrongCode");
    }
    assert_eq!(guess(&server, "203.0.113.1"), "tooManyAttempts");
    assert_eq!(guess(&server, "2001:db8::1"), "wrongCode");
    let ours = format!("http://{}", server.address);
    let ours = ("origin", ours.as_str());
    let refused = |headers: &[(&'static str, &str)]| server.open(headers).err();
    assert_eq!(refused(&[ours]), Some(400));
    assert_eq!(refused(&[ours, ("fly-client-ip", "home")]), Some(400));
    let address = ("fly-client-ip", "203.0.113.2");
    assert_eq!(refused(&[ours, address, address]), Some(400));
}
