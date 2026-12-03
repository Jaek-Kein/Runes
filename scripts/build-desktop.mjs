import { execFileSync } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows desktop distribution using x64 Node.js on Windows.');
}
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = path.join(root, 'desktop', 'Cargo.toml');
const options = { cwd: root, stdio: 'inherit' };
execFileSync(process.execPath, [path.join(root, 'scripts', 'prepare-desktop.mjs')], options);
execFileSync('cargo', ['build', '--locked', '--release', '--manifest-path', manifest, '--target', 'x86_64-pc-windows-msvc',
  '--config', 'target.x86_64-pc-windows-msvc.rustflags=["-Ctarget-feature=+crt-static"]'], options);
const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--no-deps', '--format-version', '1', '--manifest-path', manifest], { cwd: root, encoding: 'utf8' }));
const binary = path.join(metadata.target_directory, 'x86_64-pc-windows-msvc', 'release', 'Runes.exe');
const destination = path.join(root, 'dist', 'desktop', 'Runes.exe');
await mkdir(path.dirname(destination), { recursive: true });
await copyFile(binary, destination);
console.log(`Windows desktop app: ${destination}`);
