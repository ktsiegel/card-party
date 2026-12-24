//! Serves the built client. It is read into memory at the start, so a request can only ever get one
//! of these files, whatever its path is.

use axum::body::Bytes;
use axum::extract::Request;
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{MethodRouter, get};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::{fs, io};

/// Sent with every answer. The page may only run our own code and talk to our own server, and no
/// other site may show it in a frame. `data:` is for the empty icon in index.html and
/// for small pictures, which Vite puts in the style sheet. Trusted types stop scripts from turning
/// text into HTML. The opener policy cuts the page off from a site that opened
/// it, which could otherwise change the room code in its address.
const SECURITY_HEADERS: [(HeaderName, &str); 3] = [
    (
        header::CONTENT_SECURITY_POLICY,
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; \
         connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; \
         require-trusted-types-for 'script'; trusted-types 'none'",
    ),
    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    (
        HeaderName::from_static("cross-origin-opener-policy"),
        "same-origin",
    ),
];

pub async fn add_security_headers(mut response: Response) -> Response {
    let headers = SECURITY_HEADERS.map(|(name, value)| (name, HeaderValue::from_static(value)));
    response.headers_mut().extend(headers);
    response
}

struct File {
    plain: Bytes,
    /// The same, compressed with Brotli, if the build wrote that too.
    brotli: Option<Bytes>,
}

/// Reads the site from the folder that `npm run build` writes.
pub fn load(folder: &Path) -> io::Result<MethodRouter> {
    let mut read = HashMap::new();
    read_folder(folder, "/", &mut read)?;
    let mut files = pair(read)?;
    let index = files.remove("/index.html");
    files.insert(
        "/".to_owned(),
        index.ok_or_else(|| io::Error::other("no index.html"))?,
    );
    if let Some(feedback) = files.remove("/feedback.html") {
        files.insert("/feedback".to_owned(), feedback);
    }
    let files = Arc::new(files);
    Ok(get(async move |request: Request| {
        answer(&files, request.uri().path(), request.headers())
    }))
}

/// Puts each compressed file, such as `code.js.br`, with the one that it was made from.
fn pair(mut read: HashMap<String, Bytes>) -> io::Result<HashMap<String, File>> {
    let compressed: Vec<_> = read.extract_if(|url, _| url.ends_with(".br")).collect();
    let mut files: HashMap<_, _> = read
        .into_iter()
        .map(|(url, plain)| {
            let file = File {
                plain,
                brotli: None,
            };
            (url, file)
        })
        .collect();
    for (url, brotli) in compressed {
        let file = files
            .get_mut(url.trim_end_matches(".br"))
            .ok_or_else(|| io::Error::other(format!("{url} has no original")))?;
        file.brotli = Some(brotli);
    }
    Ok(files)
}

/// Whether the browser says that it can read Brotli.
fn takes_brotli(headers: &HeaderMap) -> bool {
    let values = headers.get_all(header::ACCEPT_ENCODING).iter();
    let mut codings = values
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','));
    codings.any(|coding| {
        let (name, weight) = coding.split_once(';').unwrap_or((coding, ""));
        let weight = weight.trim().strip_prefix("q=").unwrap_or("1");
        // A weight of 0 means "not this one".
        name.trim().eq_ignore_ascii_case("br")
            && weight.trim().parse().is_ok_and(|weight: f32| weight > 0.0)
    })
}

fn read_folder(folder: &Path, url: &str, files: &mut HashMap<String, Bytes>) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let url = format!("{url}{}", entry.file_name().display());
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            read_folder(&entry.path(), &format!("{url}/"), files)?;
        } else if file_type.is_file() {
            files.insert(url, fs::read(entry.path())?.into());
        } else {
            // A link could publish a file from outside the folder.
            return Err(io::Error::other(format!("{url} is not a file or folder")));
        }
    }
    Ok(())
}

fn answer(files: &HashMap<String, File>, path: &str, asked: &HeaderMap) -> Response {
    let Some(file) = files.get(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let content_type = match path.rsplit('.').next() {
        Some("/" | "/feedback" | "html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("webp") => "image/webp",
        _ => "application/octet-stream",
    };
    // Vite puts a hash of the content in the names of these files, so they never change.
    let cache = if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let headers = [
        (header::CONTENT_TYPE, content_type),
        (header::CACHE_CONTROL, cache),
    ];
    let Some(brotli) = &file.brotli else {
        return (headers, file.plain.clone()).into_response();
    };
    // Tells anything that keeps answers that this one depends on the browser.
    let vary = [(header::VARY, "accept-encoding")];
    if takes_brotli(asked) {
        let encoding = [(header::CONTENT_ENCODING, "br")];
        (headers, vary, encoding, brotli.clone()).into_response()
    } else {
        (headers, vary, file.plain.clone()).into_response()
    }
}
