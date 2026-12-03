import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { forgetRegisteredThread, listRegisteredThreads, registerSession } from '../dist/codex-sessions.js';
import { projectSessions, sendProposal } from '../dist/handoff.js';
import { createProposal, getProposal, updateProposal, writeDelivery } from '../dist/proposals.js';
import { project } from './helpers.mjs';

// The mock shares files only within the test's temporary Codex profile.
const fixture = `import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
const file = name => path.join(process.env.CODEX_HOME, name);
const settings = JSON.parse(readFileSync(file('settings.json')));
if (process.argv[2] === 'app-server') {
  for await (const line of createInterface({input:process.stdin})) {
    const {id,method} = JSON.parse(line);
    if (!id) continue;
    if (method === 'thread/list' && settings.offline) process.exit(1);
    console.log(JSON.stringify({id,result: method === 'thread/list' ? {data:settings.rows} : {}}));
  }
} else if (process.argv[2] === 'queue') {
  appendFileSync(file('attempts'), JSON.stringify(process.argv.slice(3)) + '\\n');
  if (settings.mode === 'refuse') { console.error('thread not found'); process.exit(2); }
  if (settings.mode === 'uncertain') process.exit(1);
  await new Promise(resolve => setTimeout(resolve, 150));
  console.log('Queued message ' + settings.receipt + ' for thread ' + process.argv[4]);
} else process.exit(2);
`;

test('a proposal has one durable delivery across competing senders, errors, and agent claims', async t => {
  const sandbox = await project(t, { 'codex.mjs': fixture });
  const root = path.join(sandbox, "project's checkout");
  const profile = path.join(sandbox, 'profile');
  await Promise.all([mkdir(root), mkdir(profile)]);
  for (const [key, value] of Object.entries({ RUNES_STATE_DIR: path.join(sandbox, 'state'), CODEX_HOME: profile,
    RUNES_CODEX_BIN: path.join(sandbox, 'codex.mjs'), CODEX_THREAD_ID: '', CODEX_SESSION_ID: '' })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const graph = { nodes: [], edges: [], diagnostics: [], files: [] };
  const newProposal = () => createProposal(root, { title: 'Requested change',
    description: 'This private proposal text stays in its project.', changes: [{ op: 'add-node', id: 'app.finish', role: 'func' }] }, graph);
  const threadId = randomUUID(), other = randomUUID(), receipt = randomUUID();
  const rows = [threadId, other].map((id, i) => ({id, cwd:root, source:'cli', name:'Chat ' + i}));
  const mode = (mode, overrides = {}) => writeFile(path.join(profile, 'settings.json'), JSON.stringify({mode, rows, receipt, ...overrides}));
  const attempts = async () => (await readFile(path.join(profile, 'attempts'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const send = (id, thread = threadId) => sendProposal(root, id, {threadId:thread}, graph,
    {exe: path.join(sandbox, 'portable', 'Runes.exe'), config: "suite's scope.json"});
  await mode('ok');
  assert.equal((await projectSessions(root)).candidates.length, 2);
  await registerSession(root, threadId);
  assert.deepEqual((await projectSessions(root)).candidates.map(c => [c.id, c.source]), [[threadId, 'registered']]);
  await registerSession(root, other);
  assert.deepEqual((await projectSessions(root)).candidates.map(c => c.name).sort(), ['Chat 0', 'Chat 1']);
  await mode('ok', { offline:true });
  const offline = await projectSessions(root);
  assert.ok(offline.warning);
  assert.equal(offline.candidates.length, 2);
  await forgetRegisteredThread(root, other);
  await mode('ok', { rows:[] });
  assert.equal((await projectSessions(root)).candidates[0].id, threadId);
  await mode('ok');
  const proposal = await newProposal();
  await assert.rejects(send(proposal.id, randomUUID()), e => e.statusCode === 409);
  await assert.rejects(send(proposal.id, other), e => e.statusCode === 409);
  const results = await Promise.all([send(proposal.id), send(proposal.id), send(proposal.id)]);
  assert.ok(results.some(d => d.status === 'queued'));
  assert.equal((await attempts()).length, 1);
  const message = (await attempts())[0].at(-1);
  for (const required of [proposal.id, 'Runes.exe', '$runes-markers', '--config']) assert.ok(message.includes(required));
  assert.ok(!message.includes(proposal.description));
  await updateProposal(root, proposal.id, {status:'in-progress'}, graph);
  assert.equal((await send(proposal.id)).receipt, receipt);
  await assert.rejects(send(proposal.id, other), e => e.statusCode === 409);
  assert.equal((await attempts()).length, 1);
  const refused = await newProposal();
  await mode('refuse');
  await assert.rejects(send(refused.id), e => e.statusCode === 409 && /Refresh chats/.test(e.message));
  assert.equal((await getProposal(root, refused.id, graph)).delivery, undefined);
  assert.deepEqual(await listRegisteredThreads(root), []);
  await mode('ok');
  assert.equal((await send(refused.id)).status, 'queued');
  const lost = await newProposal();
  await mode('uncertain');
  assert.equal((await send(lost.id)).status, 'uncertain');
  await mode('ok');
  assert.equal((await send(lost.id)).status, 'uncertain');
  assert.equal((await attempts()).length, 4);
  const claimed = await newProposal();
  await updateProposal(root, claimed.id, {status:'in-progress'}, graph);
  await assert.rejects(send(claimed.id), e => e.statusCode === 409);
  const interrupted = await newProposal();
  const pending = {status:'pending', threadId, at:new Date().toISOString()};
  await writeDelivery(root, interrupted.id, pending);
  assert.deepEqual(await send(interrupted.id), pending);
  assert.equal((await attempts()).length, 4);
  await mode('ok', { offline:true });
  await registerSession(root, threadId);
  const fallback = await projectSessions(root);
  assert.deepEqual(fallback.candidates.map(c => c.id), [threadId]);
});
