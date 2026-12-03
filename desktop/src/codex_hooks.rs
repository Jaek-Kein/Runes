use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const EVENTS: [&str; 2] = ["SessionStart", "UserPromptSubmit"];

fn normalized(path: &Path) -> String {
    let s = path.to_string_lossy();
    if cfg!(windows) {
        if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{unc}").to_lowercase();
        }
        return s.trim_start_matches(r"\\?\").to_lowercase();
    }
    s.into_owned()
}

fn project_key(root: &Path) -> String {
    format!("{:x}", Sha256::digest(normalized(root)))
}

fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

fn register(root: &Path, id: &str) -> io::Result<()> {
    if !is_uuid(id) {
        return Ok(());
    }
    let root = fs::canonicalize(root)?;
    if !root.is_dir() {
        return Ok(());
    }
    let home = env::home_dir().ok_or(io::Error::other("Cannot locate the user home directory"))?;
    let profile = env::var_os("CODEX_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"));
    let profile = match fs::canonicalize(&profile) {
        Ok(path) => path,
        Err(_) => {
            let mut path = PathBuf::new();
            for component in std::path::absolute(&profile)?.components() {
                match component {
                    std::path::Component::ParentDir => {
                        path.pop();
                    }
                    std::path::Component::CurDir => {}
                    part => path.push(part.as_os_str()),
                }
            }
            path
        }
    };
    let mut hash = Sha256::new();
    hash.update(normalized(&profile));
    hash.update([0]);
    hash.update(normalized(&root));
    let state = env::var_os("RUNES_STATE_DIR")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".runes"));
    let dir = state
        .join("codex-sessions")
        .join(format!("{:x}", hash.finalize()));
    let mut options = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        options.mode(0o700);
    }
    options.recursive(true).create(&dir)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    publish(
        &dir.join(format!("{}.session", id.to_ascii_lowercase())),
        &[],
        &format!("{}-{stamp}", std::process::id()),
    )
}

pub fn register_environment(root: &Path) {
    let Ok(id) = env::var("CODEX_THREAD_ID") else {
        return;
    };
    if env::var("CODEX_SESSION_ID")
        .is_ok_and(|session| !session.is_empty() && !session.eq_ignore_ascii_case(&id))
    {
        return;
    }
    let _ = register(root, &id);
}

pub fn receive(expected: &str) {
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return;
    }
    let mut body = Vec::new();
    const LIMIT: u64 = 8 * 1024 * 1024;
    if io::stdin().take(LIMIT + 1).read_to_end(&mut body).is_err() || body.len() as u64 > LIMIT {
        return;
    }
    let Ok(event) = serde_json::from_slice::<Value>(&body) else {
        return;
    };
    if !event["agent_id"].is_null()
        || !event["hook_event_name"]
            .as_str()
            .is_some_and(|e| EVENTS.contains(&e))
    {
        return;
    }
    let (Some(cwd), Some(id)) = (event["cwd"].as_str(), event["session_id"].as_str()) else {
        return;
    };
    if !Path::new(cwd).is_absolute() || !is_uuid(id) {
        return;
    }
    if let Ok(root) = fs::canonicalize(cwd) {
        if root.is_dir() && project_key(&root) == expected {
            let _ = register(&root, id);
        }
    }
}

pub fn publish(path: &Path, bytes: &[u8], stamp: &str) -> io::Result<()> {
    let temp = path.with_file_name(format!(".runes-{stamp}.tmp"));
    let mut options = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.create_new(true).write(true).open(&temp)?;
    let write = file.write_all(bytes).and_then(|_| {
        if bytes.is_empty() {
            Ok(())
        } else {
            file.sync_all()
        }
    });
    drop(file);
    let result = write.and_then(|_| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

#[cfg(windows)]
fn hook_command(exe: &Path, key: &str) -> Result<String, String> {
    let value = exe
        .to_str()
        .ok_or("The Runes executable path must be valid Unicode.")?;
    let unc;
    let value = if let Some(tail) = value.strip_prefix(r"\\?\UNC\") {
        unc = format!(r"\\{tail}");
        &unc
    } else {
        value.strip_prefix(r"\\?\").unwrap_or(value)
    };
    fn plain(c: char) -> bool {
        c.is_ascii_alphanumeric() || matches!(c, '\\' | '/' | ':' | '-' | '.' | '_')
    }
    if value.chars().all(plain) {
        return Ok(format!("{value} --codex-hook {key}"));
    }

    // Codex can use either cmd.exe or PowerShell. Only shell-neutral characters
    // enter the outer command. All other path characters become UTF-16 values
    // inside the PowerShell expression. The target receives original stdin.
    let mut parts = Vec::new();
    let mut literal = String::new();
    for unit in value.encode_utf16() {
        if char::from_u32(u32::from(unit)).is_some_and(|c| plain(c) || c == ' ') {
            literal.push(char::from_u32(u32::from(unit)).unwrap());
        } else {
            if !literal.is_empty() {
                parts.push(format!("'{literal}'"));
                literal.clear();
            }
            parts.push(format!("[char]{unit}"));
        }
    }
    if !literal.is_empty() {
        parts.push(format!("'{literal}'"));
    }
    let system = env::var_os("SystemRoot").ok_or("Cannot locate Windows PowerShell.")?;
    let shell = Path::new(&system).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let shell = shell
        .to_str()
        .filter(|s| s.chars().all(plain))
        .ok_or("Cannot construct a safe command for this Windows system directory.")?;
    Ok(format!("{shell} -NoLogo -NoProfile -NonInteractive -Command \"& ({}) --codex-hook {key} | Out-Null\"", parts.join("+")))
}

#[cfg(not(windows))]
fn hook_command(exe: &Path, key: &str) -> Result<String, String> {
    let value = exe
        .to_str()
        .ok_or("The Runes executable path must be valid Unicode.")?;
    Ok(format!(
        "'{}' --codex-hook {key}",
        value.replace('\'', "'\\''")
    ))
}

fn group(command: &str) -> Value {
    json!({"hooks":[{"type":"command", "command":command, "timeout":5}]})
}

pub struct HookUpdate {
    path: PathBuf,
    original: Option<Vec<u8>>,
    content: Option<Vec<u8>>,
}

impl HookUpdate {
    pub fn save(&self, stamp: &str) -> Result<(), String> {
        if let Some(bytes) = &self.content {
            let parent = self.path.parent().unwrap();
            match fs::create_dir(parent) {
                Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e.to_string()),
                _ => {}
            }
            if !fs::symlink_metadata(parent).is_ok_and(|m| m.is_dir()) {
                return Err(format!(
                    "Expected a local directory at {}.",
                    parent.display()
                ));
            }
            if read_hooks(&self.path)? != self.original {
                return Err("The project hooks were edited during installation. Run skill install again to merge the latest changes.".into());
            }
            publish(&self.path, bytes, stamp)
                .map_err(|e| format!("Cannot save {}: {e}", self.path.display()))?;
        }
        Ok(())
    }
}

fn read_hooks(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

// Compute the merge before installing anything. A malformed project file or a
// conflicting skill can then be reported without overwriting either one.
pub fn prepare(root: &Path, exe: &Path, previous_exe: Option<&Path>) -> Result<HookUpdate, String> {
    let folder = root.join(".codex");
    let path = folder.join("hooks.json");
    for (item, dir) in [(&folder, true), (&path, false)] {
        match fs::symlink_metadata(item) {
            Ok(m) if (dir && m.is_dir()) || (!dir && m.is_file()) => {}
            Ok(_) => {
                return Err(format!(
                    "Expected a local {} at {}.",
                    if dir { "directory" } else { "file" },
                    item.display()
                ))
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    let original_bytes = read_hooks(&path)?;
    let mut document: Value = match original_bytes.as_deref() {
        Some(bytes) => serde_json::from_slice(bytes)
            .map_err(|e| format!("Cannot merge {}: {e}", path.display()))?,
        None => json!({}),
    };
    let key = project_key(root);
    let command = hook_command(exe, &key)?;
    let previous = previous_exe
        .filter(|p| p.is_absolute())
        .and_then(|previous| hook_command(previous, &key).ok());
    let original = document.clone();
    let obj = document
        .as_object_mut()
        .ok_or("hooks.json must contain an object.")?;
    let hooks = obj
        .entry("hooks")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or("The hooks field in hooks.json must be an object.")?;
    let ours = group(&command);
    for event in EVENTS {
        let groups = hooks
            .entry(event)
            .or_insert_with(|| json!([]))
            .as_array_mut()
            .ok_or_else(|| format!("The {event} hooks must be an array."))?;
        if let Some(old) = previous.as_deref().filter(|old| *old != command) {
            let old_group = group(old);
            groups.retain(|existing| existing != &old_group);
        }
        if !groups.contains(&ours) {
            groups.push(ours.clone());
        }
    }
    let content = if original != document {
        let mut text = serde_json::to_vec_pretty(&document).map_err(|e| e.to_string())?;
        text.push(b'\n');
        Some(text)
    } else {
        None
    };
    Ok(HookUpdate {
        path,
        original: original_bytes,
        content,
    })
}
