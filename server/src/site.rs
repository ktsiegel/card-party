//! Serves the built client. It is read into memory at the start, so a request can only ever get one
//! of these files, whatever its path is.

use axum::body::Bytes;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, StatusCode, header};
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

/// Reads the site from the folder that `npm run build` writes.
pub fn load(folder: &Path) -> io::Result<MethodRouter> {
    let mut files = HashMap::new();
    read_folder(folder, "/", &mut files)?;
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
        answer(&files, request.uri().path())
    }))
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

fn answer(files: &HashMap<String, Bytes>, path: &str) -> Response {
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
    (headers, file.clone()).into_response()
}
