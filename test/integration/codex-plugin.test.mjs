import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, unlink } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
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

test('Codex sidebar and thread entrypoints serve an MCP App and use its project scope', async t => {
  const client = new Client({ name: 'runes-test', version: '1' });
  t.after(() => client.close());
  const cache = await project(t, {});
  const root = await project(t, { 'app.ts': mark('start'), 'notes.txt': 'outside the scan' });
  await cp(new URL('../../dist/codex-marketplace/plugins/runes/', import.meta.url), cache, { recursive: true });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(cache, 'skills', 'runes-markers', 'scripts', 'sidebar.cjs')],
    cwd: root,
  }));
  const inventory = await client.listTools();
  const entry = inventory.tools.find(tool => tool.name === 'open_map');
  assert.deepEqual(entry._meta['openai/ui'].entrypoints, [{ type: 'global' }, { type: 'thread' }]);
  // A running chat can request its UI after Codex has retired the previous package.
  await unlink(path.join(cache, 'skills', 'runes-markers', 'scripts', 'sidebar.html'));
  const { contents } = await client.readResource({ uri: entry._meta.ui.resourceUri });
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  const oldTabUri = 'ui://runes/workspace-0.4.1.html';
  const oldTab = await client.readResource({ uri: oldTabUri });
  assert.equal(oldTab.contents[0].uri, oldTabUri);
  assert.equal(oldTab.contents[0].text, contents[0].text);
  assert.equal(contents[0]._meta['openai/ui'].preferredDisplayMode, 'fullscreen');
  assert.ok(contents[0]._meta['openai/ui'].availableDisplayModes.includes('fullscreen'));
  assert.ok(contents[0].text.includes('id="graph"'));
  const toolbar = contents[0].text.match(/<div id="canvas-tools"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  assert.deepEqual([...toolbar.matchAll(/<button[^>]+data-mode="([^"]+)"/g)].map(match => match[1]), ['cursor', 'arrow']);
  const open = await client.callTool({ name: 'open_map', arguments: {} });
  assert.ok(!open.isError);
  const call = (name, args) => client.callTool({ name, arguments: { projectRoot: root, ...args } });
  const snapshot = await call('read_workspace');
  assert.deepEqual(snapshot._meta['runes/data'].graph.nodes.map(node => node.id), ['test.start']);
  const source = await call('read_source', { file: 'app.ts' });
  assert.equal(source._meta['runes/data'].content, mark('start'));
  assert.equal((await call('read_source', { file: 'notes.txt' })).isError, true);
  const change = { op: 'add-node', id: 'test.end', role: 'func' };
  const created = await call('change_proposal', { payload: { title: 'Mark end', feature: 'test', changes: [change] } });
  assert.equal(created._meta['runes/data'].changes[0].id, 'test.end');
  assert.equal((await call('read_workspace'))._meta['runes/data'].proposals.length, 1);
  const id = created._meta['runes/data'].id;
  const reservations = await Promise.all([call('prepare_panel_message', { id }), call('prepare_panel_message', { id })]);
  const replies = reservations.map(reply => reply._meta['runes/data']);
  assert.equal(replies.filter(reply => reply.token).length, 1);
  assert.equal(replies.filter(reply => reply.delivery?.status === 'pending').length, 1);
  const first = replies.find(reply => reply.token);
  assert.ok(first.text.includes(id) && first.text.includes(root) && first.text.includes('Mark end'));
  assert.ok(!(await call('finish_panel_message', { id, token: first.token, outcome: 'rejected' })).isError);
  const retry = (await call('prepare_panel_message', { id }))._meta['runes/data'];
  assert.notEqual(retry.token, first.token);
  assert.ok((await call('finish_panel_message', { id, token: first.token, outcome: 'queued' })).isError);
  const receipt = (await call('finish_panel_message', { id, token: retry.token, outcome: 'queued' }))._meta['runes/data'];
  assert.equal(receipt.status, 'queued');
  assert.deepEqual((await call('prepare_panel_message', { id }))._meta['runes/data'], { delivery: receipt });
});
