use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::env;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

struct Asset {
    name: &'static str,
    compressed: &'static [u8],
    digest: &'static str,
}

macro_rules! asset {
    ($name:literal) => {
        Asset {
            name: $name,
            compressed: include_bytes!(concat!("../bundle/", $name, ".gz")),
            digest: include_str!(concat!("../bundle/", $name, ".sha256")),
        }
    };
}

const NOTICES: Asset = asset!("THIRD-PARTY-NOTICES.txt");
const ASSETS: [Asset; 3] = [
    asset!("node.exe"),
    asset!("bridge.cjs"),
    NOTICES,
];
static TEMPORARY: AtomicU64 = AtomicU64::new(0);

pub fn print_licenses() -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{}\n", crate::PROJECT_LICENSE.trim_end())?;
    io::copy(&mut GzDecoder::new(NOTICES.compressed), &mut out)?;
    out.flush()
}

fn digest(file: &Path) -> io::Result<String> {
    let mut reader = File::open(file)?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let n = reader.read(&mut buffer)?;
        if n == 0 { break; }
        hash.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn verified(file: &Path, expected: &str) -> bool {
    fs::symlink_metadata(file).is_ok_and(|m| m.is_file())
        && digest(file).is_ok_and(|hash| hash == expected)
}

fn unpack(asset: &Asset, dir: &Path) -> io::Result<()> {
    let dest = dir.join(asset.name);
    let expected = asset.digest.trim();
    if verified(&dest, expected) { return Ok(()); }
    let (temp, mut writer) = loop {
        let seq = TEMPORARY.fetch_add(1, Ordering::Relaxed);
        let name = format!(".{}-{}-{seq}.tmp", asset.name, std::process::id());
        let temp = dir.join(name);
        match OpenOptions::new().create_new(true).write(true).open(&temp) {
            Ok(writer) => break (temp, writer),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let publish = (|| {
        io::copy(&mut GzDecoder::new(asset.compressed), &mut writer)?;
        writer.sync_all()?;
        drop(writer);
        if digest(&temp)? != expected {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "Embedded runtime checksum mismatch"));
        }
        match fs::rename(&temp, &dest) {
            Ok(()) => Ok(()),
            Err(_) if verified(&dest, expected) => Ok(()), // Another instance published it first.
            Err(e) => Err(e),
        }
    })();
    if temp.exists() { let _ = fs::remove_file(temp); }
    publish
}

/// Runtime assets are content-addressed so different desktop builds can coexist.
pub fn prepare() -> Result<(PathBuf, PathBuf), String> {
    let base = env::var_os("LOCALAPPDATA").ok_or("Windows local application data directory is unavailable")?;
    let mut identity = Sha256::new();
    for asset in &ASSETS { identity.update(asset.digest.trim().as_bytes()); }
    let dir = PathBuf::from(base).join("Runes").join("runtime").join(format!("{:x}", identity.finalize()));
    fs::create_dir_all(&dir).map_err(|e| format!("Cannot create runtime cache: {e}"))?;
    for asset in &ASSETS {
        unpack(asset, &dir).map_err(|e| format!("Cannot prepare {}: {e}", asset.name))?;
    }
    Ok((dir.join("node.exe"), dir.join("bridge.cjs")))
}

/// Forward the command and its arguments unchanged to the bundled analyzer.
pub fn cli(args: Vec<OsString>) -> Result<i32, String> {
    let (node, bridge) = prepare()?;
    let mut command = Command::new(node);
    command.arg(bridge).args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let status = command.status().map_err(|e| format!("Cannot start bundled agent CLI: {e}"))?;
    Ok(status.code().unwrap_or(2))
}
