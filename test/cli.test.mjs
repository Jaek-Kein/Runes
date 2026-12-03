import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { isolateCodex, mark, project } from './helpers.mjs';

test.beforeEach(isolateCodex);

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('provides help and version without scanning a project', () => {
  assert.match(run('--help').stdout, /Usage: runes/);
  assert.equal(run('--version').stdout, '0.1.0\n');
  assert.equal(run().status, 0);
});

test('scan emits clean JSON and validate returns successful status', async t => {
  const root = await project(t, { 'a.ts': mark('a') });
  const result = run('scan', root, '--format', 'json');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).nodes[0].id, 'test.a');
  assert.equal(run('validate', root, '--strict').status, 0);
});

test('warnings fail only in strict mode; source errors always fail', async t => {
  const root = await project(t, { 'a.ts': '// # £a.func\nfunction a() {}' });
  assert.equal(run('validate', root).status, 0);
  assert.equal(run('validate', root, '--strict').status, 1);
  const invalid = await project(t, { 'a.ts': '// # £stale.func id=a\nfunction a() {}' });
  const result = run('validate', invalid, '--format', 'json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).diagnostics[0].code, 'RUNES007');
});

test('feature filtering cannot hide duplicate ID failures elsewhere', async t => {
  const root = await project(t, {
    'a.ts': '// # £a.func id=a feature=auth\nfunction a() {}',
    'b.ts': `${mark('b', 'duplicate')}${mark('c', 'duplicate')}`,
  });
  const result = run('scan', root, '--feature', 'auth', '--format', 'json');
  const json = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.equal(json.nodes.length, 1);
  assert.equal(json.diagnostics.length, 2);
  assert.equal(json.files.length, 2);
});

test('writes reports to nested paths while leaving sources intact', async t => {
  const source = mark('a');
  const root = await project(t, { 'a.ts': source });
  const report = path.join(root, 'reports', 'markers.json');
  const result = run('scan', root, '--format', 'json', '--out', report);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(JSON.parse(await readFile(report, 'utf8')).nodes.length, 1);
  assert.equal(await readFile(path.join(root, 'a.ts'), 'utf8'), source);
  assert.equal(run('scan', root, '--out', path.join(root, 'a.ts')).status, 2);
});

test('a report path linked to source cannot overwrite the source target', async t => {
  const source = mark('a');
  const root = await project(t, { 'a.ts': source });
  const linked = path.join(root, 'report.json');
  try { await symlink(path.join(root, 'a.ts'), linked, 'file'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('File symlinks unavailable on this host'); return; } throw error; }
  const result = run('scan', root, '--format', 'json', '--out', linked);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(path.join(root, 'a.ts'), 'utf8'), source);
  assert.equal(JSON.parse(await readFile(linked, 'utf8')).nodes.length, 1);
});

test('rejects malformed arguments and config/I/O failures with exit 2', async t => {
  const root = await project(t, { 'a.ts': mark('a') });
  for (const args of [
    ['unknown'], ['scan', root, '--format', 'csv'], ['scan', root, '--format'],
    ['scan', root, '--unknown'], ['scan', root, 'extra'],
    ['validate', root, '--feature', 'auth'], ['scan', root, '--config', 'missing.json'],
    ['scan', path.join(root, 'missing')], ['scan', root, '--out', path.join(root, 'runes.config.json')],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Runes:/);
  }
});

test('graph CLI preserves the inventory contract and scopes a graph to members and direct neighbors', async t => {
  const root = await project(t, { 'feature.ts': [
    '// # £start.entry id=start feature=cart', 'function start(){ next(); }',
    '// # £next.func id=next feature=shared', 'function next(){ other(); }',
    '// # £other.func id=other', 'function other(){}',
  ].join('\n') });
  const graph = run('graph', root, '--feature', 'cart');
  assert.equal(graph.status, 0, graph.stderr);
  assert.deepEqual(JSON.parse(graph.stdout).nodes.map(n => n.id), ['start', 'next']);
  assert.deepEqual(JSON.parse(graph.stdout).edges.map(e => [e.source, e.target]), [['start', 'next']]);
  assert.match(run('graph', root, '--format', 'text').stdout, /call, verified/);
  assert.equal('edges' in JSON.parse(run('scan', root, '--format', 'json').stdout), false);
});
