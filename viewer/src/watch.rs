use crate::bridge::Options;
use crate::workspace::Workspace;
use notify::event::{MetadataKind, ModifyKind};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

const IGNORE: &[&str] = &[
    "node_modules",
    ".git",
    "dist",
    "build",
    "coverage",
    ".next",
    ".nuxt",
    ".agents",
    ".codex",
    ".turbo",
    ".runes",
    "target",
    "vendor",
];

struct Scope {
    root: PathBuf,
    config: PathBuf,
    includes: Vec<PathBuf>,
    excludes: Vec<PathBuf>,
}

impl Scope {
    fn new(options: &Options) -> Self {
        let root = options.root.clone();
        let config = root.join(
            options
                .config
                .as_deref()
                .unwrap_or(Path::new("runes.config.json")),
        );
        // Normalize just the parent so a replace-by-rename remains observable.
        let config = config
            .parent()
            .and_then(|p| p.canonicalize().ok())
            .and_then(|p| config.file_name().map(|name| p.join(name)))
            .unwrap_or(config);
        let mut scope = Self {
            root,
            config,
            includes: Vec::new(),
            excludes: Vec::new(),
        };
        scope.reload();
        scope
    }

    fn reload(&mut self) {
        // The analyzer owns config validation. Keep the root and config parent
        // watched even while an editor is saving a temporarily invalid config.
        let config = fs::read_to_string(&self.config)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(s.trim_start_matches('\u{feff}')).ok());
        let paths = |key: &str| {
            Some(
                config
                    .as_ref()?
                    .get(key)?
                    .as_array()?
                    .iter()
                    .filter_map(|item| {
                        let value = Path::new(item.as_str()?);
                        let mut path = self.root.clone();
                        for component in value.components() {
                            match component {
                                Component::Normal(name) => path.push(name),
                                Component::CurDir => {}
                                Component::ParentDir if path != self.root => {
                                    path.pop();
                                }
                                _ => return None,
                            }
                        }
                        Some(path)
                    })
                    .collect::<Vec<_>>(),
            )
        };
        self.includes = paths("include").unwrap_or_else(|| vec![self.root.clone()]);
        self.excludes = paths("exclude").unwrap_or_default();
    }

    fn ignored(&self, path: &Path) -> bool {
        let Ok(local) = path.strip_prefix(&self.root) else {
            return true;
        };
        local.components().any(|c| {
            c.as_os_str()
                .to_str()
                .is_some_and(|name| IGNORE.contains(&name))
        }) || self
            .excludes
            .iter()
            .any(|excluded| path.starts_with(excluded))
    }

    fn directories(&self) -> HashSet<PathBuf> {
        let mut dirs = HashSet::from([self.root.clone()]);
        if let Some(parent) = self.config.parent() {
            dirs.insert(parent.into());
        }
        let metadata = self.root.join(".runes");
        for dir in [&metadata, &metadata.join("proposals")] {
            if !plain_directory(dir) {
                break;
            }
            dirs.insert(dir.clone());
        }
        let mut todo = Vec::new();
        for include in &self.includes {
            let Ok(parts) = include.strip_prefix(&self.root) else {
                continue;
            };
            let mut path = self.root.clone();
            for part in parts.components() {
                path.push(part);
                if self.ignored(&path) || !plain_directory(&path) {
                    break;
                }
                dirs.insert(path.clone());
            }
            if path == *include && !self.ignored(include) && plain_directory(include) {
                todo.push(include.clone());
            }
        }
        let mut visited = HashSet::new();
        while let Some(dir) = todo.pop() {
            if !visited.insert(dir.clone()) {
                continue;
            }
            dirs.insert(dir.clone());
            let Ok(children) = fs::read_dir(&dir) else {
                continue;
            };
            for child in children.flatten() {
                let path = child.path();
                if !self.ignored(&path) && child.file_type().is_ok_and(|kind| kind.is_dir()) {
                    todo.push(path);
                }
            }
        }
        dirs
    }

    // Returns (refresh analyzer, reconcile watched directories).
    fn classify(&self, path: &Path, watched: &HashSet<PathBuf>) -> (bool, bool) {
        if path == self.config {
            return (true, true);
        }
        let metadata = self.root.join(".runes");
        let proposals = metadata.join("proposals");
        if path == metadata || path == proposals {
            return (true, true);
        }
        if path.parent() == Some(&proposals) {
            return (path.extension().is_some_and(|ext| ext == "json"), false);
        }
        if self.ignored(path) {
            return (false, false);
        }
        let included = self.includes.iter().any(|item| path.starts_with(item));
        let ancestor = self.includes.iter().any(|item| item.starts_with(path));
        if (included || ancestor) && (watched.contains(path) || plain_directory(path)) {
            return (true, true);
        }
        (included && source_file(path), false)
    }
}

fn plain_directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

fn source_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    let name = name.to_ascii_lowercase();
    ![".d.ts", ".d.mts", ".d.cts"]
        .iter()
        .any(|ext| name.ends_with(ext))
        && [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]
            .iter()
            .any(|ext| name.ends_with(ext))
}

pub struct Changes {
    watcher: RecommendedWatcher,
    events: mpsc::Receiver<notify::Result<Event>>,
    scope: Scope,
    watched: HashSet<PathBuf>,
}

impl Changes {
    fn reconcile(&mut self) -> Result<(), String> {
        self.scope.reload();
        let wanted = self.scope.directories();
        for old in self.watched.difference(&wanted) {
            let _ = self.watcher.unwatch(old);
        }
        self.watched.retain(|p| wanted.contains(p));
        for new in wanted {
            if !self.watched.contains(&new) {
                match self.watcher.watch(&new, RecursiveMode::NonRecursive) {
                    Ok(()) => {
                        self.watched.insert(new);
                    }
                    Err(error) if new.exists() => {
                        return Err(format!("Cannot watch {}: {error}", new.display()))
                    }
                    Err(_) => {} // Directory removed during discovery.
                }
            }
        }
        Ok(())
    }

    fn event(&mut self, event: notify::Result<Event>, workspace: &Workspace) -> (bool, bool) {
        match event {
            Err(error) => {
                workspace.problem(format!("File watcher: {error}"));
                (true, true)
            }
            Ok(event) if event.need_rescan() || event.paths.is_empty() => (true, true),
            Ok(event) => {
                let change = event
                    .paths
                    .iter()
                    .map(|p| self.scope.classify(p, &self.watched))
                    .fold((false, false), |a, b| (a.0 || b.0, a.1 || b.1));
                if matches!(
                    event.kind,
                    EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_))
                ) {
                    // A replacement directory can have the same name by the end
                    // of the debounce window. Its predecessor's OS watch may
                    // still reference the old inode or handle.
                    for path in &event.paths {
                        if self.watched.contains(path) {
                            self.watched.retain(|dir| {
                                if !dir.starts_with(path) {
                                    return true;
                                }
                                let _ = self.watcher.unwatch(dir);
                                false
                            });
                        }
                    }
                }
                change
            }
        }
    }

    pub fn refresh_in_background(mut self, workspace: Arc<Workspace>) {
        thread::spawn(move || {
            while let Ok(first) = self.events.recv() {
                let (mut refresh, mut directories) = self.event(first, &workspace);
                if !refresh && !directories {
                    continue;
                }
                let deadline = Instant::now() + Duration::from_millis(650);
                while Instant::now() < deadline {
                    let wait = Duration::from_millis(100)
                        .min(deadline.saturating_duration_since(Instant::now()));
                    let Ok(next) = self.events.recv_timeout(wait) else {
                        break;
                    };
                    let changed = self.event(next, &workspace);
                    refresh |= changed.0;
                    directories |= changed.1;
                }
                if directories {
                    if let Err(error) = self.reconcile() {
                        workspace.problem(error);
                        continue;
                    }
                }
                if refresh {
                    let _ = workspace.refresh();
                }
            }
        });
    }
}

pub fn start(options: &Options) -> Result<Changes, String> {
    let (tx, events) = mpsc::channel();
    let watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        // The analyzer and source preview read files inside this tree themselves.
        if matches!(&event, Ok(e) if matches!(e.kind, EventKind::Access(_) | EventKind::Modify(ModifyKind::Metadata(MetadataKind::AccessTime)))) { return; }
        let _ = tx.send(event);
    }).map_err(|e| e.to_string())?;
    let mut changes = Changes {
        watcher,
        events,
        scope: Scope::new(options),
        watched: HashSet::new(),
    };
    changes.reconcile()?;
    Ok(changes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scoped_events_skip_toolchains_outputs_and_keep_proposal_commits() {
        let root = PathBuf::from("/project");
        let scope = Scope {
            root: root.clone(),
            includes: vec![root.join("src")],
            excludes: vec![root.join("src/generated")],
            config: root.join("config.json"),
        };
        let dirs = HashSet::from([root.join("src/old.directory")]);
        let classify = |p: &str| scope.classify(&root.join(p), &dirs);
        assert_eq!(classify("src/form.tsx"), (true, false));
        assert_eq!(classify("src/old.directory"), (true, true));
        assert_eq!(classify(".runes/proposals/id.00000000.json"), (true, false));
        assert_eq!(classify("config.json"), (true, true));
        for ignored in [
            "src/generated/model.ts",
            "src/a.d.ts",
            "src/node_modules/lib.js",
            ".runes/tooling/x.ts",
            ".runes/proposals/.tmp",
            "other.ts",
        ] {
            assert_eq!(classify(ignored), (false, false), "{ignored}");
        }
    }
}
