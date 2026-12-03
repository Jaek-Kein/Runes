import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalize(value: string): string {
  if (process.platform !== 'win32') return value;
  if (value.startsWith('\\\\?\\UNC\\')) value = '\\\\' + value.slice(8);
  else if (value.startsWith('\\\\?\\')) value = value.slice(4);
  return value.toLowerCase();
}

async function directory(root: string) {
  const project = await realpath(path.resolve(root));
  if (!(await stat(project)).isDirectory()) throw new Error('The project root must be a directory.');
  const home = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'));
  const profile = await realpath(home).catch(() => home);
  const key = createHash('sha256').update(normalize(profile)).update('\0').update(normalize(project)).digest('hex');
  return path.join(process.env.RUNES_STATE_DIR || path.join(homedir(), '.runes'), 'codex-sessions', key);
}

// # £registerSession.func id=runes.register-codex-session feature=collaboration
export async function registerSession(root: string, explicitId?: string): Promise<void> {
  const id = explicitId ?? process.env.CODEX_THREAD_ID;
  if (!id || !uuid.test(id)) return;
  // Recent Codex versions also expose the shared root-session ID. A tool
  // running in a spawned agent must not register its child thread as the owner.
  if (explicitId === undefined && process.env.CODEX_SESSION_ID &&
      process.env.CODEX_SESSION_ID.toLowerCase() !== id.toLowerCase()) return;
  const dir = await directory(root);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, randomUUID() + '.tmp');
  try {
    await writeFile(temp, '', { flag: 'wx', mode: 0o600 });
    await rename(temp, path.join(dir, id.toLowerCase() + '.session'));
  } finally { await rm(temp, { force: true }); }
}

export async function listRegisteredThreads(root: string): Promise<{ id: string; updatedAt: string }[]> {
  const dir = await directory(root);
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const found = await Promise.all(entries.filter(entry => entry.isFile() && entry.name.endsWith('.session'))
    .map(async entry => {
      const id = entry.name.slice(0, -8);
      if (!uuid.test(id)) return undefined;
      const info = await stat(path.join(dir, entry.name)).catch(() => undefined);
      if (info?.isFile()) return { id, updatedAt: info.mtime.toISOString() };
    }));
  return found.filter(item => item !== undefined).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

export async function forgetRegisteredThread(root: string, id: string): Promise<void> {
  if (uuid.test(id)) await rm(path.join(await directory(root), id.toLowerCase() + '.session'), { force: true });
}
