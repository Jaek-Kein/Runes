import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import Ajv from 'ajv';
import { buildGraph } from '../dist/graph.js';
import { mark, project } from './helpers.mjs';

const edge = item => [item.source, item.kind, item.target, item.certainty];
const schema = JSON.parse(await readFile(new URL('../schemas/graph.schema.json', import.meta.url), 'utf8'));
const valid = new Ajv().compile(schema);

test('login graph resolves the render, callback, calls and literal endpoint to source evidence', async () => {
  const example = new URL('../examples/login/', import.meta.url);
  const graph = await buildGraph(fileURLToPath(example));
  assert.ok(valid(graph), JSON.stringify(valid.errors));
  assert.deepEqual(graph.diagnostics, []);
  const gate = 'card.8f32b27a-d97a-44e4-adcc-e0f002c4fe0f';
  assert.deepEqual(graph.nodes.map(n => n.id).sort(), ['auth.login-form', 'auth.login-page', 'auth.login-request',
    'auth.submit', 'auth.validate-credentials', gate, 'endpoint:POST /api/login']);
  assert.deepEqual(graph.edges.map(edge), [
    ['auth.submit', 'call', 'auth.login-request', 'verified'],
    ['auth.login-form', 'event', 'auth.submit', 'inferred'],
    ['auth.login-page', 'render', 'auth.login-form', 'verified'],
    ['auth.login-request', 'call', gate, 'verified'],
    [gate, 'call', 'auth.validate-credentials', 'verified'],
    [gate, 'request', 'endpoint:POST /api/login', 'verified'],
  ]);
  const source = await readFile(new URL('LoginPage.tsx', example), 'utf8');
  const render = graph.edges.find(e => e.kind === 'render');
  assert.equal(source.slice(render.range.start.offset, render.range.end.offset), 'LoginForm');
  assert.deepEqual(await buildGraph(fileURLToPath(example)), graph);
});

test('resolves local aliases, re-exports, namespace and default imports; respects lexical boundaries', async t => {
  const root = await project(t, {
    'lib/task.ts': '// # £work.func id=lib.work\nexport default function work() {}\n' + mark('useFlag', 'lib.hook', 'hook'),
    'lib/index.ts': "export { default as run, useFlag } from './task.js';",
    'other.ts': mark('run', 'other.run'),
    'view.tsx': `import { run as action, useFlag } from './lib';
import * as lib from './lib';
import work from './lib/task';
import type { run as typeOnly } from './lib';
const alias = action;
// # £View.component id=app.view
export function View() {
  alias(); lib.run(); work(); useFlag();
  { const action = () => {}; action(); }
  typeOnly();
  function uncalled() { action(); }
  const alsoUncalled = () => work();
  return <button onClick={action}/>;
}`,
  });
  const graph = await buildGraph(root);
  assert.deepEqual(graph.diagnostics, []);
  assert.deepEqual(graph.edges.map(edge), [
    ...Array.from({ length: 3 }, () => ['app.view', 'call', 'lib.work', 'verified']),
    ['app.view', 'call', 'lib.hook', 'verified'], ['app.view', 'event', 'lib.work', 'verified'],
  ]);
});

test('attributes calls to nested marked declarations and store references to their real binding', async t => {
  const root = await project(t, {
    'state.ts': '// # £state.store id=state\nexport const state = { count: 0 };',
    'feature.ts': `import { state as shared } from './state';
// # £outer.hook id=outer
export function outer() {
  // # £inner.func id=inner
  function inner() { shared.count = 1; return shared.count; }
  shared.count++;
  { const shared = { count: 3 }; shared.count = 2; }
  return inner();
}`,
  });
  const graph = await buildGraph(root);
  assert.deepEqual(graph.edges.map(edge), [
    ['inner', 'write', 'state', 'verified'], ['inner', 'read', 'state', 'verified'],
    ['outer', 'read', 'state', 'verified'], ['outer', 'write', 'state', 'verified'],
    ['outer', 'call', 'inner', 'verified'],
  ]);
});

test('omits dynamic or shadowed fetch, preserving actual methods and shared endpoint evidence', async t => {
  const root = await project(t, {
    'feature.ts': `// # £first.http id=first feature=one
export function first(url, opts) {
  fetch(url); fetch('/unknown', {method: 'GET', ...opts});
  fetch('/known', {...opts, method: 'post'});
  { const fetch = () => {}; fetch('/shadow'); }
  { const window = { fetch() {} }; window.fetch('/shadow'); }
}
// # £second.func id=second feature=two
export function second() { globalThis.fetch('/known', {method:'POST'}); fetch('/default'); }`,
  });
  const graph = await buildGraph(root);
  assert.ok(valid(graph), JSON.stringify(valid.errors));
  assert.deepEqual(graph.diagnostics.map(d => d.code), ['RUNES014', 'RUNES014']);
  assert.deepEqual(graph.edges.map(e => e.target), ['endpoint:POST /known', 'endpoint:POST /known', 'endpoint:GET /default']);
  assert.deepEqual(graph.nodes.find(n => n.id === 'endpoint:POST /known').features, ['one', 'two']);
});

test('isolates duplicate identities, excluded files and syntax errors while retaining project diagnostics', async t => {
  const root = await project(t, {
    'runes.config.json': JSON.stringify({ version: 1, include: ['src'] }),
    'hidden.ts': mark('hidden', 'outside'),
    'src/a.ts': mark('first', 'dup'),
    'src/b.ts': mark('second', 'dup'),
    'src/broken.ts': '// # £bad.func id=broken\nexport function bad(',
    'src/main.ts': "import { first } from './a'; import { hidden } from '../hidden';\n"
      + '// # £main.entry id=main\nexport function main() { first(); hidden(); }',
  });
  const graph = await buildGraph(root);
  assert.ok(valid(graph), JSON.stringify(valid.errors));
  assert.deepEqual(graph.nodes.map(n => n.id), ['main']);
  assert.deepEqual(graph.edges, []);
  assert.equal(graph.diagnostics.filter(d => d.code === 'RUNES011').length, 2);
  assert.ok(graph.diagnostics.some(d => d.code === 'RUNES010'));
});
