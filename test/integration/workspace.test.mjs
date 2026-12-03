import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { startWorkspace } from '../../dist/workspace.js';
import { isolateCodex, project } from '../helpers.mjs';

test.beforeEach(isolateCodex);

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));
const original = '// # £save.func id=cart.save feature=cart\nexport function save() {}\n';
const receipt = '// # £receipt.func id=cart.receipt feature=cart\nexport function receipt() {}\n';

async function waitFor(workspace, predicate) {
  const limit = Date.now() + 15_000;
  while (Date.now() < limit) {
    const result = await fetch(workspace + '/api/workspace');
    if (result.ok) {
      const data = await result.json();
      if (predicate(data)) return data;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('The Rust viewer did not publish the expected snapshot.');
}

test('real viewer carries a visual proposal through agent edits, live verification, review and restart', {timeout: 60_000}, async t => {
  const root = await project(t, { 'src/cart.ts': original, 'scope.json': '{"version":1,"include":["src"]}' });
  const options = { port: 0, config: 'scope.json' };
  const viewer = await startWorkspace(root, options);
  t.after(() => viewer.close());
  const { url } = viewer;
  const post = (route, body, origin = url) => fetch(url + route, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const first = await waitFor(url, data => data.graph.nodes.length === 1);
  assert.deepEqual(first.proposals, []);
  assert.match(await (await fetch(url)).text(), /Flow map/i);
  assert.equal((await fetch(url + '/api/source?file=scope.json')).status, 404);
  assert.equal((await (await fetch(url + '/api/source?file=src%2Fcart.ts')).json()).content, original);
  assert.equal((await post('/api/proposals', {}, 'https://other.invalid')).status, 403);
  const events = new AbortController();
  t.after(() => events.abort());
  const stream = await fetch(url + '/api/events', { signal: events.signal });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  const nextUpdate = async () => {
    let frames = '';
    while (!frames.includes('event: update')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      frames += chunk.value;
    }
  };
  await nextUpdate();
  const created = await post('/api/proposals', { title: 'Issue a receipt on save', feature: 'cart', changes: [
    { op: 'add-node', id: 'cart.receipt', role: 'func' },
    { op: 'add-edge', kind: 'call', source: 'cart.save', target: 'cart.receipt' },
  ] });
  assert.equal(created.status, 201);
  const proposal = await created.json();
  const route = '/api/proposals/' + proposal.id;
  assert.equal(proposal.verification.state, 'unmatched');
  assert.equal(await readFile(path.join(root, 'src/cart.ts'), 'utf8'), original);
  await nextUpdate();
  events.abort();
  const agent = async action => JSON.parse((await run(process.execPath, [cli, 'proposal', action, proposal.id, root, '--config', 'scope.json'])).stdout);
  assert.deepEqual((await agent('show')).context.files, ['src/cart.ts']);
  await agent('claim');
  await agent('submit');
  assert.equal((await post(route, {status: 'accepted'})).status, 409);
  await writeFile(path.join(root, 'src/cart.ts'), receipt + original.replace('{}', '{ receipt(); }'));
  await waitFor(url, data => data.proposals[0]?.verification.state === 'matched');
  assert.equal((await agent('verify')).proposal.verification.state, 'matched');
  assert.equal((await (await post(route, {status:'accepted', note:'Reviewed the implementation.'})).json()).status, 'accepted');
  await mkdir(path.join(root, 'src/slices.v2'));
  await rename(path.join(root, 'src/cart.ts'), path.join(root, 'src/slices.v2/cart.ts'));
  await waitFor(url, data => data.graph.nodes.length === 2 && data.graph.nodes.every(n => n.file === 'src/slices.v2/cart.ts'));
  await viewer.close();
  const reopened = await startWorkspace(root, options);
  t.after(() => reopened.close());
  const review = await waitFor(reopened.url, data => data.proposals[0]?.status === 'accepted');
  assert.equal(review.proposals[0].history.at(-1).note, 'Reviewed the implementation.');
  await rm(path.join(root, 'src/slices.v2/cart.ts'));
  await waitFor(reopened.url, data => !data.graph.nodes.length && data.proposals[0].verification.state === 'unmatched');
});
