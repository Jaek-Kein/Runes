import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { forgetRegisteredThread, listRegisteredThreads, registerSession } from '../dist/codex-sessions.js';
import { project } from './helpers.mjs';

const id = '018f009e-ba32-70f1-919d-c50afa133764';
const otherId = '018f009e-ba32-70f1-919d-c50afa133765';
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

async function setup(t) {
  const base = await project(t, { '프로젝트/a.ts': 'export const a = 0;', 'another/a.ts': '' });
  const env = {
    RUNES_STATE_DIR: path.join(base, 'app state'), CODEX_HOME: path.join(base, 'codex'),
    CODEX_THREAD_ID: id, CODEX_SESSION_ID: id,
  };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  return { base, root: path.join(base, '프로젝트'), other: path.join(base, 'another') };
}

test('registrations are bound to a canonical project and Codex profile, sorted, and removable individually', async t => {
  const { base, root, other } = await setup(t);
  assert.deepEqual(await listRegisteredThreads(root), []);
  await registerSession(path.join(root, '..', path.basename(root)));
  await Promise.all([registerSession(root, id.toUpperCase()), registerSession(root, otherId)]);
  const registrations = await listRegisteredThreads(root);
  assert.deepEqual(registrations.map(v => v.id).sort(), [id, otherId]);
  assert.ok(registrations.every(v => new Date(v.updatedAt).toISOString() === v.updatedAt));
  assert.ok(registrations[0].updatedAt >= registrations[1].updatedAt);
  assert.deepEqual(await listRegisteredThreads(other), []);
  assert.deepEqual(await readdir(root), ['a.ts']);
  process.env.CODEX_HOME = path.join(base, 'other profile');
  assert.deepEqual(await listRegisteredThreads(root), []);
  process.env.CODEX_HOME = path.join(base, 'codex');
  await forgetRegisteredThread(root, '../' + id);
  await forgetRegisteredThread(root, otherId);
  assert.deepEqual((await listRegisteredThreads(root)).map(v => v.id), [id]);
});

test('ordinary agent commands register top-level sessions and tolerate unavailable registration storage', async t => {
  const { base, root } = await setup(t);
  const invoke = (name, ...args) => promisify(execFile)(process.execPath, [cli, name, ...args], { cwd:base, env:process.env });
  await invoke('scan', root);
  assert.deepEqual((await listRegisteredThreads(root)).map(v => v.id), [id]);
  await forgetRegisteredThread(root, id);
  process.env.CODEX_SESSION_ID = otherId;
  await invoke('proposal', 'list', root);
  assert.deepEqual(await listRegisteredThreads(root), []);
  await registerSession(root, '../../outside');
  assert.deepEqual(await listRegisteredThreads(root), []);
  delete process.env.CODEX_SESSION_ID;
  await invoke('proposal', 'list', root);
  assert.deepEqual((await listRegisteredThreads(root)).map(v => v.id), [id]);
  const blocked = path.join(base, 'regular-file');
  await writeFile(blocked, '');
  process.env.RUNES_STATE_DIR = blocked;
  assert.match((await invoke('validate', root)).stdout, /1 file/);
});
