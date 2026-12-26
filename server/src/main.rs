//! The server program. Its settings are environment variables:
//! - `HANABI_ADDRESS`: the address and port to listen on. Default: 127.0.0.1:8080.
//! - `HANABI_ORIGIN`: the site's address, without a slash at the end, such as https://example.com.
//!   If it has several, they are separated by commas, without spaces. Only pages from there can
//!   connect. Default: http:// and the address that it listens on.
//! - `HANABI_SITE`: the folder of the built client. Default: ../client/dist.
//! - `HANABI_SAVES`: the file of the saved games. Default: games.db.
//! - `HANABI_FEEDBACK_KEY`: what opens the players' feedback, at least 32 characters. It is a secret.
//!   Default: none, and then nobody can read the feedback, but players can still send it.
//! - `HANABI_VERSION`: the commit that is running, which is saved with feedback. Default: empty.
//! - `HANABI_BEHIND_FLY`: "true" if every request comes through Fly.io's proxy, which then says what
//!   each player's address is. Anywhere else, players could make up their address. Default: "false".

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::middleware::map_response;
use axum::routing::get;
use hanabi_server::feedback;
use hanabi_server::http;
use hanabi_server::live::Live;
use hanabi_server::saved_games::SavedGames;
use hanabi_server::site;
use hanabi_server::socket::{self, Server};
use std::error::Error;
use std::io;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Instant;

fn main() -> Result<(), Box<dyn Error>> {
    // One thread is enough, as the hosted server has only one processor.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        // For the work that blocks. More threads would only wait for each other, as it is all
        // behind one lock.
        .max_blocking_threads(1)
        .build()?;
    runtime.block_on(run())
}

async fn run() -> Result<(), Box<dyn Error>> {
    let folder = setting("HANABI_SITE", "../client/dist")?;
    let site = site::load(Path::new(&folder))
        .map_err(|error| format!("can't read the site in {folder}: {error}"))?;
    let saves = setting("HANABI_SAVES", "games.db")?;
    let live = SavedGames::open(Path::new(&saves))
        .and_then(|store| Live::restore(store, Instant::now()))
        .map_err(|error| {
            format!("can't read {saves}: {error}. If it is damaged, move it away and start again")
        })?;
    let behind_fly = setting("HANABI_BEHIND_FLY", "false")?;
    let behind_fly = behind_fly
        .parse()
        .map_err(|_| "HANABI_BEHIND_FLY must be true or false")?;
    let feedback_key = match setting("HANABI_FEEDBACK_KEY", "")?.as_str() {
        "" => None,
        key => Some(feedback::Key::new(key).ok_or("HANABI_FEEDBACK_KEY is too short")?),
    };
    let address = setting("HANABI_ADDRESS", "127.0.0.1:8080")?;
    let listener = address
        .parse()
        .map_err(io::Error::other)
        .and_then(http::listen)
        .map_err(|error| format!("can't listen on {address}: {error}"))?;
    let address = listener.local_addr()?;

    let server = Arc::new(Server {
        live: Mutex::new(live),
        doors: Mutex::default(),
        origins: setting("HANABI_ORIGIN", &format!("http://{address}"))?
            .split(',')
            .map(str::to_owned)
            .collect(),
        behind_fly,
        feedback_key,
        version: setting("HANABI_VERSION", "")?,
    });
    tokio::spawn(server.clone().clean_up());
    tokio::spawn(server.clone().after_restore());
    let router = Router::new()
        .route("/health", get("ok"))
        .route("/socket", get(socket::open))
        .route(
            "/feedback/entries",
            get(feedback::list)
                .post(feedback::add)
                .layer(DefaultBodyLimit::max(feedback::MAX_BYTES)),
        )
        .fallback_service(site)
        .layer(map_response(site::add_security_headers))
        .with_state(server);
    eprintln!("Listening on http://{address}");
    http::serve(listener, router, http::LONGEST).await;
    Ok(())
}

fn setting(name: &str, default: &str) -> Result<String, Box<dyn Error>> {
    match std::env::var(name) {
        Err(std::env::VarError::NotPresent) => Ok(default.to_owned()),
        value => Ok(value.map_err(|error| format!("{name}: {error}"))?),
    }
}
