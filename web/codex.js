import { button, el } from './ui.js';

function selectedThread(candidates, preferred) {
  if (candidates.some((chat) => chat.id === preferred)) return preferred;
  return candidates.length === 1 ? candidates[0].id : '';
}

// # £createCodexHandoff.func id=workspace.codex-handoff feature=workspace,collaboration
export function createCodexHandoff({ request, changed, refreshWorkspace, getProposal, selection }) {
  const state = { phase: 'idle', candidates: [], warning: '', error: '', threadId: '' };
  const sending = new Set();
  const receipts = new Map();
  const errors = new Map();
  let preferred = selection.read();

  async function load() {
    if (state.phase === 'loading') return;
    state.phase = 'loading';
    state.error = '';
    try {
      const result = await request('/api/codex/sessions');
      const unique = new Map(
        (result.candidates ?? []).filter((chat) => chat.id).map((chat) => [chat.id, chat])
      );
      state.candidates = [...unique.values()];
      if (preferred && !unique.has(preferred)) {
        preferred = '';
        selection.write('');
      }
      state.threadId = selectedThread(state.candidates, preferred);
      state.warning = result.warning ?? '';
      state.phase = 'ready';
    } catch (error) {
      state.candidates = [];
      state.threadId = '';
      state.warning = '';
      state.phase = 'error';
      state.error = error.message;
    }
    changed();
  }

  function choose(id) {
    preferred = state.candidates.some((chat) => chat.id === id) ? id : '';
    state.threadId = preferred;
    selection.write(preferred);
  }

  function receipt(proposal) {
    return proposal.delivery ?? receipts.get(proposal.id);
  }

  async function send(id, toCurrentChat = false) {
    const proposal = getProposal(id);
    if (!proposal || proposal.status !== 'open' || receipt(proposal) || sending.has(id)) return;
    const threadId = state.threadId;
    if (!toCurrentChat && (state.phase !== 'ready' || !state.candidates.some((chat) => chat.id === threadId))) return;
    sending.add(id);
    errors.delete(id);
    changed();
    try {
      const route = '/api/proposals/' + encodeURIComponent(id);
      const result = toCurrentChat ? await request(route + '/send-active', {}) : await request(route + '/send', { threadId });
      receipts.set(id, result);
    } catch (error) {
      errors.set(id, error.message);
    } finally {
      // A dropped response can still correspond to a saved delivery.
      try {
        await refreshWorkspace();
      } finally {
        sending.delete(id);
        changed();
      }
    }
  }

  return { state, load, choose, send, receipt, sending, errors };
}

export function workspaceSelection(root) {
  const key = root && 'runes.codex-chat:' + root;
  let selected = '';
  return {
    read() {
      try {
        return (key && sessionStorage.getItem(key)) || selected;
      } catch {
        return selected;
      }
    },
    write(id) {
      selected = id;
      if (!key) return;
      try {
        if (id) sessionStorage.setItem(key, id);
        else sessionStorage.removeItem(key);
      } catch {
        /* Selection continues to work when browser storage is disabled. */
      }
    }
  };
}

function localTime(value) {
  if (!value) return '';
  const date = new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
  return Number.isFinite(date.valueOf()) ? date.toLocaleString() : '';
}

function chatLabel(chat) {
  const source = chat.source === 'registered' ? 'Registered' : 'Discovered';
  const label = chat.name || (chat.source === 'registered' ? 'Registered project chat' : 'Untitled chat');
  return [label, chat.id.slice(-8), chat.name ? source : '', localTime(chat.updatedAt)]
    .filter(Boolean)
    .join(' · ');
}

function deliveryText(proposal, delivery) {
  if (delivery.status === 'uncertain')
    return 'Delivery unconfirmed. Check the Codex chat before forwarding again.';
  if (delivery.status === 'pending') return 'Delivery pending. Check the chat before forwarding manually.';
  return proposal.status === 'open' ? 'Queued in Codex. Awaiting agent claim.' : 'Queued in Codex.';
}

export function renderCodexHandoff(section, proposal, handoff) {
  const delivery = handoff.receipt(proposal);
  if (delivery) {
    const status = el('div', 'delivery-status');
    status.setAttribute('role', 'status');
    status.tabIndex = -1;
    status.dataset.handoffFocus = 'delivery';
    const chat = handoff.state.candidates.find((candidate) => candidate.id === delivery.threadId);
    status.append(
      el('strong', '', deliveryText(proposal, delivery)),
      el('small', '', [chat?.name, delivery.threadId === 'mcp:active' ? 'Runes 패널' : delivery.threadId, localTime(delivery.at)].filter(Boolean).join(' · '))
    );
    section.append(status);
    return;
  }
  if (proposal.status !== 'open') return;
  const { state } = handoff;
  if (state.phase === 'idle') void handoff.load();
  const controls = el('div', 'codex-handoff');
  const label = el('label', '', 'Codex chat');
  const select = el('select');
  select.dataset.handoffFocus = 'select';
  if (state.phase !== 'ready' || !state.threadId || state.candidates.length > 1) {
    select.add(new Option(state.phase === 'loading' ? 'Finding chats…' : 'Choose a chat', ''));
  }
  for (const chat of state.candidates) select.add(new Option(chatLabel(chat), chat.id));
  select.value = state.threadId;
  const busy = handoff.sending.has(proposal.id);
  select.disabled = state.phase !== 'ready' || !state.candidates.length || busy;
  label.append(select);
  const refresh = button('Refresh chats', () => {
    void handoff.load();
    select.disabled = true;
    send.disabled = true;
    refresh.disabled = true;
    feedback.textContent = 'Finding chats…';
  });
  refresh.dataset.handoffFocus = 'refresh';
  refresh.disabled = state.phase === 'loading' || busy;
  const send = button(
    busy ? 'Sending…' : 'Send to Codex',
    () => void handoff.send(proposal.id),
    'primary'
  );
  send.dataset.handoffFocus = 'send';
  send.disabled = busy || state.phase !== 'ready' || !state.threadId;
  select.addEventListener('change', () => {
    handoff.choose(select.value);
    send.disabled = !state.threadId;
  });
  const actions = el('div', 'row-actions');
  actions.append(send, refresh);
  const feedback = el('p', 'handoff-feedback');
  feedback.setAttribute('role', 'status');
  feedback.tabIndex = -1;
  feedback.dataset.handoffFocus = 'delivery';
  const error = handoff.errors.get(proposal.id) || state.error;
  if (error) feedback.textContent = error;
  else if (busy) feedback.textContent = 'Sending proposal…';
  else if (state.phase === 'loading') feedback.textContent = 'Finding chats…';
  else if (!state.candidates.length)
    feedback.textContent =
      'No Codex chats found for this project. Refresh after opening a chat, or copy the command below.';
  if (state.warning) controls.append(el('p', 'handoff-feedback', state.warning));
  controls.append(label, actions, feedback);
  section.append(controls);
}
