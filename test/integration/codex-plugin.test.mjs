import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { isolateCodex, mark, project } from '../helpers.mjs';

const run = promisify(execFile);
test.beforeEach(isolateCodex);

test('the packaged CLI and viewer bridge analyze a project outside the Runes checkout', async t => {
  const cache = await project(t, {});
  const root = await project(t, { 'app.ts': mark('start') });
  const built = new URL('../../dist/codex-marketplace/plugins/runes/', import.meta.url);
  await cp(built, cache, { recursive: true });
  const scripts = path.join(cache, 'skills', 'runes-markers', 'scripts');
  const { stdout } = await run(process.execPath, [path.join(scripts, 'runes.cjs'), 'graph', root]);
  const graph = JSON.parse(stdout);
  assert.deepEqual(graph.nodes.map(node => node.id), ['test.start']);
  const snapshot = await run(process.execPath, [path.join(scripts, 'workspace-bridge.js'), 'snapshot', root]);
  assert.deepEqual(JSON.parse(snapshot.stdout).value.graph, graph);
});
