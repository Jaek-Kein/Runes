use crate::bridge::Failure;
use crate::workspace::Workspace;
use serde_json::{json, Value};
use std::io::{Cursor, Read, Write};
use std::sync::Arc;
use std::thread;
use tiny_http::{Header, Method, Request, Response, StatusCode};

const MAX_BODY: usize = 256 * 1024;
const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str())
}

fn allowed(request: &Request, address: &str) -> bool {
    header(request, "Host") == Some(address)
        && header(request, "Origin").is_none_or(|v| v == format!("http://{address}"))
}

struct Body {
    status: u16,
    mime: &'static str,
    len: usize,
    reader: Box<dyn Read + Send>,
}

impl Body {
    fn bytes<B: AsRef<[u8]> + Send + 'static>(status: u16, mime: &'static str, bytes: B) -> Self {
        Self {
            status,
            mime,
            len: bytes.as_ref().len(),
            reader: Box::new(Cursor::new(bytes)),
        }
    }

    fn json(status: u16, data: &Value) -> Self {
        Self::bytes(
            status,
            "application/json; charset=utf-8",
            serde_json::to_vec(data).expect("JSON value"),
        )
    }

    fn send(self, request: Request) {
        let headers = [
            ("Content-Type", self.mime),
            ("Cache-Control", "no-store"),
            ("Content-Security-Policy", CSP),
            ("X-Content-Type-Options", "nosniff"),
        ]
        .into_iter()
        .map(|(k, v)| Header::from_bytes(k, v).expect("static HTTP header"))
        .collect();
        let response = Response::new(
            StatusCode(self.status),
            headers,
            self.reader,
            Some(self.len),
            None,
        );
        let _ = request.respond(response);
    }
}

fn asset(route: &str) -> Option<Body> {
    let (mime, bytes): (&str, &[u8]) = match route {
        "/" | "/index.html" => (
            "text/html; charset=utf-8",
            include_bytes!("../../web/index.html"),
        ),
        "/workspace.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../web/workspace.css"),
        ),
        "/app.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../web/app.js"),
        ),
        "/graph.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../web/graph.js"),
        ),
        "/ui.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../web/ui.js"),
        ),
        "/proposals.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../web/proposals.js"),
        ),
        "/codex.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../web/codex.js"),
        ),
        _ => return None,
    };
    Some(Body::bytes(200, mime, bytes))
}

fn route(request: &mut Request, workspace: &Workspace) -> Result<Body, Failure> {
    let target = request.url().to_owned();
    let (path, query) = target.split_once('?').unwrap_or((&target, ""));
    if request.method() == &Method::Get {
        return match path {
            "/api/codex/sessions" => Ok(Body::json(
                200,
                &workspace.options.invoke("sessions", None, None)?.value,
            )),
            "/api/workspace" => Ok(Body::bytes(
                200,
                "application/json; charset=utf-8",
                workspace.cached()?,
            )),
            "/api/source" => {
                let name = form_urlencoded::parse(query.as_bytes())
                    .find(|(key, _)| key == "file")
                    .map(|(_, value)| value)
                    .ok_or_else(|| Failure::new(404, "Select a graph file"))?;
                Ok(Body::json(200, &workspace.source(&name)?))
            }
            _ => asset(path).ok_or_else(|| Failure::new(404, "Unknown workspace resource")),
        };
    }
    if request.method() != &Method::Post {
        return Err(Failure::new(405, "Unsupported method"));
    }
    let (action, id) = if path == "/api/proposals" {
        ("create", None)
    } else {
        let suffix = path.strip_prefix("/api/proposals/").unwrap_or("");
        let (action, id) = match suffix.strip_suffix("/send") {
            Some(id) => ("send", id),
            None => ("update", suffix),
        };
        if id.is_empty() || id.contains('/') {
            return Err(Failure::new(404, "Unknown proposal route"));
        }
        (action, Some(id))
    };
    if !header(request, "Content-Type").is_some_and(|v| {
        v.split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("application/json")
    }) {
        return Err(Failure::new(
            415,
            "Use application/json for proposal updates",
        ));
    }
    if request.body_length().is_some_and(|n| n > MAX_BODY) {
        return Err(Failure::new(413, "Proposal exceeds 256 KiB"));
    }
    let mut body = Vec::new();
    request
        .as_reader()
        .take((MAX_BODY + 1) as u64)
        .read_to_end(&mut body)
        .map_err(|e| Failure::new(400, e.to_string()))?;
    if body.len() > MAX_BODY {
        return Err(Failure::new(413, "Proposal exceeds 256 KiB"));
    }
    serde_json::from_slice::<Value>(&body).map_err(|_| Failure::new(400, "Invalid JSON"))?;
    let result = workspace.mutate(action, id, &body)?;
    Ok(Body::json(if id.is_some() { 200 } else { 201 }, &result))
}

pub fn serve(mut request: Request, workspace: &Arc<Workspace>, address: &str) {
    if !allowed(&request, address) {
        Body::json(403, &json!({ "error": "Use the local workspace address" })).send(request);
        return;
    }
    if request.method() == &Method::Get && request.url().split('?').next() == Some("/api/events") {
        let workspace = Arc::clone(workspace);
        thread::spawn(move || {
            let mut out = request.into_writer();
            let headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            let mut seen = 0;
            if out.write_all(headers.as_bytes()).is_err() {
                return;
            }
            loop {
                let (revision, event) = workspace.next_event(seen);
                if out
                    .write_all(event.as_bytes())
                    .and_then(|_| out.flush())
                    .is_err()
                {
                    break;
                }
                seen = revision;
            }
        });
        return;
    }
    route(&mut request, workspace)
        .unwrap_or_else(|e| Body::json(e.status, &json!({ "error": e.message })))
        .send(request);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_only_embedded_browser_assets() {
        assert!(asset("/graph.js").unwrap().len > 0);
        assert!(asset("/../viewer/Cargo.toml").is_none());
        assert!(asset("/.runes/proposals").is_none());
    }
}
