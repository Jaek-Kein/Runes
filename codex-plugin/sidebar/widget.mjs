import { App } from '@modelcontextprotocol/ext-apps';
import { useAppTransport } from '../../web/ui.js';
import { createSidebarCanvas } from './canvas.mjs';

const app = new App({ name: 'Runes', version: '1.0.0' }, {});
const form = document.querySelector('#project-picker');
const folder = form.elements.folder;
const workspace = document.querySelector('main');
const feedback = form.querySelector('output');
const menu = document.querySelector('#panel-menu');
const menuButton = document.querySelector('#panel-menu-button');
document.querySelector('.topbar').append(menuButton);
menu.append(document.querySelector('#tabs'), document.querySelector('.map-toolbar'), document.querySelector('#new-proposal'));
document.querySelector('.map-pane').prepend(document.querySelector('#canvas-tools'), document.querySelector('#canvas-notice'), document.querySelector('#card-editor'));
menu.addEventListener('click', event => {
  if (event.target.closest('[data-view], #new-proposal, #search-results button')) menu.hidePopover();
});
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
  if (url.pathname === '/api/workspace') value = await readWorkspace(project);
  else if (url.pathname === '/api/source') value = await call('read_source', { ...project, file: url.searchParams.get('file') });
  else if (url.pathname === '/api/codex/sessions') value = await call('list_project_chats', project);
  else {
    const match = /^\/api\/proposals(?:\/([^/]+))?(\/send|\/send-active)?$/.exec(url.pathname);
    if (!match || !payload) throw new Error('Unknown Runes action.');
    const id = match[1] && decodeURIComponent(match[1]);
    if (match[2] === '/send-active') value = await sendToCurrentChat(project, id);
    else value = match[2] ? await call('send_proposal', { ...project, id, threadId: payload.threadId })
      : await call('change_proposal', { ...project, id, payload });
  }
  if (project !== active) throw new Error('The selected project changed.');
  return value;
}
async function readWorkspace(project) {
  const snapshot = await call('read_workspace', project);
  return { ...snapshot, canSendToCurrentChat: Boolean(app.getHostCapabilities()?.message?.text) };
}
async function sendToCurrentChat(project, id) {
  const args = { ...project, id };
  const prepared = await call('prepare_panel_message', args);
  if (prepared.delivery) return prepared.delivery;
  let outcome = 'rejected';
  if (project === active) {
    try {
      const reply = await app.sendMessage({ role: 'user', content: [{ type: 'text', text: prepared.text }] });
      outcome = reply.isError ? 'rejected' : 'queued';
    } catch (error) {
      // An explicit protocol refusal can be retried. A lost reply can already have started a turn.
      outcome = error.code === -32601 || error.code === -32602 ? 'rejected' : 'uncertain';
    }
  }
  const delivery = await call('finish_panel_message', { ...args, token: prepared.token, outcome });
  if (outcome === 'rejected') throw new Error('채팅 전송이 취소되었습니다. 다시 보낼 수 있습니다.');
  return delivery;
}
useAppTransport(request, createSidebarCanvas);
const view = import('../../web/app.js');
async function openProject(projectRoot, config) {
  const turn = ++generation;
  try {
    feedback.textContent = '프로젝트를 읽는 중…';
    const selected = { projectRoot, ...(config && { config }) };
    const next = await readWorkspace(selected);
    const { showAppProject } = await view;
    if (turn !== generation) return;
    const changed = active?.projectRoot !== projectRoot || active?.config !== config;
    active = selected;
    folder.value = projectRoot;
    workspace.hidden = false;
    menu.append(form);
    menuButton.hidden = false;
    menu.hidePopover();
    showAppProject(next, changed, JSON.stringify([projectRoot, config ?? '']));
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
  if (active) menu.showPopover();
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
