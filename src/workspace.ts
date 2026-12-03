import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { ScanOptions } from './project.js';

const manifestDir = fileURLToPath(new URL('../viewer/', import.meta.url));

// # £startWorkspace.entry id=runes.local-workspace feature=workspace
export async function startWorkspace(root = '.', options: ScanOptions & { port?: number } = {}) {
  const target = process.env.CARGO_TARGET_DIR ?? path.join(manifestDir, 'target');
  const executable = process.platform === 'win32' ? 'runes-viewer.exe' : 'runes-viewer';
  const binary = process.env.RUNES_VIEWER_BIN ?? path.join(target, 'release', executable);
  try { await access(binary); }
  catch { throw new Error('Build the Rust viewer first with npm run build:viewer, or set RUNES_VIEWER_BIN to the compiled executable.'); }
  const bridge = fileURLToPath(new URL('./workspace-bridge.js', import.meta.url));
  const args = ['--root', path.resolve(root), '--bridge', bridge, '--node', process.execPath, '--port', String(options.port ?? 4173)];
  if (options.config !== undefined) args.push('--config', options.config);
  const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const lines = createInterface({ input: child.stdout });
  const done = new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve(code ?? (signal === 'SIGTERM' || signal === 'SIGINT' ? 0 : 1)));
  });
  // Handle startup and post-start failures through the same lifecycle promise.
  const url = await Promise.race([
    new Promise<string>(resolve => lines.on('line', line => {
      const match = /^Runes workspace: (http:\/\/127\.0\.0\.1:\d+)\/?$/.exec(line.trim());
      if (match?.[1]) resolve(match[1]);
    })),
    done.then(code => { throw new Error(`Rust viewer exited before startup (exit ${code}).`); }),
  ]);
  return {
    url, done,
    async close() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await done;
    },
  };
}
