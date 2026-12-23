//! Answers HTTP connections. `axum::serve` does the same, but it lets a connection stay open forever
//! without a whole request, and has no limit on them.

use axum::extract::connect_info::ConnectInfo;
use axum::serve::Listener;
use axum::{Extension, Router};
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::Semaphore;

/// Open connections, not counting WebSockets, which `limits::Doors` counts. The next ones wait.
/// Together they must stay below the usual limit of 1,024 open files, or saving a move would fail.
const CONNECTIONS: usize = 300;
/// How long a connection may take to send the headers of a request, or stay idle before the next.
const HEADERS: Duration = Duration::from_secs(10);
/// The most that is kept of what was received. A request with longer headers is refused.
const BUFFER: usize = 16 * 1024;

/// Runs until the server stops.
pub async fn serve(mut listener: TcpListener, router: Router) {
    let slots = Arc::new(Semaphore::new(CONNECTIONS));
    let mut http = http1::Builder::new();
    http.timer(TokioTimer::new())
        .header_read_timeout(HEADERS)
        .max_buf_size(BUFFER);
    loop {
        let slot = slots.clone().acquire_owned().await;
        // This also waits a little after an error, such as too many open files.
        let (connection, address) = Listener::accept(&mut listener).await;
        // Otherwise, a small message can wait until the browser has confirmed the one before.
        let _ = connection.set_nodelay(true);
        let router = router.clone().layer(Extension(ConnectInfo(address)));
        let service = TowerToHyperService::new(router);
        let connection = http.serve_connection(TokioIo::new(connection), service);
        tokio::spawn(async move {
            // An error only means that the browser is gone, or sent nonsense.
            let _ = connection.with_upgrades().await;
            drop(slot); // Also when it has become a WebSocket.
        });
    }
}
