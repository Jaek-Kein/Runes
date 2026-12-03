import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

export interface CodexThread {
  id: string;
  name?: string;
  updatedAt?: string;
}

export class CodexDeliveryError extends Error {
  constructor(message: string, readonly uncertain: boolean, readonly unavailableThread = false) {
    super(message);
    this.name = 'CodexDeliveryError';
  }
}

const windows = process.platform === 'win32';
// Project and temporary directories can contain Codex configuration. Only the explicit thread filter
// should depend on the project. Run the helper from an OS directory, including when scanning TEMP.
const launchDirectory = windows && process.env.SystemRoot && path.isAbsolute(process.env.SystemRoot)
  ? path.join(process.env.SystemRoot, 'System32') : path.parse(process.execPath).root;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const sources = ['cli', 'vscode', 'appServer'];
const timeoutMs = 20_000;
const missing = 'Codex CLI was not found. Install Codex or set RUNES_CODEX_BIN to the absolute path of its executable.';

function plainPath(file: string): string {
  if (windows && file.startsWith('\\\\?\\UNC\\')) return '\\\\' + file.slice(8);
  if (windows && file.startsWith('\\\\?\\')) return file.slice(4);
  return file;
}

function pathKey(file: string): string {
  const absolute = path.resolve(plainPath(file));
  return windows ? absolute.toLowerCase() : absolute;
}

async function executable(file: string): Promise<boolean> {
  try {
    await access(file, windows ? constants.F_OK : constants.X_OK);
    return (await stat(file)).isFile();
  } catch { return false; }
}

async function desktopCodex(): Promise<string | undefined> {
  if (!process.env.SystemRoot || !path.isAbsolute(process.env.SystemRoot)) return;
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!await executable(powershell)) return;
  // AppX registration is per Windows user and can point to another volume. Query the OS
  // instead of enumerating the protected WindowsApps directory or launching its app alias.
  const query = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    "Import-Module (Join-Path $PSHOME 'Modules/Appx/Appx.psd1')",
    "$package = Appx\\Get-AppxPackage -Name OpenAI.Codex | Where-Object { $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' -and $_.PublisherId -eq '2p2nqsd0c76g0' -and $_.SignatureKind -eq 'Store' -and $_.Status -eq 'Ok' } | Sort-Object Version -Descending | Select-Object -First 1",
    'if ($package) { [Console]::Write($package.InstallLocation) }',
  ].join('\n');
  const install = await new Promise<string>(resolve => execFile(powershell,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', query],
    { cwd: launchDirectory, shell: false, windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024 },
    (error, stdout) => resolve(error ? '' : stdout.trim())));
  if (!/^[a-z]:\\/i.test(install) || path.basename(path.dirname(install)).toLowerCase() !== 'windowsapps'
    || !/^OpenAI\.Codex_[\d.]+_(?:x64|arm64)__2p2nqsd0c76g0$/i.test(path.basename(install))) return;
  const file = path.join(install, 'app', 'resources', 'codex.exe');
  if (await executable(file) && pathKey(await realpath(file)) === pathKey(file)) return file;
}

/** Resolve an absolute executable before spawning. Never search the scanned project or a package script's .bin. */
async function codexCommand(project?: string): Promise<{ binary: string; prefix: string[] }> {
  const override = process.env.RUNES_CODEX_BIN;
  if (override) {
    if (!path.isAbsolute(override)) throw new Error('RUNES_CODEX_BIN must be an absolute path.');
    if (/\.(?:c|m)?js$/i.test(override)) {
      if (!(await stat(override).catch(() => undefined))?.isFile()) throw new Error(missing);
      return { binary: process.execPath, prefix: [override] };
    }
    if (windows && !/\.exe$/i.test(override)) throw new Error('RUNES_CODEX_BIN must point to a native executable or a JavaScript CLI.');
    if (!await executable(override)) throw new Error(missing);
    return { binary: override, prefix: [] };
  }

  const roots = [process.cwd(), ...(project ? [project] : [])].map(pathKey);
  const trusted = (file: string) => !roots.some(root => {
    // A drive root is not a project-specific bin directory.
    if (root === path.parse(root).root) return false;
    const relative = path.relative(root, pathKey(file));
    return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
  });
  const paths = (process.env.PATH ?? '').split(path.delimiter);
  if (windows && process.env.APPDATA) paths.push(path.join(process.env.APPDATA, 'npm'));
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const triple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const native = windows ? 'codex.exe' : 'codex';
  for (const dir of new Set(paths.map(value => value.replace(/^"|"$/g, '')))) {
    if (!path.isAbsolute(dir) || /(?:^|[\\/])node_modules[\\/]\.bin(?:[\\/]|$)/i.test(dir) || !trusted(dir)) continue;
    if (windows && /[\\/]Microsoft[\\/]WindowsApps(?:[\\/]|$)/i.test(dir)) continue;
    const candidates = [path.join(dir, native)];
    if (windows && await executable(path.join(dir, 'codex.cmd'))) {
      const npm = path.join(dir, 'node_modules', '@openai', 'codex');
      for (const install of [path.join(npm, 'node_modules', '@openai', 'codex-win32-' + arch), npm]) {
        for (const bin of ['bin', 'codex']) candidates.push(path.join(install, 'vendor', triple, bin, native));
      }
    }
    for (const file of candidates) {
      if (await executable(file) && trusted(await realpath(file))) return { binary: file, prefix: [] };
    }
  }
  if (windows) {
    const file = await desktopCodex();
    if (file && trusted(file)) return { binary: file, prefix: [] };
  }
  throw new Error(missing);
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function threadSummary(value: unknown, directories: Set<string>): CodexThread | undefined {
  if (!object(value) || typeof value.id !== 'string' || !uuid.test(value.id)
    || typeof value.cwd !== 'string' || !path.isAbsolute(value.cwd) || !directories.has(pathKey(value.cwd))
    || typeof value.source !== 'string' || !sources.includes(value.source) || value.parentThreadId
    || value.ephemeral || value.archived || value.archivedAt) return;
  const thread: CodexThread = { id: value.id };
  if (typeof value.name === 'string' && value.name.trim()) thread.name = value.name;
  if (typeof value.updatedAt === 'number') {
    const date = new Date(value.updatedAt * 1000);
    if (Number.isFinite(date.getTime())) thread.updatedAt = date.toISOString();
  }
  return thread;
}

// # £discoverCodexThreads.func id=runes.discover-codex-threads feature=collaboration
export async function discoverCodexThreads(root: string, openedRoot?: string): Promise<CodexThread[]> {
  const absolute = plainPath(path.resolve(root));
  const canonical = plainPath(await realpath(absolute));
  const paths = new Set([canonical, absolute]);
  // Codex stores the spelling used to open a chat (including Windows 8.3 paths).
  // A junction may have moved since the viewer opened, so verify it still names this project.
  if (openedRoot && path.isAbsolute(openedRoot)) {
    const opened = plainPath(path.resolve(openedRoot));
    if (!paths.has(opened)) {
      const resolved = await realpath(opened).catch(() => undefined);
      if (resolved && pathKey(resolved) === pathKey(canonical)) paths.add(opened);
    }
  }
  if (windows) for (const dir of [...paths]) paths.add(path.toNamespacedPath(dir));
  const directories = new Set([...paths].map(pathKey));
  const { binary, prefix } = await codexCommand(canonical);
  const child = spawn(binary, [...prefix, 'app-server', '--listen', 'stdio://'], {
    cwd: launchDirectory, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const stream = lines[Symbol.asyncIterator]();
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  let timer: NodeJS.Timeout;
  const stopped = new Promise<never>((_, reject) => {
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', () => reject(new Error('Codex app-server closed before returning the thread list.')));
    timer = setTimeout(() => reject(new Error('Codex thread discovery timed out.')), timeoutMs);
  });
  let sequence = 0;
  const send = (payload: unknown) => child.stdin.write(JSON.stringify(payload) + '\n');
  async function request(method: string, params: unknown): Promise<Record<string, unknown>> {
    const id = ++sequence;
    send({ id, method, params });
    for (;;) {
      const line = await Promise.race([stream.next(), stopped]);
      if (line.done) throw new Error('Codex app-server ended its response unexpectedly.');
      const message: unknown = JSON.parse(line.value);
      if (!object(message) || message.id !== id || message.method !== undefined) continue;
      if (object(message.error)) throw new Error('Codex ' + method + ' failed: ' + String(message.error.message ?? 'protocol error'));
      if (!object(message.result)) throw new Error('Invalid Codex app-server response.');
      return message.result;
    }
  }

  try {
    await request('initialize', { clientInfo: { name: 'runes', title: 'Runes', version: '0.1.0' } });
    send({ method: 'initialized' });
    const found = new Map<string, CodexThread>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await request('thread/list', { cwd: [...paths], currentAccountOnly: true, archived: false, sourceKinds: sources,
        modelProviders: [], sortKey: 'updated_at', limit: 50, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(page.data)) throw new Error('Codex returned an invalid thread list.');
      for (const row of page.data) {
        const thread = threadSummary(row, directories);
        if (thread && !found.has(thread.id)) found.set(thread.id, thread);
      }
      if (page.nextCursor == null) break;
      if (typeof page.nextCursor !== 'string' || !page.nextCursor || cursors.has(page.nextCursor)) {
        throw new Error('Codex returned an invalid pagination cursor.');
      }
      cursor = page.nextCursor;
      cursors.add(cursor);
    } while (cursor);
    return [...found.values()];
  } finally {
    clearTimeout(timer!);
    lines.close();
    child.stdin.end();
    // Give the app-server an EOF to flush and release local state. A malfunctioning helper
    // must also release its pipe handles before discovery returns.
    const cleanup = setTimeout(() => {
      child.kill('SIGKILL');
      child.stdin.destroy();
      child.stdout.destroy();
    }, 1000);
    try { await closed; } finally { clearTimeout(cleanup); }
  }
}

// # £queueCodexMessage.func id=runes.queue-codex-message feature=collaboration
export async function queueCodexMessage(threadId: string, message: string, projectRoot?: string): Promise<string> {
  if (!uuid.test(threadId) || !message.trim() || message.includes('\0')) throw new CodexDeliveryError('A valid Codex thread ID and message are required.', false);
  let command;
  try { command = await codexCommand(projectRoot === undefined ? undefined : await realpath(projectRoot)); }
  catch (e) { throw new CodexDeliveryError(e instanceof Error ? e.message : missing, false); }
  return new Promise((resolve, reject) => {
    let started = false;
    const child = execFile(command.binary, [...command.prefix, 'queue', '--thread', threadId, '--message=' + message],
      { cwd: launchDirectory, windowsHide: true, shell: false, timeout: timeoutMs, maxBuffer: 256 * 1024 }, (error, stdout, stderr) => {
        if (!error) {
          const receipt = /Queued message ([\da-f-]{36}) for thread ([\da-f-]{36})/i.exec(stdout);
          resolve(receipt && uuid.test(receipt[1]!) && receipt[2]!.toLowerCase() === threadId.toLowerCase()
            ? receipt[1]! : 'Codex confirmed queue registration.');
          return;
        }
        const detail = stderr.trim().split(/\r?\n/).filter(line => !/^warning:/i.test(line)).at(-1)?.slice(0, 500);
        const exited = !error.signal && !error.killed && typeof error.code === 'number';
        const output = stderr.toLowerCase();
        const id = threadId.toLowerCase();
        const unavailable = exited && ([`session ${id} is archived`, `no rollout found for thread id ${id}`,
          `thread not found: ${id}`, `session not found: ${id}`].some(reason => output.includes(reason))
          || /(?:^|:\s*)(?:thread|session) not found[.!]?\s*$/im.test(stderr));
        const refused = exited && (unavailable || error.code === 2 || /(?:unknown|unrecognized) subcommand|not logged in/i.test(stderr));
        const uncertain = started && !refused;
        const description = uncertain ? 'Codex queue registration could not be confirmed.' : 'Codex could not queue the message.';
        reject(new CodexDeliveryError(description + (detail ? ' ' + detail : ''), uncertain, unavailable));
      });
    child.once('spawn', () => { started = true; });
  });
}
