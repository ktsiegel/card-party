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
use tokio::time;

/// Open connections, not counting WebSockets, which `limits::Doors` counts. The next ones wait.
/// Together they must stay below the usual limit of 1,024 open files, or saving a move would fail.
const CONNECTIONS: usize = 300;
/// How long a connection may take to send the headers of a request, or stay idle before the next.
const HEADERS: Duration = Duration::from_secs(10);
/// The most that is kept of what was received. A request with longer headers is refused.
const BUFFER: usize = 16 * 1024;

/// How long a connection may last in all, with everything that it asks for. Otherwise, one that never
/// reads its answers would keep its place. A WebSocket may last longer.
pub const LONGEST: Duration = Duration::from_secs(60);

/// Runs until the server stops. `longest` is `LONGEST`, except in tests.
pub async fn serve(mut listener: TcpListener, router: Router, longest: Duration) {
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
            // This ends when it becomes a WebSocket, too. An error only means that the browser is
            // gone or too slow, or sent nonsense.
            let _ = time::timeout(longest, connection.with_upgrades()).await;
            drop(slot);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::ws::WebSocketUpgrade;
    use axum::routing::get;
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    use tungstenite::Message;

    const LIMIT: Duration = Duration::from_millis(300);
    /// More than the system's own buffers hold.
    const LARGE: usize = 50_000_000;

    /// A server with a large file, and a WebSocket that sends back one message.
    async fn start() -> SocketAddr {
        let echo = async |upgrade: WebSocketUpgrade| {
            upgrade.on_upgrade(async |mut socket| {
                let message = socket.recv().await.unwrap().unwrap();
                socket.send(message).await.unwrap();
            })
        };
        let router = Router::new()
            .route("/large", get(async || vec![b'x'; LARGE]))
            .route("/socket", get(echo));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(serve(listener, router, LIMIT));
        address
    }

    fn connect(address: SocketAddr) -> TcpStream {
        let connection = TcpStream::connect(address).unwrap();
        let limit = Some(Duration::from_secs(10));
        connection.set_read_timeout(limit).unwrap();
        connection
    }

    #[tokio::test]
    async fn a_connection_that_reads_nothing_ends() {
        let address = start().await;
        let received = tokio::task::spawn_blocking(move || {
            let mut connection = connect(address);
            connection
                .write_all(b"GET /large HTTP/1.1\r\nHost: x\r\n\r\n")
                .unwrap();
            std::thread::sleep(LIMIT * 3);
            // What was on its way still comes, and then the end.
            let mut received = vec![];
            let _ = connection.read_to_end(&mut received);
            received.len()
        });
        let received = received.await.unwrap();
        assert!((1..LARGE).contains(&received), "{received}");
    }

    #[tokio::test]
    async fn a_websocket_outlives_the_limit() {
        let address = start().await;
        let echo = tokio::task::spawn_blocking(move || {
            let url = format!("ws://{address}/socket");
            let (mut socket, _) = tungstenite::client(url, connect(address)).ok().unwrap();
            std::thread::sleep(LIMIT * 3);
            socket.send(Message::text("still here")).unwrap();
            socket.read().unwrap()
        });
        assert_eq!(echo.await.unwrap(), Message::text("still here"));
    }
}
