import { App } from '@modelcontextprotocol/ext-apps';
import { useAppTransport } from '../../web/ui.js';

const app = new App({ name: 'Runes', version: '1.0.0' }, {});
const form = document.querySelector('#project-picker');
const folder = form.elements.folder;
const workspace = document.querySelector('main');
const feedback = form.querySelector('output');
let active, generation = 0;

async function call(name, args) {
  const reply = await app.callServerTool({ name, arguments: args });
  if (reply.isError) throw new Error(reply.content?.find(item => item.type === 'text')?.text ?? 'Runes request failed.');
  return reply._meta?.['runes/data'];
}

async function request(route, payload) {
  const project = active;
  const url = new URL(route, 'https://runes.invalid');
  let value;
  if (url.pathname === '/api/workspace') value = await call('read_workspace', project);
  else if (url.pathname === '/api/source') value = await call('read_source', { ...project, file: url.searchParams.get('file') });
  else if (url.pathname === '/api/codex/sessions') value = await call('list_project_chats', project);
  else {
    const match = /^\/api\/proposals(?:\/([^/]+))?(\/send)?$/.exec(url.pathname);
    if (!match || !payload) throw new Error('Unknown Runes action.');
    const id = match[1] && decodeURIComponent(match[1]);
    value = match[2] ? await call('send_proposal', { ...project, id, threadId: payload.threadId })
      : await call('change_proposal', { ...project, id, payload });
  }
  if (project !== active) throw new Error('The selected project changed.');
  return value;
}
useAppTransport(request);
const view = import('../../web/app.js');
async function openProject(projectRoot, config) {
  const turn = ++generation;
  try {
    feedback.textContent = '프로젝트를 읽는 중…';
    const selected = { projectRoot, ...(config && { config }) };
    const next = await call('read_workspace', selected);
    const { showAppProject } = await view;
    if (turn !== generation) return;
    const changed = active?.projectRoot !== projectRoot || active?.config !== config;
    active = selected;
    folder.value = projectRoot;
    workspace.hidden = false;
    showAppProject(next, changed);
    feedback.textContent = '';
    form.querySelector('button').textContent = '열기 / 새로고침';
  } catch (error) {
    if (turn === generation) feedback.textContent = error.message;
  }
}
form.addEventListener('submit', event => {
  event.preventDefault();
  const root = folder.value.trim();
  if (root) void openProject(root, root === active?.projectRoot ? active.config : undefined);
});
document.querySelector('.brand').addEventListener('click', event => {
  event.preventDefault();
  folder.focus();
});
app.ontoolresult = reply => {
  const input = reply._meta?.['runes/data'];
  if (!input) return;
  const folders = input.folders ?? [];
  document.querySelector('#workspace-folders').replaceChildren(...folders.map(root => new Option(root)));
  const root = input.projectRoot ?? (folders.length === 1 ? folders[0] : undefined);
  if (root) void openProject(root, input.config);
};
workspace.hidden = true;
app.connect().catch(error => { feedback.textContent = error.message; });
