// Executed by the bundled Node runtime. All inputs and output paths are supplied
// by desktop.test.mjs and belong to its temporary project and profile.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const {
  RUNES_DESKTOP_TEST_LOG: log,
  RUNES_DESKTOP_TEST_ROOT: root,
  RUNES_DESKTOP_TEST_THREAD: id,
  RUNES_DESKTOP_TEST_RECEIPT: receipt
} = process.env;
assert.ok(log && root && id && receipt, 'This fixture requires an isolated desktop test environment.');
const record = (data) => appendFileSync(log, JSON.stringify(data) + '\n', 'utf8');
const [command, ...args] = process.argv.slice(2);

if (command === 'app-server') {
  assert.deepEqual(args, ['--listen', 'stdio://']);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    const request = JSON.parse(line);
    record({ method: request.method });
    if (request.method === 'initialized') continue;
    let result = {};
    if (request.method === 'thread/list') {
      assert.equal(request.params.currentAccountOnly, true);
      assert.equal(request.params.archived, false);
      const chat = { id, name: 'Fixture chat', cwd: root, source: 'appServer' };
      result = { data: request.params.cwd.includes(root) ? [chat] : [], nextCursor: null };
    } else assert.equal(request.method, 'initialize');
    console.log(JSON.stringify({ id: request.id, result }));
  }
} else {
  assert.equal(command, 'queue');
  assert.equal(args.length, 3, 'The entire handoff prompt must be one argument.');
  assert.deepEqual(args.slice(0, 2), ['--thread', id]);
  assert.ok(args[2].startsWith('--message='));
  record({ method: 'queue', args });
  console.log(`Queued message ${receipt} for thread ${id}`);
}
