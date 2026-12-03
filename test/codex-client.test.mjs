import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CodexDeliveryError, discoverCodexThreads, queueCodexMessage } from '../dist/codex-client.js';
import { project } from './helpers.mjs';

const first = '018f1234-0000-7000-8000-000000000001';
const second = '018f1234-0000-7000-8000-000000000002';
const receipt = '018f1234-0000-7000-8000-000000000099';
const fake = `
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const { RUNES_TEST_CODEX_MODE: mode, RUNES_TEST_CODEX_ROOT: root } = process.env;
const [command, ...args] = process.argv.slice(2);
const record = item => appendFileSync(root + '/calls.jsonl', JSON.stringify(item) + '\\n');
if (command === 'queue') {
  record({ command, args, cwd: process.cwd() });
  if (mode === 'refused') { console.error('thread not found'); process.exit(1); }
  if (mode === 'archived') { console.error('thread/queue/add failed: session ' + args[1] + ' is archived.'); process.exit(1); }
  if (mode === 'no-rollout') { console.error('invalid thread-store request: no rollout found for thread id ' + args[1] + ' (code -32603)'); process.exit(1); }
  if (mode === 'unsupported') { console.error('unrecognized subcommand queue'); process.exit(2); }
  if (mode === 'unconfirmed') { console.error('connection closed'); process.exit(1); }
  console.log('Queued message ${receipt} for thread ' + args[1] + '.');
} else {
  assert.equal(command, 'app-server');
  let initialized = false;
  for await (const line of createInterface({ input: process.stdin })) {
    const message = JSON.parse(line);
    record({ method: message.method, params: message.params });
    const reply = result => process.stdout.write(JSON.stringify({ id: message.id, result }) + '\\n');
    if (message.method === 'initialize') {
      reply({ userAgent: 'codex-test' });
    } else if (message.method === 'initialized') {
      initialized = true;
    } else if (message.method === 'thread/list') {
      assert.ok(initialized);
      assert.equal(message.params.archived, false);
      assert.equal(message.params.currentAccountOnly, true);
      assert.ok(message.params.cwd.includes(root));
      assert.deepEqual(message.params.sourceKinds, ['cli', 'vscode', 'appServer']);
      const row = {id:'${first}', source:'vscode', cwd:root, name:'Project chat', updatedAt:1700000000, preview:'never return preview'};
      if (mode === 'repeated') { reply({data:[row], nextCursor:'repeat'}); continue; }
      if (mode === 'protocol-error') {
        console.log(JSON.stringify({id:message.id, error:{code:-32600, message:'Unsupported field'}})); continue;
      }
      if (!message.params.cursor) {
        console.log(JSON.stringify({method:'thread/started',params:{}}));
        reply({data:[row, {...row, id:'${second}', source:{subAgent:{}}}, {...row, id:'${second}', parentThreadId:'${first}'},
          {...row,id:'${second}',cwd:root+'/child'}, {...row,id:'${second}',archived:true}, {...row,id:'${second}',source:'exec'}],
          nextCursor:'opaque page 2'});
      } else {
        assert.equal(message.params.cursor, 'opaque page 2');
        reply({data:[row, {id:'${second}', cwd:root, source:'appServer', preview:'private'}],nextCursor:null});
      }
    } else { throw Error('Unexpected operation'); }
  }
  if (mode === 'linger') { record({ pid: process.pid }); setInterval(() => {}, 60000); }
}
`;

function setEnv(t, key, value) {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key]; else process.env[key] = value;
  t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
}

async function fixture(t, mode) {
  const root = await project(t, { 'mock client.mjs': fake });
  setEnv(t, 'RUNES_CODEX_BIN', path.join(root, 'mock client.mjs'));
  setEnv(t, 'RUNES_TEST_CODEX_MODE', mode);
  setEnv(t, 'RUNES_TEST_CODEX_ROOT', root);
  return root;
}

test('discovers only matching top-level project chats across pages, without transcript content', async t => {
  const root = await fixture(t, 'list');
  const differentProject = await project(t, {});
  assert.deepEqual(await discoverCodexThreads(root, differentProject), [
    {id:first, name:'Project chat', updatedAt:'2023-11-14T22:13:20.000Z'}, {id:second},
  ]);
  const calls = (await readFile(path.join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(calls.map(c => c.method), ['initialize', 'initialized', 'thread/list', 'thread/list']);
  for (const { params } of calls.filter(c => c.method === 'thread/list')) {
    assert.ok(!params.cwd.includes(differentProject));
  }
});

test('rejects repeated cursors and reports backend protocol errors without widening scope', async t => {
  const root = await fixture(t, 'repeated');
  await assert.rejects(discoverCodexThreads(root), /pagination cursor/);
  process.env.RUNES_TEST_CODEX_MODE = 'protocol-error';
  await assert.rejects(discoverCodexThreads(root), /Unsupported field/);
});

test('reaps an app-server that ignores EOF before finishing discovery', async t => {
  const root = await fixture(t, 'linger');
  await discoverCodexThreads(root);
  const records = (await readFile(path.join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const { pid } = records.at(-1);
  assert.ok(Number.isInteger(pid));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('queues the exact multiline message as one argument and returns its receipt', async t => {
  const root = await fixture(t, 'queue');
  const text = '--remote abc\n & "한글" $(no-command) %PATH%';
  assert.equal(await queueCodexMessage(first, text, root), receipt);
  const call = JSON.parse(await readFile(path.join(root, 'calls.jsonl'), 'utf8'));
  assert.deepEqual(call.args, ['--thread', first, '--message=' + text]);
  assert.notEqual(call.cwd, root);
  assert.notEqual(call.cwd, tmpdir());
});

test('separates a CLI rejection or missing executable from a lost delivery acknowledgement', async t => {
  const root = await fixture(t, 'refused');
  const isError = (uncertain, unavailable = false) => e => e instanceof CodexDeliveryError &&
    e.uncertain === uncertain && e.unavailableThread === unavailable;
  await assert.rejects(queueCodexMessage(first, 'a', root), isError(false, true));
  process.env.RUNES_TEST_CODEX_MODE = 'archived';
  await assert.rejects(queueCodexMessage(first, 'a', root), isError(false, true));
  process.env.RUNES_TEST_CODEX_MODE = 'no-rollout';
  await assert.rejects(queueCodexMessage(first, 'a', root), isError(false, true));
  process.env.RUNES_TEST_CODEX_MODE = 'unsupported';
  await assert.rejects(queueCodexMessage(first, 'a', root), isError(false));
  process.env.RUNES_TEST_CODEX_MODE = 'unconfirmed';
  await assert.rejects(queueCodexMessage(first, 'b', root), isError(true));
  process.env.RUNES_CODEX_BIN = path.join(root, 'not-installed');
  await assert.rejects(queueCodexMessage(first, 'c', root), isError(false));
  await assert.rejects(queueCodexMessage('invalid', 'd', root), isError(false));
});

test('ignores relative PATH entries and executable candidates supplied by the scanned project', async t => {
  const root = await project(t, {});
  await writeFile(path.join(root, process.platform === 'win32' ? 'codex.exe' : 'codex'), 'not a client', {mode:0o755});
  setEnv(t, 'RUNES_CODEX_BIN', undefined);
  setEnv(t, 'PATH', ['.', '', root].join(path.delimiter));
  setEnv(t, 'ProgramFiles', root);
  setEnv(t, 'SystemRoot', root);
  setEnv(t, 'APPDATA', root);
  await assert.rejects(discoverCodexThreads(root), /Codex CLI was not found/);
  await assert.rejects(queueCodexMessage(first, 'not sent', root), e => e instanceof CodexDeliveryError && !e.uncertain && /not found/.test(e.message));
});
