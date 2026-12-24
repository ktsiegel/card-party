//! What players tell us about the game. Anyone can send it, but only someone with the key can read it.
//! The page for that is `client/feedback.html`: its link has the key after `#`, which browsers never
//! send with the address, and the page sends it in a header.

use crate::saved_games::Error;
use crate::socket::{Server, only};
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::SystemTime;
use tokio::time::Instant;

/// In characters. The page has the first two limits as well.
const LONGEST_TEXT: usize = 2000;
const LONGEST_DEVICE: usize = 300;
/// For the player's and the variant's name, which are shorter anywhere else.
const LONGEST_NAME: usize = 100;
/// The most bytes of a request. Every character can take 6, as in `\u0001`.
pub const MAX_BYTES: usize = 16 * 1024;
/// So that a short key can't be used by mistake, as there is no limit on guesses.
const SHORTEST_KEY: usize = 32;

/// As the page sends it. Nothing in it is checked to be true, not even the name.
#[derive(Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Feedback {
    pub text: String,
    /// Empty if the player hasn't given one yet.
    pub player: String,
    /// The one being played, or empty outside a game.
    pub variant: String,
    /// The browser's own description, and the size of the window.
    pub device: String,
}

/// Feedback as it is read.
#[derive(Debug, Serialize)]
pub struct Entry {
    pub id: i64,
    /// Unix time in seconds.
    pub sent_at: i64,
    /// Of the game: the commit that was put online.
    pub version: String,
    #[serde(flatten)]
    pub feedback: Feedback,
}

impl Feedback {
    fn read(json: &[u8]) -> Option<Self> {
        let feedback: Self = serde_json::from_slice(json).ok()?;
        let fits = |text: &str, longest| text.chars().count() <= longest;
        let fine = !feedback.text.trim().is_empty()
            && fits(&feedback.text, LONGEST_TEXT)
            && fits(&feedback.player, LONGEST_NAME)
            && fits(&feedback.variant, LONGEST_NAME)
            && fits(&feedback.device, LONGEST_DEVICE);
        fine.then_some(feedback)
    }
}

/// What opens the list. It has no `Debug`, so that it can't be logged by mistake.
pub struct Key([u8; 32]);

impl Key {
    /// `None` if it is too short.
    pub fn new(key: &str) -> Option<Self> {
        (key.len() >= SHORTEST_KEY).then(|| Self::hash(key))
    }

    /// Hashes take the same time to compare, however much of a guess is right.
    fn hash(key: &str) -> Self {
        Self(Sha256::digest(key).into())
    }

    fn opens(&self, headers: &HeaderMap) -> bool {
        only(headers, header::AUTHORIZATION.as_str())
            .and_then(|value| value.strip_prefix("Bearer "))
            .is_some_and(|key| Self::hash(key).0 == self.0)
    }
}

/// Answers `POST /feedback/entries`.
pub async fn add(
    State(server): State<Arc<Server>>,
    ConnectInfo(connection): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> StatusCode {
    if only(&headers, header::ORIGIN.as_str()) != Some(&server.origin) {
        return StatusCode::FORBIDDEN;
    }
    let Some(address) = server.address(connection, &headers) else {
        return StatusCode::BAD_REQUEST;
    };
    let Some(feedback) = Feedback::read(&body) else {
        return StatusCode::BAD_REQUEST;
    };
    if !server.doors().feedback(address, Instant::now().into_std()) {
        return StatusCode::TOO_MANY_REQUESTS;
    }
    let version = server.version.clone();
    let added = server.with_live(move |live, _| {
        live.store()
            .add_feedback(&feedback, &version, SystemTime::now())
    });
    match added.await {
        Ok(Ok(true)) => StatusCode::NO_CONTENT,
        Ok(Ok(false)) => {
            eprintln!("Refused feedback: there is too much of it. Delete some");
            StatusCode::INSUFFICIENT_STORAGE
        }
        Ok(Err(error)) => {
            eprintln!("Couldn't save feedback: {error}");
            StatusCode::INTERNAL_SERVER_ERROR
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

/// Answers `GET /feedback/entries`, with the newest first.
pub async fn list(State(server): State<Arc<Server>>, headers: HeaderMap) -> Response {
    if !server
        .feedback_key
        .as_ref()
        .is_some_and(|key| key.opens(&headers))
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let json = server.with_live(|live, _| {
        let entries = live.store().feedback()?;
        Ok::<_, Error>(serde_json::to_string(&entries).expect("feedback is always valid JSON"))
    });
    match json.await {
        Ok(Ok(json)) => {
            let headers = [
                (header::CONTENT_TYPE, "application/json"),
                (header::CACHE_CONTROL, "no-store"),
            ];
            (headers, json).into_response()
        }
        Ok(Err(error)) => {
            eprintln!("Couldn't read the feedback: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
