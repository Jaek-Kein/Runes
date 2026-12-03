use rfd::{FileDialog, MessageDialog, MessageLevel};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

struct Session {
    child: Child,
    url: Url,
    root: PathBuf,
    config: Option<PathBuf>,
}

impl Session {
    fn start(root: &Path, config: Option<&Path>) -> Result<Self, String> {
        if !root.is_dir() {
            return Err(format!(
                "Choose an existing project folder: {}",
                root.display()
            ));
        }
        let mut command = Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
        command
            .arg("--workspace-child")
            .arg(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if let Some(config) = config {
            command.arg("--config").arg(config);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        let mut ready = String::new();
        let stdout = child.stdout.take().expect("workspace stdout was piped");
        let read = BufReader::new(stdout).read_line(&mut ready);
        let url = ready
            .trim()
            .strip_prefix("Runes workspace: ")
            .and_then(|text| Url::parse(text).ok());
        if let Some(url) = url.filter(|url| {
            url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port().is_some()
        }) {
            return Ok(Self {
                child,
                url,
                root: root.to_owned(),
                config: config.map(Path::to_owned),
            });
        }
        drop(child.stdin.take());
        let _ = child.wait();
        if let Some(error) = ready.trim().strip_prefix("Workspace error: ") {
            return Err(error.into());
        }
        Err(read.err().map_or_else(
            || "The workspace server exited before it was ready.".into(),
            |e| e.to_string(),
        ))
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // Closing the lifetime pipe also releases the listener after an abnormal
        // parent exit. Wait here so switching projects immediately releases it.
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct Desktop {
    active: Mutex<Option<Session>>,
    opening: AtomicBool,
    closed: AtomicBool,
}

fn welcome_origin(url: &Url) -> bool {
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https")
            && url.host_str() == Some("tauri.localhost")
            && url.port().is_none())
}

impl Desktop {
    fn open(self: &Arc<Self>, app: AppHandle, root: Option<PathBuf>, config: Option<PathBuf>) {
        if self.opening.swap(true, Ordering::SeqCst) {
            return;
        }
        let state = Arc::clone(self);
        thread::spawn(move || {
            if let Some(window) = app.get_webview_window("main") {
                let root = root.or_else(|| {
                    FileDialog::new()
                        .set_parent(&window)
                        .set_title("Open a Runes project")
                        .pick_folder()
                });
                if let Some(root) = root {
                    let old_title = window.title().unwrap_or_else(|_| "Runes".into());
                    let _ = window.set_title("Opening project… · Runes");
                    let _ = window.eval(
                        "document.getElementById('status')?.replaceChildren('Opening workspace…')",
                    );
                    let result = Session::start(&root, config.as_deref()).and_then(|session| {
                        let url = session.url.clone();
                        let previous = {
                            let mut active = state.active.lock().unwrap();
                            if state.closed.load(Ordering::SeqCst) {
                                return Ok(());
                            }
                            active.replace(session)
                        };
                        if let Err(error) = window.navigate(url) {
                            *state.active.lock().unwrap() = previous;
                            return Err(error.to_string());
                        }
                        let name = root
                            .file_name()
                            .unwrap_or(root.as_os_str())
                            .to_string_lossy();
                        let _ = window.set_title(&format!("{name} · Runes"));
                        drop(previous);
                        Ok(())
                    });
                    if let Err(error) = result {
                        if !state.closed.load(Ordering::SeqCst) {
                            let _ = window.set_title(&old_title);
                            let _ = window
                                .eval("document.getElementById('status')?.replaceChildren('')");
                            MessageDialog::new()
                                .set_parent(&window)
                                .set_level(MessageLevel::Error)
                                .set_title("Could not open project")
                                .set_description(error)
                                .show();
                        }
                    }
                }
            }
            state.opening.store(false, Ordering::SeqCst);
        });
    }

    fn install_skill(&self, app: AppHandle) {
        let selected = self
            .active
            .lock()
            .unwrap()
            .as_ref()
            .map(|s| (s.root.clone(), s.config.clone()));
        thread::spawn(move || {
            let Some(window) = app.get_webview_window("main") else {
                return;
            };
            let selected = selected.or_else(|| {
                FileDialog::new()
                    .set_parent(&window)
                    .set_title("Install the Runes agent skill into a project")
                    .pick_folder()
                    .map(|root| (root, None))
            });
            if let Some((root, config)) = selected {
                let (level, title, message) =
                    match crate::skill::install(&root, false, config.as_deref()) {
                        Ok(message) => (MessageLevel::Info, "Runes agent skill installed", message),
                        Err(error) => (MessageLevel::Error, "Could not install agent skill", error),
                    };
                MessageDialog::new()
                    .set_parent(&window)
                    .set_level(level)
                    .set_title(title)
                    .set_description(message)
                    .show();
            }
        });
    }
}

pub fn run(initial: Option<PathBuf>, config: Option<PathBuf>) -> Result<(), String> {
    let state = Arc::new(Desktop::default());
    tauri::Builder::default()
        .setup(move |app| {
            let open = MenuItem::with_id(
                app,
                "open-project",
                "Open project folder…",
                true,
                Some("CmdOrCtrl+O"),
            )?;
            let install = MenuItem::with_id(
                app,
                "install-skill",
                "Install agent skill…",
                true,
                None::<&str>,
            )?;
            let file = Submenu::with_items(app, "File", true, &[&open, &install])?;
            app.set_menu(Menu::with_items(app, &[&file])?)?;
            let menu_state = Arc::clone(&state);
            app.on_menu_event(move |app, event| match event.id().as_ref() {
                "open-project" => menu_state.open(app.clone(), None, None),
                "install-skill" => menu_state.install_skill(app.clone()),
                _ => {}
            });
            let nav_state = Arc::clone(&state);
            let app_handle = app.handle().clone();
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("Runes")
                    .inner_size(1280.0, 800.0)
                    .min_inner_size(700.0, 520.0)
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .on_navigation(move |url| {
                        if welcome_origin(url) {
                            if url.path() == "/open-project" {
                                nav_state.open(app_handle.clone(), None, None);
                                return false;
                            }
                            if url.path() == "/install-skill" {
                                nav_state.install_skill(app_handle.clone());
                                return false;
                            }
                            return matches!(url.path(), "/" | "/index.html");
                        }
                        nav_state
                            .active
                            .lock()
                            .unwrap()
                            .as_ref()
                            .is_some_and(|s| s.url.origin() == url.origin())
                    })
                    .build()?;
            let close_state = Arc::clone(&state);
            window.on_window_event(move |event| {
                if matches!(event, WindowEvent::Destroyed) {
                    close_state.closed.store(true, Ordering::SeqCst);
                    let session = close_state.active.lock().unwrap().take();
                    drop(session);
                }
            });
            if initial.is_some() || config.is_some() {
                state.open(app.handle().clone(), initial, config);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .map_err(|e| e.to_string())
}
