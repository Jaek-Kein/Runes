mod bridge;
mod http;
#[cfg(windows)]
mod job;
mod watch;
mod workspace;

use bridge::Options;
use std::io::{self, Write};
use std::sync::Arc;
use std::thread;
use tiny_http::Server;
use workspace::Workspace;

pub fn serve(args: impl Iterator<Item = std::ffi::OsString>) -> Result<(), String> {
    let options = Options::parse(args)?;
    #[cfg(windows)]
    job::attach().map_err(|e| format!("Cannot manage workspace process lifetime: {e}"))?;
    let server = Arc::new(Server::http(("127.0.0.1", options.port)).map_err(|e| e.to_string())?);
    let address = Arc::new(server.server_addr().to_string());
    let workspace = Arc::new(Workspace::new(options));
    // Register watches first so edits during the initial snapshot are queued.
    let changes = watch::start(&workspace.options)?;
    workspace.refresh().map_err(|e| e.message)?;
    changes.refresh_in_background(Arc::clone(&workspace));
    for _ in 0..4 {
        let server = Arc::clone(&server);
        let workspace = Arc::clone(&workspace);
        let address = Arc::clone(&address);
        thread::spawn(move || {
            for request in server.incoming_requests() {
                http::serve(request, &workspace, &address);
            }
        });
    }
    println!("Runes workspace: http://{address}");
    io::stdout().flush().map_err(|e| e.to_string())?;
    loop {
        thread::park();
    }
}
