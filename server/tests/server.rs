//! Runs the real server program, and talks to it over the network.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};

/// A running server, with a folder of its own that is removed at the end.
struct Server {
    process: Child,
    address: String,
    folder: PathBuf,
}

impl Server {
    /// `name` must be different in every test.
    fn start(name: &str) -> Self {
        let folder = std::env::temp_dir().join(format!("hanabi-{name}-{}", std::process::id()));
        let assets = folder.join("site/assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(folder.join("site/index.html"), "<p>Hanabi</p>").unwrap();
        std::fs::write(assets.join("index-1a2b.js"), "start()").unwrap();
        std::fs::write(assets.join("index-3c4d.css"), "p {}").unwrap();
        std::fs::write(folder.join("private.txt"), "private").unwrap();

        let mut process = Command::new(env!("CARGO_BIN_EXE_hanabi-server"))
            .env("HANABI_ADDRESS", "127.0.0.1:0")
            .env("HANABI_SITE", folder.join("site"))
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut log = BufReader::new(process.stderr.take().unwrap()).lines();
        let line = log.next().unwrap().unwrap();
        let address = line
            .strip_prefix("Listening on http://")
            .unwrap()
            .to_owned();
        Self {
            process,
            address,
            folder,
        }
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
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
        let _ = std::fs::remove_dir_all(&self.folder);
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
            "frame-ancestors 'none'\r\n",
            "x-content-type-options: nosniff\r\n",
            "referrer-policy: no-referrer\r\n",
        ] {
            assert!(answer.contains(header), "{path}: {answer}");
        }
        for unsafe_source in ["unsafe-", "*", "http:", "https:"] {
            assert!(!answer.contains(unsafe_source), "{path}: {answer}");
        }
    }
}
