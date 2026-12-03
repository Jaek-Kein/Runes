use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const NAME: &str = "runes-markers";
macro_rules! skill_file {
    ($name:literal) => {
        ($name, include_str!(concat!("../../.agents/skills/runes-markers/", $name)))
    };
}
const FILES: &[(&str, &str)] = &[
    skill_file!("SKILL.md"),
    skill_file!("references/marker-spec.md"),
    skill_file!("references/workflows.md"),
    skill_file!("agents/openai.yaml"),
];

fn directory(path: &Path) -> io::Result<()> {
    match fs::create_dir(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists && fs::symlink_metadata(path)?.is_dir() => Ok(()),
        Err(e) => Err(e),
    }
}

fn released_text(file: &Path) -> Option<String> {
    fs::symlink_metadata(file).ok().filter(|m| m.is_file())?;
    fs::read_to_string(file).ok().map(|s| s.replace("\r\n", "\n"))
}

fn stage_files(dir: &Path) -> io::Result<()> {
    fs::create_dir(dir)?;
    for (relative, bytes) in FILES {
        let file = dir.join(relative);
        fs::create_dir_all(file.parent().expect("skill file parent"))?;
        fs::write(file, bytes)?;
    }
    fs::write(dir.join("LICENSE"), crate::PROJECT_LICENSE)
}

// Only called after the other installed files match a known release.
fn install_missing_license(target: &Path, stamp: &str) -> io::Result<bool> {
    let file = target.join("LICENSE");
    match fs::symlink_metadata(&file) {
        Ok(_) => Ok(released_text(&file).is_some_and(|text| text == crate::PROJECT_LICENSE.replace("\r\n", "\n"))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            crate::codex_hooks::publish(&file, crate::PROJECT_LICENSE.as_bytes(), stamp)?;
            Ok(true)
        }
        Err(e) => Err(e),
    }
}

fn install_files(target: &Path, cache: &Path, force: bool, stamp: &str) -> Result<Option<PathBuf>, String> {
    let existing = match fs::symlink_metadata(target) {
        Ok(info) if info.is_dir() => true,
        Ok(_) => return Err(format!("The skill path must be a local directory: {}", target.display())),
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(e) => return Err(e.to_string()),
    };
    if existing && FILES[1..].iter().all(|(name, content)| {
        released_text(&target.join(name)).is_some_and(|text| text == content.replace("\r\n", "\n"))
    }) {
        let skill = target.join("SKILL.md");
        if let Some(text) = released_text(&skill) {
            let current = text == FILES[0].1.replace("\r\n", "\n");
            // Match the release hash after normalizing checkout line endings.
            const PREVIOUS: &str = "427706d782677fbfde40a9cbe21fa3ec0df542d5cee194bc0bef0edbe5d556c4";
            if (current || format!("{:x}", Sha256::digest(text)) == PREVIOUS)
                && install_missing_license(target, stamp).map_err(|e| format!("Cannot check or install the skill license: {e}"))? {
                if !current {
                    crate::codex_hooks::publish(&skill, FILES[0].1.as_bytes(), stamp).map_err(|e| e.to_string())?;
                }
                return Ok(None);
            }
        }
    }
    if existing && !force {
        return Err("The project already has a different runes-markers skill. Use skill install --force to back it up and install the bundled version.".into());
    }
    let stage = cache.join(format!("skill-stage-{stamp}"));
    let backup = cache.join(format!("skill-backup-{stamp}"));
    stage_files(&stage).map_err(|e| format!("Cannot stage the skill files: {e}"))?;
    let result = (|| {
        if existing { fs::rename(target, &backup)?; }
        if let Err(e) = fs::rename(&stage, target) {
            if existing { fs::rename(&backup, target)?; }
            return Err(e);
        }
        Ok(existing.then_some(backup.clone()))
    })();
    if stage.exists() { let _ = fs::remove_dir_all(stage); }
    result.map_err(|e: io::Error| format!("Could not install the skill: {e}"))
}

pub fn install(root: &Path, force: bool, config: Option<&Path>) -> Result<String, String> {
    let root = fs::canonicalize(root).map_err(|e| format!("Cannot open the project: {e}"))?;
    if !root.is_dir() { return Err("Choose an existing project directory.".into()); }
    let agents = root.join(".agents");
    let skills = agents.join("skills");
    let cache = root.join(".runes");
    for dir in [&agents, &skills, &cache] {
        directory(dir).map_err(|e| format!("Cannot prepare {}: {e}", dir.display()))?;
    }
    // The OS releases this lock even if the app is interrupted.
    let lock_path = cache.join("skill-install.lock");
    let lock = fs::OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(lock_path).map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| format!("Cannot lock the skill installation: {e}"))?;
    let stamp = format!("{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos());
    let target = skills.join(NAME);
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    let old_locator = fs::read(cache.join("desktop.json")).ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    let previous_exe = old_locator.as_ref().and_then(|v| v["exe"].as_str()).map(Path::new);
    let hooks = crate::codex_hooks::prepare(&root, &executable, previous_exe)?;
    let backup = install_files(&target, &cache, force, &stamp)?;
    hooks.save(&stamp)?;
    let mut locator = serde_json::json!({ "exe": executable });
    if let Some(value) = config { locator["config"] = serde_json::json!(value); }
    let mut bytes = serde_json::to_vec_pretty(&locator).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    crate::codex_hooks::publish(&cache.join("desktop.json"), &bytes, &stamp)
        .map_err(|e| format!("Cannot save the project executable location: {e}. Run skill install again."))?;
    crate::codex_hooks::register_environment(&root);
    let mut message = format!("Installed $runes-markers in {}. Review and trust the Runes session hooks in Codex to enable automatic conversation discovery.", target.display());
    if let Some(path) = backup { message.push_str(&format!(" Previous skill saved in {}.", path.display())); }
    Ok(message)
}

pub fn run(args: Vec<OsString>) -> Result<i32, String> {
    const HELP: &str = "Runes.exe skill show\nRunes.exe skill install [project-root] [--config <path>] [--force]";
    let mut args = args.into_iter();
    match args.next().as_deref().and_then(|arg| arg.to_str()) {
        Some("show") if args.next().is_none() => println!("{}", FILES[0].1),
        Some("install") => {
            let mut root = None;
            let mut force = false;
            let mut config = None;
            while let Some(arg) = args.next() {
                match arg.to_str() {
                    Some("--force") => force = true,
                    Some("--config") => config = Some(PathBuf::from(args.next().ok_or("--config needs a path")?)),
                    Some(s) if s.starts_with('-') => return Err(HELP.into()),
                    _ if root.is_none() => root = Some(PathBuf::from(arg)),
                    _ => return Err(HELP.into()),
                }
            }
            println!("{}", install(root.as_deref().unwrap_or(Path::new(".")), force, config.as_deref())?);
        }
        None | Some("-h" | "--help") => println!("{HELP}"),
        _ => return Err(HELP.into()),
    }
    Ok(0)
}
