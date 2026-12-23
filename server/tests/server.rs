//! Runs the real server program, and talks to it over the network.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, Command, Stdio};

/// A running server, with a folder of its own that is removed at the end.
struct Server {
    process: Child,
    address: String,
    folder: PathBuf,
    /// Kept open, as the server would fail to log anything after it closes.
    _log: Option<BufReader<ChildStderr>>,
}

impl Server {
    /// `name` must be different in every test.
    fn start(name: &str) -> Self {
        Self::try_start(name, |_| {}).unwrap_or_else(|line| panic!("{line}"))
    }

    /// Starts after `change` has changed the site's folder. If that fails, returns what it logged.
    fn try_start(name: &str, change: impl FnOnce(&Path)) -> Result<Self, String> {
        let folder = std::env::temp_dir().join(format!("hanabi-{name}-{}", std::process::id()));
        let site = folder.join("site");
        std::fs::create_dir_all(site.join("assets")).unwrap();
        std::fs::write(site.join("index.html"), "<p>Hanabi</p>").unwrap();
        std::fs::write(site.join("assets/index-1a2b.js"), "start()").unwrap();
        std::fs::write(site.join("assets/index-3c4d.css"), "p {}").unwrap();
        std::fs::write(folder.join("private.txt"), "private").unwrap();
        change(&site);

        let mut process = Command::new(env!("CARGO_BIN_EXE_hanabi-server"))
            .env("HANABI_ADDRESS", "127.0.0.1:0")
            .env("HANABI_SITE", &site)
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut log = BufReader::new(process.stderr.take().unwrap());
        let mut server = Self {
            process,
            address: String::new(),
            folder,
            _log: None,
        };
        let mut line = String::new();
        log.read_line(&mut line).unwrap();
        let address = line.trim_end().strip_prefix("Listening on http://");
        server.address = address.ok_or(&line)?.to_owned();
        server._log = Some(log);
        Ok(server)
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
    let error = |name, change: fn(&Path)| Server::try_start(name, change).err().unwrap();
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
