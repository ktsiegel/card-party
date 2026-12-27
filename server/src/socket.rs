//! The `/socket` connections: who may open one, and what goes in and out of it.

use crate::feedback::Key;
use crate::limits::{Allowance, Doors, Limit};
use crate::live::{Live, Player};
use crate::messages::{MAX_CLIENT_BYTES, RoomCode, ServerMessage};
use crate::rooms::{Connection, HOLD};
use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tokio::time::{self, Instant};

/// How often every browser is sent a ping, which it answers by itself, and `alive`, for the page.
const PING: Duration = Duration::from_secs(10);
/// A connection ends when nothing came from the browser for this long.
const SILENCE: Duration = Duration::from_secs(25);
/// Every message, ping and pong from a browser counts, before it is read. Beyond this, its connection
/// ends. The parts of a message sent in several aren't counted, but it must be whole within `SILENCE`.
const MESSAGES: Limit = Limit {
    burst: 50,
    refill: Duration::from_millis(200),
};

pub struct Server {
    pub live: Mutex<Live>,
    pub doors: Mutex<Doors>,
    /// The addresses of our own site, such as "https://example.com". Pages of other sites can't open
    /// a connection.
    pub origins: Vec<String>,
    /// Only true if every request comes through Fly.io's proxy. Otherwise, players could choose
    /// their address.
    pub behind_fly: bool,
    /// Without one, nobody can read the feedback.
    pub feedback_key: Option<Key>,
    /// The commit that is running, if known.
    pub version: String,
}

impl Server {
    /// Whether the request comes from a page of our own site.
    pub(crate) fn is_ours(&self, headers: &HeaderMap) -> bool {
        only(headers, header::ORIGIN.as_str())
            .is_some_and(|origin| self.origins.iter().any(|ours| ours == origin))
    }

    /// Does something with the rooms, on the thread for work that blocks. It is never cancelled
    /// halfway. A panic leaves the rooms usable, so the next one carries on.
    pub(crate) async fn with_live<T: Send + 'static>(
        self: &Arc<Self>,
        work: impl FnOnce(&mut Live, std::time::Instant) -> T + Send + 'static,
    ) -> Result<T, tokio::task::JoinError> {
        let server = self.clone();
        let work = move || {
            let mut live = server.live.lock().unwrap_or_else(PoisonError::into_inner);
            work(&mut live, Instant::now().into_std())
        };
        tokio::task::spawn_blocking(work).await
    }

    /// Runs until the server stops.
    pub async fn clean_up(self: Arc<Self>) {
        let mut minutes = time::interval(Duration::from_secs(60));
        loop {
            minutes.tick().await;
            // A panic is already logged, and the next minute tries again.
            let _ = self.with_live(Live::delete_expired).await;
            self.doors().forget(Instant::now().into_std());
        }
    }

    /// Call this when the server starts. Whoever hasn't come back when their seat is no longer held may
    /// have been the host.
    pub async fn after_restore(self: Arc<Self>) {
        time::sleep(HOLD).await;
        let _ = self.with_live(Live::send_rooms).await;
    }

    pub(crate) fn doors(&self) -> MutexGuard<'_, Doors> {
        self.doors.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn address(&self, connection: SocketAddr, headers: &HeaderMap) -> Option<IpAddr> {
        if !self.behind_fly {
            return Some(connection.ip());
        }
        only(headers, "fly-client-ip")?.parse().ok()
    }
}

/// The value of a header that is there exactly once.
pub(crate) fn only<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let mut values = headers.get_all(name).iter();
    match (values.next(), values.next()) {
        (Some(value), None) => value.to_str().ok(),
        _ => None,
    }
}

/// Answers a request for `/socket`.
pub async fn open(
    State(server): State<Arc<Server>>,
    ConnectInfo(connection): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !server.is_ours(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(address) = server.address(connection, &headers) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let Some(visit) = Visit::start(server, address) else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    upgrade
        // The default of 128 KB for each connection would add up to 64 MB.
        .read_buffer_size(4096)
        .max_message_size(MAX_CLIENT_BYTES)
        .max_frame_size(MAX_CLIENT_BYTES)
        .on_upgrade(move |socket| run(visit, socket))
}

/// A connection that `Doors` has counted, until this is dropped.
struct Visit {
    server: Arc<Server>,
    address: IpAddr,
}

impl Visit {
    fn start(server: Arc<Server>, address: IpAddr) -> Option<Self> {
        let allowed = server.doors().open(address, Instant::now().into_std());
        allowed.then(|| Self { server, address })
    }
}

impl Drop for Visit {
    fn drop(&mut self) {
        self.server.doors().close(self.address);
    }
}

async fn run(visit: Visit, mut socket: WebSocket) {
    let start = Instant::now();
    let (player, mut queue) = Player::new(visit.address, start.into_std());
    let server = visit.server.clone();
    let mut browser = Browser { server, player };
    let mut messages = Allowance::new(start.into_std());
    let mut last_heard = start;
    let mut pings = time::interval_at(start + PING, PING);
    loop {
        // Sending can also take forever, if the browser stops reading.
        let deadline = last_heard + SILENCE;
        tokio::select! {
            () = time::sleep_until(deadline) => return,
            _ = pings.tick() => {
                let alive = Message::Text(ServerMessage::Alive {}.to_json().into());
                for message in [Message::Ping(Bytes::new()), alive] {
                    let sent = time::timeout_at(deadline, socket.send(message)).await;
                    if !matches!(sent, Ok(Ok(()))) {
                        return;
                    }
                }
            }
            message = socket.recv() => {
                last_heard = Instant::now();
                if !messages.take(MESSAGES, last_heard.into_std()) {
                    return;
                }
                let text = match message {
                    Some(Ok(Message::Text(text))) => text,
                    Some(Ok(Message::Binary(_))) => "".into(), // Refused like any bad message.
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    // An error is also a message that is too long.
                    Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                };
                let server = browser.server.clone();
                let received = server.with_live(move |live, now| {
                    live.receive(&mut browser.player, &text, now);
                    browser
                });
                match received.await {
                    Ok(returned) => browser = returned,
                    Err(_) => return, // It panicked, which also dropped `browser`.
                }
            }
            message = queue.recv() => {
                let last = message.is_none();
                let message = message.map_or(Message::Close(None), Message::Text);
                let sent = time::timeout_at(deadline, socket.send(message)).await;
                if last || !matches!(sent, Ok(Ok(()))) {
                    return;
                }
            }
        }
    }
}

/// Gives up the seat when it is dropped, however the connection ends.
struct Browser {
    server: Arc<Server>,
    player: Player,
}

impl Drop for Browser {
    fn drop(&mut self) {
        if let Some(seat) = self.player.take_seat() {
            tokio::spawn(leave(self.server.clone(), seat.code().clone(), seat));
        }
    }
}

async fn leave(server: Arc<Server>, code: RoomCode, seat: Connection) {
    let left = server.with_live(move |live, now| live.disconnect(&seat, now));
    if !matches!(left.await, Ok(true)) {
        return;
    }
    // The host may change once the seat is no longer held.
    time::sleep(HOLD).await;
    let _ = server
        .with_live(move |live, now| live.send_room(&code, now))
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::{Avatar, Name, SeatToken, Setting};
    use crate::rooms::EMPTY_LOBBY;
    use crate::saved_games::{SavedGames, SavedRoom, SavedSeat, TokenHash};
    use axum::extract::ws::Utf8Bytes;
    use std::path::Path;
    use tokio::sync::mpsc::Receiver;

    fn server() -> Arc<Server> {
        server_with(SavedGames::open(Path::new(":memory:")).unwrap())
    }

    fn server_with(store: SavedGames) -> Arc<Server> {
        let live = Live::restore(store, Instant::now().into_std()).unwrap();
        Arc::new(Server {
            live: Mutex::new(live),
            doors: Mutex::default(),
            origins: Vec::new(),
            behind_fly: false,
            feedback_key: None,
            version: String::new(),
        })
    }

    /// A browser that has sent this message, and what it is sent from then on.
    async fn browser(server: &Arc<Server>, message: String) -> (Browser, Receiver<Utf8Bytes>) {
        let (player, queue) = Player::new([192, 0, 2, 1].into(), std::time::Instant::now());
        let mut browser = Browser {
            server: server.clone(),
            player,
        };
        let browser = server.with_live(move |live, now| {
            live.receive(&mut browser.player, &message, now);
            browser
        });
        (browser.await.unwrap(), queue)
    }

    /// The messages that are waiting.
    fn waiting(queue: &mut Receiver<Utf8Bytes>) -> Vec<String> {
        let messages = std::iter::from_fn(|| queue.try_recv().ok());
        messages.map(|message| message.to_string()).collect()
    }

    #[tokio::test]
    async fn a_connection_that_ends_makes_room_for_another() {
        let server = server();
        let address = [192, 0, 2, 1].into();
        let visits: Vec<_> = (0..20)
            .map(|_| Visit::start(server.clone(), address).unwrap())
            .collect();
        assert!(!server.doors().is_empty());
        drop(visits);
        assert!(server.doors().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn the_cleanup_runs_by_itself() {
        let server = server();
        tokio::spawn(server.clone().clean_up());
        let create = r#"{"type":"createRoom","name":"Ana"}"#;
        let (ana, mut to_ana) = browser(&server, create.to_owned()).await;
        let joined = waiting(&mut to_ana).join("");
        let code = &joined[joined.find(r#""code":""#).unwrap() + 8..][..6];
        drop(ana);
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Ben"}}"#);
        time::sleep(EMPTY_LOBBY / 2).await;
        let (ben, mut to_ben) = browser(&server, join.clone()).await;
        assert!(waiting(&mut to_ben).join("").contains("joined"));
        drop(ben);
        time::sleep(EMPTY_LOBBY + Duration::from_secs(61)).await;
        let (_, mut to_ben) = browser(&server, join).await;
        assert!(waiting(&mut to_ben).join("").contains("wrongCode"));
    }

    #[tokio::test(start_paused = true)]
    async fn a_host_who_does_not_come_back_after_a_restart_is_replaced() {
        let store = SavedGames::open(Path::new(":memory:")).unwrap();
        let seat = |name: &str, token: &str| {
            let hash = TokenHash::new(&SeatToken::try_from(token.to_owned()).unwrap());
            SavedSeat {
                name: Name::try_from(name.to_owned()).unwrap(),
                avatar: Avatar::Fox,
                hat: None,
                token: hash,
                chosen: false,
            }
        };
        let (ana, ben) = ("a".repeat(32), "b".repeat(32));
        let room = SavedRoom {
            variant: "r-y-g-b-p".to_owned(),
            setting: Setting::River,
            players: vec![seat("Ana", &ana), seat("Ben", &ben)],
            watchers: vec![],
        };
        let now = std::time::SystemTime::now();
        store.save_room("ABCDEF", &room, now).unwrap();
        let server = server_with(store);
        tokio::spawn(server.clone().after_restore());
        let reconnect = format!(r#"{{"type":"reconnect","token":"{ben}"}}"#);
        let (_ben, mut to_ben) = browser(&server, reconnect).await;
        assert!(waiting(&mut to_ben).join("").contains(r#""host":0"#));
        time::sleep(HOLD + Duration::from_secs(1)).await;
        assert!(waiting(&mut to_ben).join("").contains(r#""host":1"#));
    }

    /// The clock is paused: it jumps ahead when everything else is waiting.
    #[tokio::test(start_paused = true)]
    async fn a_failed_connection_leaves_the_room_and_later_the_host_changes() {
        let server = server();
        let create = r#"{"type":"createRoom","name":"Ana"}"#;
        let (ana, mut to_ana) = browser(&server, create.to_owned()).await;
        let joined = waiting(&mut to_ana).join("");
        let code = &joined[joined.find(r#""code":""#).unwrap() + 8..][..6];
        let join = format!(r#"{{"type":"joinRoom","code":"{code}","name":"Ben"}}"#);
        let (ben, mut to_ben) = browser(&server, join).await;
        waiting(&mut to_ben);

        // Her connection fails while the rooms are locked.
        let failed = server.with_live(move |_, _| {
            let _ana = ana;
            panic!("on purpose");
        });
        assert!(failed.await.is_err());
        time::sleep(HOLD / 2).await;
        let rooms = waiting(&mut to_ben);
        assert_eq!(rooms.len(), 1);
        assert!(rooms[0].contains(r#""connected":false"#) && rooms[0].contains(r#""host":0"#));
        time::sleep(HOLD).await;
        let rooms = waiting(&mut to_ben);
        assert_eq!(rooms.len(), 1);
        assert!(rooms[0].contains(r#""host":1"#), "{}", rooms[0]);
        drop(ben);
    }
}
