use crate::bridge::{Failure, Options};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

#[derive(Default)]
struct Snapshot {
    revision: u64,
    json: Arc<[u8]>,
    files: HashSet<String>,
    problem: Option<String>,
}

pub struct Workspace {
    pub options: Options,
    // Reads and SSE never wait on an analyzer process. All snapshot writers
    // enter through this separate gate to preserve the order of source evidence.
    analysis: Mutex<()>,
    state: Mutex<Snapshot>,
    changed: Condvar,
}

impl Workspace {
    pub fn new(options: Options) -> Self {
        Self {
            options,
            analysis: Mutex::new(()),
            state: Mutex::default(),
            changed: Condvar::new(),
        }
    }

    fn publish(&self, mut snapshot: Value) -> Result<(), Failure> {
        if let Some(exe) = &self.options.desktop_exe {
            let mut handoff =
                json!({ "exe": display_path(exe), "root": display_path(&self.options.root) });
            if let Some(config) = &self.options.config {
                handoff["config"] = config.to_string_lossy().into_owned().into();
            }
            snapshot["handoff"] = handoff;
        }
        let files = snapshot["graph"]["files"]
            .as_array()
            .ok_or_else(|| Failure::internal("Snapshot has no graph file list"))?
            .iter()
            .map(|file| {
                file.as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| Failure::internal("Invalid graph file"))
            })
            .collect::<Result<_, _>>()?;
        let mut state = self.state.lock().unwrap();
        let revision = state.revision + 1;
        snapshot["revision"] = Value::String(revision.to_string());
        let bytes = serde_json::to_vec(&snapshot).map_err(|e| Failure::internal(e.to_string()))?;
        *state = Snapshot {
            revision,
            json: bytes.into(),
            files,
            problem: None,
        };
        self.changed.notify_all();
        Ok(())
    }

    pub fn problem(&self, message: String) {
        let mut state = self.state.lock().unwrap();
        state.problem = Some(message);
        state.revision += 1;
        self.changed.notify_all();
    }

    fn load(&self) -> Result<(), Failure> {
        let result = self
            .options
            .invoke("snapshot", None, None)
            .and_then(|reply| self.publish(reply.value));
        if let Err(failure) = &result {
            self.problem(failure.message.clone());
        }
        result
    }

    pub fn refresh(&self) -> Result<(), Failure> {
        let _analysis = self.analysis.lock().unwrap();
        self.load()
    }

    pub fn mutate(&self, action: &str, id: Option<&str>, body: &[u8]) -> Result<Value, Failure> {
        let _analysis = self.analysis.lock().unwrap();
        let reply = self.options.invoke(action, id, Some(body))?;
        if let Some(snapshot) = reply.snapshot {
            self.publish(snapshot)?;
        } else {
            self.load()?;
        }
        Ok(reply.value)
    }

    pub fn cached(&self) -> Result<Arc<[u8]>, Failure> {
        let state = self.state.lock().unwrap();
        if let Some(error) = &state.problem {
            return Err(Failure::new(503, error));
        }
        Ok(Arc::clone(&state.json))
    }

    pub fn source(&self, name: &str) -> Result<Value, Failure> {
        let state = self.state.lock().unwrap();
        if let Some(error) = &state.problem {
            return Err(Failure::new(503, error));
        }
        if !state.files.contains(name)
            || !Path::new(name)
                .components()
                .all(|c| matches!(c, Component::Normal(_)))
        {
            return Err(Failure::new(404, "Choose a source file in the graph"));
        }
        drop(state);
        let requested = self.options.root.join(name);
        let path = fs::canonicalize(&requested).map_err(|e| Failure::new(404, e.to_string()))?;
        if path != requested {
            return Err(Failure::new(404, "Source path has changed"));
        }
        let bytes = fs::read(path).map_err(|e| Failure::new(404, e.to_string()))?;
        Ok(json!({ "file": name, "content": String::from_utf8_lossy(&bytes) }))
    }

    // A slow or reconnected subscriber receives the latest revision directly,
    // without accumulating an unbounded message queue per browser tab.
    pub fn next_event(&self, seen: u64) -> (u64, String) {
        let state = self.state.lock().unwrap();
        let (state, _) = self
            .changed
            .wait_timeout_while(state, Duration::from_secs(15), |s| s.revision == seen)
            .unwrap();
        let event = if state.revision == seen {
            ": keep-alive\n\n".into()
        } else if let Some(error) = &state.problem {
            format!("event: problem\ndata: {}\n\n", json!({ "message": error }))
        } else {
            format!(
                "event: update\ndata: {}\n\n",
                json!({ "revision": state.revision.to_string() })
            )
        };
        (state.revision, event)
    }
}

fn display_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{unc}");
        }
        if let Some(drive) = path.strip_prefix(r"\\?\") {
            return drive.into();
        }
    }
    path.into_owned()
}
