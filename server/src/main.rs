//! The server program. Its settings are environment variables:
//! - `HANABI_ADDRESS`: the address and port to listen on. Default: 127.0.0.1:8080.
//! - `HANABI_SITE`: the folder of the built client. Default: ../client/dist.

use axum::Router;
use axum::middleware::map_response;
use axum::routing::get;
use hanabi_server::site;
use std::error::Error;
use std::path::Path;
use tokio::net::TcpListener;

fn main() -> Result<(), Box<dyn Error>> {
    // One thread is enough, as the hosted server has only one processor.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    runtime.block_on(run())
}

async fn run() -> Result<(), Box<dyn Error>> {
    let folder = setting("HANABI_SITE", "../client/dist")?;
    let site = site::load(Path::new(&folder))
        .map_err(|error| format!("can't read the site in {folder}: {error}"))?;
    let address = setting("HANABI_ADDRESS", "127.0.0.1:8080")?;
    let listener = TcpListener::bind(&address)
        .await
        .map_err(|error| format!("can't listen on {address}: {error}"))?;
    let address = listener.local_addr()?;

    let router = Router::new()
        .route("/health", get("ok"))
        .fallback(site)
        .layer(map_response(site::add_security_headers));
    eprintln!("Listening on http://{address}");
    axum::serve(listener, router).await?;
    Ok(())
}

fn setting(name: &str, default: &str) -> Result<String, Box<dyn Error>> {
    match std::env::var(name) {
        Err(std::env::VarError::NotPresent) => Ok(default.to_owned()),
        value => Ok(value.map_err(|error| format!("{name}: {error}"))?),
    }
}
