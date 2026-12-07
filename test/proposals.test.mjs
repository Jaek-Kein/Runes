import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createProposal, getProposal, listProposals, updateProposal, verifyChanges } from '../dist/proposals.js';
import { buildGraph } from '../dist/graph.js';
import { isolateCodex, project, mark } from './helpers.mjs';

test.beforeEach(isolateCodex);

const position = { line: 1, column: 1, offset: 0 };
const range = { start: position, end: position };
const node = id => ({ id, name: id, role: 'func', identity: 'explicit', features: ['auth'], file: id + '.ts', declaration: range });
const addNode = { op: 'add-node', id: 'validate', role: 'func' };
const edge = { source: 'submit', target: 'validate', kind: 'call' };
const addEdge = { op: 'add-edge', ...edge };
const removeEdge = { op: 'remove-edge', ...edge };
const call = { ...edge, certainty: 'verified', file: 'submit.ts', range };
const graph = { nodes: [node('submit')], edges: [], diagnostics: [] };
const partial = { ...graph, nodes: [node('submit'), node('validate')] };
const complete = { ...partial, edges: [call] };
const intent = { title: 'Validate before submit', feature: 'auth', changes: [addNode, addEdge] };

test('a gate insertion verifies the selected call site and its onward call independently of parallel calls', async t => {
  const original = [
    '// # £submit.entry id=submit', 'function submit() {', '  publish(1); publish(2);', '}',
    '// # £publish.func id=publish', 'function publish(value) {}',
    '// # £approval.func id=approval', 'function approval(value) { if (allowed(value)) publish(value); }'
  ].join('\n');
  const root = await project(t, { 'app.js': original });
  const scan = async text => {
    await writeFile(path.join(root, 'app.js'), text);
    return buildGraph(root);
  };
  const graph = await buildGraph(root);
  const [first, second] = graph.edges.filter(e => e.source === 'submit' && e.target === 'publish');
  assert.notEqual(first.callSite, second.callSite);
  const site = { file: first.file, line: first.range.start.line, column: first.range.start.column, anchor: first.callSite };
  const step = { op: 'insert-step', kind: 'call', source: 'submit', target: 'publish', via: 'approval', site };
  const payload = { title: 'Require approval for the first publication', changes: [step] };
  const saved = await createProposal(root, payload, graph);
  assert.deepEqual(saved.changes, [step]);
  assert.equal(saved.verification.state, 'unmatched');
  assert.equal((await listProposals(root, graph))[0].id, saved.id);
  const wrong = await scan(original.replace('publish(2);', 'approval(2);'));
  assert.equal((await getProposal(root, saved.id, wrong)).verification.state, 'unmatched');
  await assert.rejects(createProposal(root, payload, wrong), /call site changed/);
  await assert.rejects(createProposal(root, { ...payload, changes: [{ ...step, via: 'submit' }] }, graph), /distinct/);
  const right = await scan('// shifted file\n' + original.replace('publish(1);', 'approval(context, 1);'));
  assert.equal((await getProposal(root, saved.id, right)).verification.state, 'matched');
  const noOnward = await scan(original.replace('publish(1);', 'approval(1);').replace('if (allowed(value)) publish(value);', 'return;'));
  assert.equal((await getProposal(root, saved.id, noOnward)).verification.state, 'unmatched');
  const bypass = await scan(original.replace('publish(1);', 'approval(publish(1));'));
  assert.equal((await getProposal(root, saved.id, bypass)).verification.state, 'unmatched');
});

test('a gate on an HTTP edge replaces only the selected fetch and preserves the onward method and URL', async t => {
  const request = "fetch('/api/login', { method: 'POST' })";
  const original = [
    '// # £login.http id=auth.login', 'function login() {',
    '  if (retry) return ' + request + ';', '  return ' + request + ';', '}',
    '// # £gate.func id=auth.gate', 'function gate() { return ' + request + '; }'
  ].join('\n');
  const root = await project(t, { 'api.js': original });
  const graph = await buildGraph(root);
  const [first, second] = graph.edges.filter(e => e.source === 'auth.login' && e.kind === 'request');
  assert.notEqual(first.callSite, second.callSite);
  const { line, column } = first.range.start;
  const change = { op: 'insert-step', kind: 'request', source: 'auth.login', via: 'auth.gate', target: 'endpoint:POST /api/login',
    site: { file: first.file, line, column, anchor: first.callSite } };
  const proposal = await createProposal(root, { title: 'Credential gate', changes: [change] }, graph);
  assert.deepEqual((await listProposals(root, graph))[0].changes, [change]);
  async function state(text) {
    await writeFile(path.join(root, 'api.js'), text);
    return (await getProposal(root, proposal.id, await buildGraph(root))).verification.state;
  }
  const routed = original.replace(request, 'gate()');
  assert.equal(await state(routed), 'matched');
  assert.equal(await state(original.replace('  return ' + request, '  return gate()')), 'unmatched');
  assert.equal(await state(original.replace(request, 'gate(' + request + ')')), 'unmatched');
  assert.equal(await state(routed.replace('function gate() { return ' + request, "function gate() { return fetch('/api/login')")), 'unmatched');
});

test('durable proposals keep draft changes separate and verify the latest source before acceptance', async t => {
  const root = await project(t, { 'app.ts': 'original' });
  assert.deepEqual(await listProposals(root, graph), []);
  assert.deepEqual(await readdir(root), ['app.ts']);
  const created = await createProposal(root, intent, graph);
  assert.equal(created.status, 'open');
  assert.equal(created.verification.state, 'unmatched');
  assert.equal(await readFile(path.join(root, 'app.ts'), 'utf8'), 'original');
  assert.deepEqual((await listProposals(root, graph)).map(item => item.id), [created.id]);
  await assert.rejects(updateProposal(root, created.id, { status: 'accepted' }, complete), /Cannot move/);
  await updateProposal(root, created.id, { status: 'in-progress', actor: 'build agent' }, graph);
  const submitted = await updateProposal(root, created.id, { status: 'submitted', note: 'Declaration is ready' }, partial);
  assert.equal(submitted.verification.state, 'partial');
  await assert.rejects(updateProposal(root, created.id, { status: 'accepted' }, partial), /Only fully matched/);
  const accepted = await updateProposal(root, created.id, { status: 'accepted', actor: 'reviewer' }, complete);
  assert.deepEqual(accepted.history.map(event => event.status), ['open', 'in-progress', 'submitted', 'accepted']);
  assert.equal(accepted.history.at(-1).verification, 'matched');
  assert.equal((await getProposal(root, created.id, partial)).verification.state, 'partial');
  assert.equal(accepted.history[2].note, 'Declaration is ready');
  await assert.rejects(updateProposal(root, created.id, { status: 'in-progress' }, complete), /Cannot move/);
});

test('concurrent writers preserve notes and only one participant claims an open proposal', async t => {
  const root = await project(t, {});
  const { id } = await createProposal(root, intent, graph);
  const claims = await Promise.allSettled(['one', 'two'].map(actor => updateProposal(root, id, { status: 'in-progress', actor }, graph)));
  assert.equal(claims.filter(result => result.status === 'fulfilled').length, 1);
  const notes = Array.from({ length: 6 }, (_, i) => 'note ' + i);
  await Promise.all(notes.map(note => updateProposal(root, id, { note }, graph)));
  assert.deepEqual((await getProposal(root, id, graph)).history.flatMap(item => item.note ? [item.note] : []).sort(), notes);
});

test('inferred, missing and ambiguous source evidence cannot satisfy a relationship change', () => {
  const inferred = { ...partial, edges: [{ ...call, certainty: 'inferred' }] };
  for (const change of [addEdge, removeEdge]) {
    assert.equal(verifyChanges([change], inferred).state, 'unmatched');
    assert.equal(verifyChanges([change], graph).state, 'unmatched');
    assert.equal(verifyChanges([change], { ...partial, diagnostics: [{ severity: 'error', file: 'bad.ts', code: 'RUNES011', message: 'Duplicate ID' }] }).state, 'blocked');
  }
  assert.equal(verifyChanges([removeEdge], complete).state, 'unmatched');
  assert.equal(verifyChanges([removeEdge], partial).state, 'matched');
  assert.equal(verifyChanges([removeEdge], { ...partial, diagnostics: [{ severity: 'warning', file: 'submit.ts', code: 'RUNES014' }] }).state, 'unmatched');
  assert.equal(verifyChanges([{ ...addNode, name: 'different' }], partial).state, 'unmatched');
});

test('invalid and contradictory changes cannot create records or escape the project', async t => {
  const root = await project(t, {});
  for (const changes of [[], [addEdge], [addNode, addNode], [addNode, addEdge, removeEdge], [{ ...addNode, role: 'made-up' }], [{ ...addEdge, op: 'exec' }]]) {
    await assert.rejects(createProposal(root, { ...intent, changes }, graph));
  }
  await assert.rejects(createProposal(root, { ...intent, source: 'edit' }, graph), /Unknown field/);
  await assert.rejects(getProposal(root, '../escape', graph), /Invalid proposal ID/);
  assert.deepEqual(await readdir(root), []);
});

test('removing the last literal request can satisfy its proposal after the derived endpoint disappears', () => {
  const removal = { op: 'remove-edge', kind: 'request', source: 'submit', target: 'endpoint:POST /api/login' };
  assert.equal(verifyChanges([removal], graph).state, 'matched');
  assert.equal(verifyChanges([removal], { ...graph, diagnostics: [{ severity: 'warning', code: 'RUNES014', file: 'submit.ts' }] }).state, 'unmatched');
});

test('card deletion requires the declaration to be removed, including when deleting the final marker', async t => {
  const original = '// # £Panel.component id=ui.panel\nexport function Panel() { return null; }\n';
  const root = await project(t, { 'Panel.tsx': original });
  const graph = await buildGraph(root);
  const change = { op: 'remove-node', id: 'ui.panel', role: 'component', name: 'Panel', file: 'Panel.tsx' };
  const proposal = await createProposal(root, { title: 'Remove Panel', changes: [change] }, graph);
  assert.equal(proposal.verification.state, 'unmatched');
  assert.deepEqual((await listProposals(root, graph))[0].changes, [change]);
  await assert.rejects(createProposal(root, { title: 'Stale card', changes: [{ ...change, name: 'OldPanel' }] }, graph), /declaration changed/);
  const state = async () => (await getProposal(root, proposal.id, await buildGraph(root))).verification.state;
  await writeFile(path.join(root, 'runes.config.json'), '{"version":1,"include":[]}');
  assert.equal(await state(), 'unmatched');
  await writeFile(path.join(root, 'runes.config.json'), '{"version":1}');
  await writeFile(path.join(root, 'Panel.tsx'), original.split('\n').slice(1).join('\n'));
  assert.equal(await state(), 'unmatched');
  await writeFile(path.join(root, 'Panel.tsx'), 'export {};\n');
  assert.equal(await state(), 'matched');
});

test('disconnect verifies the selected occurrence and retains both declarations and parallel calls', async t => {
  const original = '// # £caller.func id=caller\nfunction caller() { callee(1); callee(2); }\n' +
    '// # £callee.func id=callee\nfunction callee(value) {}\n';
  const root = await project(t, { 'app.js': original });
  const graph = await buildGraph(root);
  const [first, second] = graph.edges;
  const change = e => ({ op: 'remove-edge', source: e.source, target: e.target, kind: e.kind,
    site: { file: e.file, line: e.range.start.line, column: e.range.start.column, anchor: e.callSite } });
  const proposals = [];
  for (const e of [first, second]) {
    const p = await createProposal(root, { title: 'Disconnect one occurrence', changes: [change(e)] }, graph);
    assert.equal(p.verification.state, 'unmatched');
    proposals.push(p);
  }
  async function states(text) {
    await writeFile(path.join(root, 'app.js'), text);
    const scan = await buildGraph(root);
    return Promise.all(proposals.map(async p => (await getProposal(root, p.id, scan)).verification.state));
  }
  assert.deepEqual(await states(original.replace('callee(1); ', '')), ['matched', 'unmatched']);
  assert.deepEqual(await states(original.replace(' callee(2);', '')), ['unmatched', 'matched']);
  assert.deepEqual(await states(original.replace('callee(1); callee(2);', '')), ['unmatched', 'unmatched']);
  assert.deepEqual(await states(original.split('// # £callee')[0]), ['unmatched', 'unmatched']);
  await assert.rejects(createProposal(root, {title: 'Stale site', changes: [change(first)]}, await buildGraph(root)));
});

test('CLI handoff and verification use the selected project config and rescan after an agent edits code', async t => {
  const root = await project(t, {
    'app.ts': mark('submit', 'submit'),
    'runes.config.json': JSON.stringify({ version: 1, include: ['missing'] }),
    'feature.json': JSON.stringify({ version: 1, include: ['app.ts'] }),
  });
  const { id } = await createProposal(root, intent, graph);
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const run = async (action, args = []) => {
    const positionals = action === 'list' ? [root] : [id, root];
    const { stdout } = await promisify(execFile)(process.execPath, [cli, 'proposal', action, ...positionals, '--config', 'feature.json', ...args]);
    return JSON.parse(stdout);
  };
  assert.equal((await run('list'))[0].id, id);
  const handoff = await run('claim', ['--actor', 'editor']);
  assert.deepEqual(handoff.context.files, ['app.ts']);
  assert.equal(handoff.proposal.history.at(-1).actor, 'editor');
  await assert.rejects(run('verify'), error => error.code === 1 && JSON.parse(error.stdout).proposal.verification.state === 'unmatched');
  await writeFile(path.join(root, 'app.ts'), mark('validate', 'validate') + '\n// # £submit.func id=submit\nexport function submit() { validate(); }\n');
  const submitted = await run('submit', ['--note', 'Implemented both changes']);
  assert.equal(submitted.proposal.verification.state, 'matched');
  const checked = await run('verify');
  assert.ok(checked.context.expectations.every(item => item.check.met));
});
