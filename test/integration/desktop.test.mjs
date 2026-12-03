import assert from 'node:assert/strict';
import { exec, execFile, spawn } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, realpath, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { project } from '../helpers.mjs';

const run = promisify(execFile);
const exe = fileURLToPath(new URL('../../dist/desktop/Runes.exe', import.meta.url));
const fakeCodex = fileURLToPath(new URL('../fixtures/desktop-codex.mjs', import.meta.url));
const threadId = '018f9999-0000-7000-8000-000000000001';
const receiptId = '018f9999-0000-7000-8000-000000000002';

async function isolatedEnvironment(scratch, root) {
  // Only retain Windows' own paths/architecture for process and WebView startup.
  // Neither DPAPI profile data, Codex credentials, current session IDs nor the
  // user's PATH, NODE_OPTIONS or installed Codex CLI participate in this test.
  const env = {};
  for (const key of ['SystemRoot', 'SystemDrive', 'WINDIR', 'ComSpec', 'ProgramData', 'ALLUSERSPROFILE', 'PUBLIC',
    'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
    'OS', 'PATHEXT', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'USERDOMAIN_ROAMINGPROFILE', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const profile = path.join(scratch, 'test profile');
  Object.assign(env, {
    PATH: path.join(env.SystemRoot, 'System32'), HOME: profile, USERPROFILE: profile,
    APPDATA: path.join(profile, 'Roaming'), LOCALAPPDATA: path.join(profile, 'Local'),
    TEMP: path.join(profile, 'temp'), TMP: path.join(profile, 'temp'),
    CODEX_HOME: path.join(profile, '.codex'), RUNES_STATE_DIR: path.join(profile, 'Runes state'),
    RUNES_CODEX_BIN: path.join(scratch, 'fixture-codex.mjs'),
    RUNES_DESKTOP_TEST_LOG: path.join(scratch, 'fixture-calls.jsonl'), RUNES_DESKTOP_TEST_ROOT: root,
    RUNES_DESKTOP_TEST_THREAD: threadId, RUNES_DESKTOP_TEST_RECEIPT: receiptId
  });
  await Promise.all([env.LOCALAPPDATA, env.APPDATA, env.TEMP, env.CODEX_HOME, env.RUNES_STATE_DIR]
    .map(dir => mkdir(dir, { recursive: true })));
  await copyFile(fakeCodex, env.RUNES_CODEX_BIN);
  await writeFile(env.RUNES_DESKTOP_TEST_LOG, '');
  return env;
}

async function queuedMessages(env) {
  const log = await readFile(env.RUNES_DESKTOP_TEST_LOG, 'utf8');
  return log.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)).filter(item => item.method === 'queue');
}

function runInstalledHook(handler, input, options) {
  return new Promise((resolve, reject) => {
    const child = exec(handler.commandWindows ?? handler.command, options, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
    child.stdin.end(JSON.stringify(input));
  });
}

test('the distributed EXE alone opens a project and completes an agent handoff', {
  skip: process.platform !== 'win32', timeout: 90_000,
}, async t => {
  let cleanup;
  const projectName = 'my app (한글) %PATH%';
  const scratch = await project({after: fn => { cleanup = fn; }}, { [projectName + '/src/main.ts']: '// # £start.entry id=app.start\nexport function start() {}\n' });
  let stopHost;
  t.after(async () => { try { await stopHost?.(); } finally { await cleanup(); } });
  const folder = path.join(scratch, 'portable (룬) %PATH%');
  await mkdir(folder);
  const portable = path.join(folder, 'Runes.exe');
  await copyFile(exe, portable);
  const root = path.join(scratch, projectName);
  // Codex keeps the spelling used to open the chat, including junctions and 8.3 aliases.
  const openedRoot = path.join(scratch, 'project junction');
  await symlink(root, openedRoot, 'junction');
  const env = await isolatedEnvironment(scratch, openedRoot);
  const options = { cwd: folder, env, windowsHide: true };
  const invoke = async (...args) => (await run(portable, args, options)).stdout;
  const help = await invoke('--help');
  assert.match(help, /skill/);
  assert.match(help, /Runes\.exe licenses/);
  const normalized = input => input.replaceAll('\r\n', '\n');
  const license = normalized(await readFile(new URL('../../LICENSE', import.meta.url), 'utf8'));
  const notices = normalized(await readFile(new URL('../../desktop/bundle/THIRD-PARTY-NOTICES.txt', import.meta.url), 'utf8'));
  assert.equal(normalized(await invoke('licenses')), license.trimEnd() + '\n\n' + notices);
  assert.deepEqual(await readdir(env.LOCALAPPDATA), [], 'License output does not need an extracted runtime.');
  const skillDir = path.join(root, '.agents/skills/runes-markers');
  const skillLicense = path.join(skillDir, 'LICENSE');
  const config = 'desktop scope.json';
  await writeFile(path.join(root, config), '{"version":1,"include":["src"]}');
  const hooksFile = path.join(root, '.codex', 'hooks.json');
  const existingHook = {type: 'command', command: 'echo unrelated fixture hook'};
  await mkdir(path.dirname(hooksFile));
  await writeFile(hooksFile, JSON.stringify({ hooks: { SessionStart: [{ hooks: [existingHook] }] } }));
  await invoke('skill', 'install', root, '--config', config);
  assert.equal(normalized(await readFile(skillLicense, 'utf8')), license);
  for (const file of ['SKILL.md','references/marker-spec.md','references/workflows.md','agents/openai.yaml']) {
    const original = new URL('../../.agents/skills/runes-markers/' + file, import.meta.url);
    assert.equal(normalized(await readFile(path.join(skillDir, file), 'utf8')), normalized(await readFile(original, 'utf8')));
  }
  const installed = JSON.parse(await readFile(path.join(root, '.runes/desktop.json'), 'utf8'));
  assert.equal(installed.config, config);
  assert.equal(path.basename(installed.exe), 'Runes.exe');
  assert.equal((await run(installed.exe, ['validate', root, '--config', installed.config, '--strict'], options)).stderr, '');
  assert.equal(JSON.parse(await invoke('graph', root, '--config', config)).nodes[0].id, 'app.start');
  // Simulate an unmodified installation from before LICENSE was bundled.
  await unlink(skillLicense);
  await writeFile(path.join(skillDir, 'local-notes.md'), 'Keep these notes.');
  await invoke('skill', 'install', root, '--config', config);
  assert.equal(normalized(await readFile(skillLicense, 'utf8')), license);
  assert.equal(await readFile(path.join(skillDir, 'local-notes.md'), 'utf8'), 'Keep these notes.');
  assert.ok(!(await readdir(path.join(root, '.runes'))).some(n => n.startsWith('skill-backup-')));
  await writeFile(skillLicense, 'Project-specific license notice.');
  await assert.rejects(invoke('skill', 'install', root), /different runes-markers/);
  assert.equal(await readFile(skillLicense, 'utf8'), 'Project-specific license notice.');
  await writeFile(path.join(skillDir, 'SKILL.md'), 'Customized by the project.');
  await assert.rejects(invoke('skill', 'install', root), /different runes-markers/);
  assert.equal(await readFile(path.join(skillDir, 'SKILL.md'), 'utf8'), 'Customized by the project.');
  await invoke('skill', 'install', root, '--force', '--config', config);
  const backup = (await readdir(path.join(root, '.runes'))).find(name => name.startsWith('skill-backup-'));
  assert.equal(await readFile(path.join(root, '.runes', backup, 'SKILL.md'), 'utf8'), 'Customized by the project.');
  assert.equal(await readFile(path.join(root, '.runes', backup, 'LICENSE'), 'utf8'), 'Project-specific license notice.');
  assert.equal(normalized(await readFile(skillLicense, 'utf8')), license);
  const agent = async (action, id) => JSON.parse((await run(portable, ['proposal', action, ...(id ? [id] : []), root], options)).stdout);
  assert.deepEqual(await agent('list'), []);
  const host = spawn(portable, ['--workspace-child', openedRoot, '--config', config], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = new Promise((resolve, reject) => {
    host.once('error', reject);
    host.once('close', resolve);
  });
  stopHost = async () => { if (!host.stdin.destroyed) host.stdin.end(); await exited; };
  const lines = createInterface({input: host.stdout});
  const url = await Promise.race([
    new Promise(resolve => lines.on('line', line => {
      const match = /^Runes workspace: (http:\/\/127\.0\.0\.1:\d+)/.exec(line);
      if (match) resolve(match[1]);
    })),
    exited.then(code => { throw new Error('Desktop workspace process exited: ' + code); }),
  ]);
  const get = async route => (await fetch(url + route)).json();
  const post = async (route, input) => {
    const response = await fetch(url + route, {method:'POST', headers:{'Content-Type':'application/json', Origin:url}, body:JSON.stringify(input)});
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  const { graph, handoff } = await get('/api/workspace');
  assert.equal(graph.nodes[0].id, 'app.start');
  assert.equal(await realpath(handoff.exe), await realpath(portable));
  assert.equal(await realpath(handoff.root), await realpath(root));
  const discovered = await get('/api/codex/sessions');
  assert.deepEqual(discovered.candidates.map(chat => [chat.id, chat.source]), [[threadId, 'discovered']]);
  const hookFile = JSON.parse(await readFile(hooksFile, 'utf8'));
  for (const event of ['SessionStart', 'UserPromptSubmit']) {
    const handlers = hookFile.hooks[event].flatMap(group => group.hooks);
    if (event === 'SessionStart') assert.ok(handlers.some(hook => hook.command === existingHook.command));
    const runesHooks = handlers.filter(hook => hook.command !== existingHook.command);
    assert.equal(runesHooks.length, 1, 'Repeated installation must keep one Runes handler per event.');
    await runInstalledHook(runesHooks[0], {hook_event_name: event, session_id: threadId, cwd: root}, { ...options, cwd:root });
  }
  const registered = await get('/api/codex/sessions');
  assert.deepEqual(registered.candidates.map(chat => [chat.id, chat.source]), [[threadId, 'registered']]);
  const p = await post('/api/proposals', { title: 'Run a completion hook', changes: [
    {op:'add-node',id:'app.finish',role:'func'},
    {op:'add-edge',source:'app.start',target:'app.finish',kind:'call'},
  ] });
  const sendRoute = '/api/proposals/' + p.id + '/send';
  const delivery = await post(sendRoute, {threadId});
  assert.equal(delivery.status, 'queued');
  assert.equal(delivery.receipt, receiptId);
  assert.equal(delivery.threadId, threadId);
  const sentProposal = (await get('/api/workspace')).proposals.find(item => item.id === p.id);
  assert.deepEqual(sentProposal.delivery, delivery);
  assert.equal(sentProposal.status, 'open');
  const [queued] = await queuedMessages(env);
  assert.deepEqual(queued.args.slice(0,2), ['--thread', threadId]);
  for (const text of ['$runes-markers', p.id, handoff.exe, handoff.root, config]) assert.ok(queued.args[2].includes(text), text);
  await agent('claim', p.id);
  assert.deepEqual(await post(sendRoute, {threadId}), delivery);
  assert.equal((await queuedMessages(env)).length, 1, 'Claim and repeat send must keep the first receipt.');
  await writeFile(path.join(root, 'src/main.ts'), [
    '// # £start.entry id=app.start', 'export function start(){ finish(); }',
    '// # £finish.func id=app.finish', 'function finish(){}',
  ].join('\n'));
  assert.equal((await agent('verify', p.id)).proposal.verification.state, 'matched');
  assert.equal((await agent('submit', p.id)).proposal.status, 'submitted');
  assert.equal((await post('/api/proposals/' + p.id, {status:'accepted'})).status, 'accepted');
  assert.deepEqual(await readdir(folder), ['Runes.exe']);
  host.stdin.end();
  assert.equal(await exited, 0);
});

test('the Tauri window renders the selected project in the system WebView', {
  skip: process.platform !== 'win32' || process.env.RUNES_TEST_WEBVIEW !== '1', timeout: 90_000,
}, async t => {
  let cleanup;
  const scratch = await project({ after: fn => { cleanup = fn; } }, { 'sample/index.ts': '// # £sample.entry id=sample\nexport function sample() {}' });
  const app = path.join(scratch, 'Runes.exe');
  await copyFile(exe, app);
  const env = await isolatedEnvironment(scratch, path.join(scratch, 'sample'));
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(app, [path.join(scratch, 'sample')], { cwd:scratch, windowsHide:true, stdio:['ignore','ignore','pipe'],
    // WebView2 resolves its Windows user identity even when its data folder,
    // app data and both Codex/Runes profiles are redirected to the fixture.
    env: { ...env, USERPROFILE: process.env.USERPROFILE, HOMEDRIVE: process.env.HOMEDRIVE, HOMEPATH: process.env.HOMEPATH,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
      WEBVIEW2_USER_DATA_FOLDER: path.join(scratch, 'webview') },
  });
  const exited = new Promise(resolve => child.once('close', resolve));
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', text => { errors += text; });
  t.after(async () => { if (child.exitCode === null) child.kill(); await exited; await cleanup(); });
  let page;
  const deadline = Date.now() + 45_000;
  let targets = [];
  while (!page && child.exitCode === null && Date.now() < deadline) {
    targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()).catch(() => []);
    page = targets.find(target => target.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+/.test(target.url));
    if (!page) await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(page, `Tauri did not open the project in WebView2 (exit ${child.exitCode}, targets ${JSON.stringify(targets.map(t => t.url))}). ${errors}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  t.after(() => ws.close());
  const evaluate = expression => new Promise((resolve, reject) => {
    ws.onmessage = event => {
      const m = JSON.parse(event.data);
      if (m.id !== 1) return;
      if (m.error || m.result.exceptionDetails) reject(new Error(JSON.stringify(m.error ?? m.result.exceptionDetails)));
      else resolve(m.result.result.value);
    };
    ws.send(JSON.stringify({id:1, method:'Runtime.evaluate', params:{expression, returnByValue:true, awaitPromise:true}}));
  });
  const ready = Date.now() + 15_000;
  while (Date.now() < ready && !(await evaluate("!!document.querySelector('#graph .graph-node')"))) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await evaluate("document.querySelector('#project-name')?.textContent"), 'sample');
  assert.equal(await evaluate("document.querySelector('#graph .graph-node')?.getAttribute('aria-label')"), 'sample, entry, sample');
  assert.equal(await evaluate("document.querySelector('#new-proposal').click(); document.querySelector('#composer').open"), true);
  await evaluate(`(() => {
    const form = document.getElementById('proposal-form');
    form.elements.title.value = 'Create a completion marker';
    form.elements.action.value = 'node';
    form.elements.action.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#change-fields input').value = 'sample.finish';
    form.requestSubmit();
  })()`);
  async function waitFor(expression) {
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail('WebView2 timed out waiting for ' + expression);
  }
  await waitFor(`document.querySelector('.codex-handoff select')?.value === '${threadId}'`);
  assert.equal((await queuedMessages(env)).length, 0);
  await evaluate(`document.querySelector('[data-handoff-focus="send"]').click()`);
  await waitFor("document.querySelector('.delivery-status')?.textContent.includes('Awaiting agent claim')");
  assert.equal((await queuedMessages(env)).length, 1);
  assert.equal(await evaluate("document.querySelector('.proposal-detail .status-tag').textContent.startsWith('Open')"), true);
  assert.equal(await evaluate("document.querySelector('[data-handoff-focus=send]') === null"), true);
  ws.close();
  child.kill();
  await exited;
});
