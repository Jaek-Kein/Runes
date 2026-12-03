use serde_json::Value;
use std::ffi::OsString;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

pub struct Options {
    pub root: PathBuf,
    opened_root: PathBuf,
    pub bridge: PathBuf,
    pub node: PathBuf,
    pub config: Option<PathBuf>,
    pub desktop_exe: Option<PathBuf>,
    pub port: u16,
}

impl Options {
    pub fn parse(mut args: impl Iterator<Item = OsString>) -> Result<Self, String> {
        let mut root = None;
        let mut bridge = None;
        let mut node = None;
        let mut config = None;
        let mut desktop_exe = None;
        let mut port = 4173;
        while let Some(key) = args.next() {
            let key = key.to_str().ok_or("Invalid viewer option")?;
            let value = args
                .next()
                .ok_or_else(|| format!("{key} requires a value"))?;
            match key {
                "--root" => root = Some(PathBuf::from(value)),
                "--bridge" => bridge = Some(PathBuf::from(value)),
                "--node" => node = Some(PathBuf::from(value)),
                "--config" => config = Some(PathBuf::from(value)),
                "--desktop-exe" => desktop_exe = Some(PathBuf::from(value)),
                "--port" => {
                    port = value
                        .to_str()
                        .and_then(|s| s.parse().ok())
                        .ok_or("Port must be 0–65535")?
                }
                _ => return Err(format!("Unknown viewer option: {key}")),
            }
        }
        let opened_root = std::path::absolute(root.ok_or("Missing --root")?)
            .map_err(|e| format!("Project root: {e}"))?;
        let root = fs::canonicalize(&opened_root).map_err(|e| format!("Project root: {e}"))?;
        if !root.is_dir() {
            return Err("Project root must be a directory".into());
        }
        Ok(Self {
            root,
            opened_root,
            bridge: bridge.ok_or("Missing --bridge")?,
            node: node.ok_or("Missing --node")?,
            config,
            desktop_exe,
            port,
        })
    }

    pub fn invoke(
        &self,
        action: &str,
        id: Option<&str>,
        body: Option<&[u8]>,
    ) -> Result<Reply, Failure> {
        let mut command = Command::new(&self.node);
        command.arg(&self.bridge).arg(action).arg(&self.root);
        if matches!(action, "sessions" | "send") {
            command.arg("--codex-cwd").arg(&self.opened_root);
        }
        if action == "send" {
            if let Some(exe) = &self.desktop_exe {
                command.arg("--desktop-exe").arg(exe);
            }
        }
        if let Some(config) = &self.config {
            command.arg("--config").arg(config);
        }
        if let Some(id) = id {
            command.arg("--id").arg(id);
        }
        command.stdin(if body.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut child = command
            .spawn()
            .map_err(|e| Failure::internal(format!("Cannot start analyzer: {e}")))?;
        if let Some(bytes) = body {
            if let Err(error) = child
                .stdin
                .take()
                .expect("stdin was piped")
                .write_all(bytes)
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Failure::internal(format!(
                    "Cannot send proposal to analyzer: {error}"
                )));
            }
        }
        let output = child
            .wait_with_output()
            .map_err(|e| Failure::internal(e.to_string()))?;
        let mut result: Value = serde_json::from_slice(&output.stdout).map_err(|e| {
            let detail = String::from_utf8_lossy(&output.stderr);
            Failure::internal(format!("Invalid analyzer reply ({e}). {}", detail.trim()))
        })?;
        if result["ok"] != true || !output.status.success() {
            let status = result["statusCode"]
                .as_u64()
                .filter(|n| (400..=599).contains(n))
                .unwrap_or(500);
            return Err(Failure::new(
                status as u16,
                result["error"].as_str().unwrap_or("Analysis failed"),
            ));
        }
        Ok(Reply {
            value: result["value"].take(),
            snapshot: result.get_mut("snapshot").map(Value::take),
        })
    }
}

pub struct Reply {
    pub value: Value,
    pub snapshot: Option<Value>,
}

#[derive(Debug)]
pub struct Failure {
    pub status: u16,
    pub message: String,
}

impl Failure {
    pub fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(500, message)
    }
}
