#![cfg_attr(windows, windows_subsystem = "windows")]

mod codex_hooks;
mod runtime;
mod shell;
mod skill;

use std::ffi::OsString;
use std::path::PathBuf;

const PROJECT_LICENSE: &str = include_str!("../../LICENSE");

#[cfg(windows)]
fn attach_cli_console() {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(kind: u32) -> isize;
        fn AttachConsole(process: u32) -> i32;
    }
    // A GUI executable inherits redirected handles from an agent. Attach to
    // an interactive terminal only if Windows supplied no standard handles.
    unsafe {
        if [-10_i32, -11, -12]
            .iter()
            .all(|kind| matches!(GetStdHandle(*kind as u32), 0 | -1))
        {
            AttachConsole(u32::MAX);
        }
    }
}

// A child hosts the existing Rust viewer and exits if its desktop window closes
// or its parent process disappears. No additional executable is distributed.
fn workspace_child(root: PathBuf, config: Option<PathBuf>) -> Result<(), String> {
    codex_hooks::register_environment(&root);
    std::thread::spawn(|| {
        let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
        std::process::exit(0);
    });
    let (node, bridge) = runtime::prepare()?;
    let mut options = vec![
        "--root".into(),
        root.into_os_string(),
        "--port".into(),
        "0".into(),
        "--node".into(),
        node.into_os_string(),
        "--bridge".into(),
        bridge.into_os_string(),
        "--desktop-exe".into(),
        std::env::current_exe()
            .map_err(|e| e.to_string())?
            .into_os_string(),
    ];
    if let Some(config) = config {
        options.extend(["--config".into(), config.into_os_string()]);
    }
    runes_viewer::serve(options.into_iter())
}

const HELP: &str = "Runes — desktop workspace and agent CLI

  Runes.exe [project-folder] [--config <path>]
  Runes.exe skill show
  Runes.exe skill install <project-folder> [--config <path>] [--force]
  Runes.exe scan|validate|graph [project-folder] [options]
  Runes.exe proposal list|show|claim|submit|verify [arguments]
  Runes.exe licenses
  Runes.exe --version";

fn project_args(args: &[OsString]) -> Result<(Option<PathBuf>, Option<PathBuf>), String> {
    let mut root = None;
    let mut config = None;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if arg == "--config" && config.is_none() {
            config = Some(PathBuf::from(
                args.next()
                    .filter(|value| !value.is_empty() && !value.to_string_lossy().starts_with("--"))
                    .ok_or("Missing config path after --config")?,
            ));
        } else if root.is_none() && !arg.to_string_lossy().starts_with('-') {
            root = Some(PathBuf::from(arg));
        } else {
            return Err(HELP.into());
        }
    }
    Ok((root, config))
}

fn run(args: Vec<OsString>) -> Result<i32, String> {
    let first = args.first().and_then(|v| v.to_str());
    #[cfg(windows)]
    if matches!(
        first,
        Some(
            "--help"
                | "-h"
                | "--version"
                | "-V"
                | "skill"
                | "licenses"
                | "scan"
                | "validate"
                | "graph"
                | "proposal"
        )
    ) {
        attach_cli_console();
    }
    match first {
        Some("--codex-hook") => {
            if let [_, key] = args.as_slice() {
                if let Some(key) = key.to_str() { codex_hooks::receive(key); }
            }
            Ok(0)
        }
        Some("--help" | "-h") => {
            println!("{HELP}");
            Ok(0)
        }
        Some("--version" | "-V") => {
            println!("Runes {}", env!("CARGO_PKG_VERSION"));
            Ok(0)
        }
        Some("skill") => skill::run(args.into_iter().skip(1).collect()),
        Some("licenses") => {
            if args.len() != 1 {
                return Err("Usage: Runes.exe licenses".into());
            }
            runtime::print_licenses().map_err(|e| format!("Cannot print licenses: {e}"))?;
            Ok(0)
        }
        Some("scan" | "validate" | "graph" | "proposal") => runtime::cli(args),
        Some("--workspace-child") => {
            let (root, config) = project_args(&args[1..])?;
            workspace_child(root.ok_or("Missing project root")?, config)
                .inspect_err(|error| {
                    println!("Workspace error: {}", error.replace(['\r', '\n'], " "));
                })
                .map(|_| 0)
        }
        _ => {
            let (root, config) = project_args(&args)?;
            shell::run(root, config)
                .inspect_err(|error| {
                    rfd::MessageDialog::new()
                        .set_level(rfd::MessageLevel::Error)
                        .set_title("Runes could not start")
                        .set_description(error)
                        .show();
                })
                .map(|()| 0)
        }
    }
}

fn main() {
    match run(std::env::args_os().skip(1).collect()) {
        Ok(code) => std::process::exit(code),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    }
}
