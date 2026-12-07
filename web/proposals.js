import { api, button, changeText, el, insertStepChange } from './ui.js';
import { edgeKey } from './graph.js';
import { renderCodexHandoff } from './codex.js';

const kinds = ['call', 'render', 'event', 'request', 'read', 'write'];
const roles = ['func', 'component', 'entry', 'hook', 'store', 'http'];
const statusLabels = new Map([
  ['open', 'Open'],
  ['in-progress', 'In progress'],
  ['submitted', 'Submitted'],
  ['accepted', 'Accepted'],
  ['rejected', 'Rejected']
]);
const byId = (id) => document.getElementById(id);

function selectField(parent, title, options, value) {
  const label = el('label', '', title);
  const field = el('select');
  for (const option of options) {
    const [key, text] = Array.isArray(option) ? option : [option, option];
    field.add(new Option(text, key));
  }
  if (value !== undefined && options.some((o) => (Array.isArray(o) ? o[0] : o) === value))
    field.value = value;
  label.append(field);
  parent.append(label);
  return field;
}
function textField(parent, title, placeholder) {
  const label = el('label', '', title),
    field = el('input');
  field.placeholder = placeholder;
  label.append(field);
  parent.append(label);
  return field;
}
function describeEdge(edge) {
  return `${edge.source} → ${edge.target} (${edge.kind})`;
}
function edgeChange(op, { source, target, kind }) {
  return { op, source, target, kind };
}

function quotePowerShell(value) {
  // PowerShell accepts both ASCII and typographic single quotes as delimiters.
  return "'" + value.replace(/['\u2018-\u201b]/g, (quote) => "'" + quote) + "'";
}

export function proposalCommand(id, handoff) {
  if (!handoff) return `runes proposal show ${id}`;
  const parts = ['&', quotePowerShell(handoff.exe), 'proposal', 'show', quotePowerShell(id), quotePowerShell(handoff.root)];
  if (handoff.config) parts.push('--config', quotePowerShell(handoff.config));
  return parts.join(' ') + ' | Out-String';
}

function renderHandoff(section, proposal, handoff, codex) {
  renderCodexHandoff(section, proposal, codex);
  const command = proposalCommand(proposal.id, handoff);
  const code = el('code', 'list-code', command);
  const actions = el('div', 'row-actions');
  const feedback = el('span', 'muted');
  feedback.setAttribute('role', 'status');
  const copy = button('Copy command', async () => {
    try {
      await navigator.clipboard.writeText(command);
      feedback.textContent = 'Copied.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      feedback.textContent = document.execCommand('copy') ? 'Copied.' : 'Press Ctrl+C to copy the selected command.';
    }
  });
  copy.dataset.handoffFocus = 'copy';
  actions.append(copy, feedback);
  const manual = el('div', 'manual-handoff');
  manual.append(code, actions);
  section.append(manual);
  if (!handoff) {
    section.append(el('p', 'muted', 'Use your Runes CLI in the target project. Pass the same project root and --config as the viewer.'));
  }
}

// # £proposalComposer.component id=workspace.proposal-editor feature=workspace,proposals
export function proposalComposer(getWorkspace, onCreated) {
  const dialog = byId('composer'),
    form = byId('proposal-form'),
    fields = byId('change-fields');
  const action = form.elements.action,
    error = byId('draft-error'),
    submit = form.querySelector('[type=submit]');
  let groups = [],
    controls = {},
    initial = {},
    dirty = false,
    writing = false;
  function message(text = '') {
    error.textContent = text;
    error.hidden = !text;
  }
  function nodes() {
    const graph = getWorkspace().graph;
    const options = new Map(
      graph.nodes.filter((n) => n.identity !== 'location').map((n) => [n.id, `${n.name} · ${n.id}`])
    );
    for (const change of groups.flat()) if (change.op === 'add-node') options.set(change.id, change.id);
    return [...options];
  }
  function editableEdges() {
    const graph = getWorkspace().graph,
      durable = new Set(nodes().map(([id]) => id));
    const unique = new Map();
    const key = edge => action.value === 'insert' && edge.callSite ? edgeKey(edge) : JSON.stringify([edge.source, edge.target, edge.kind]);
    for (const edge of graph.edges) {
      if (durable.has(edge.source) && durable.has(edge.target))
        unique.set(key(edge), edge);
    }
    // Keep the selected evidence site when several sites support one relationship.
    if (initial.edge)
      unique.set(
        key(initial.edge),
        initial.edge
      );
    return [...unique.values()];
  }
  function existingEdge() {
    return editableEdges().find((edge) => edgeKey(edge) === controls.edge?.value);
  }
  function renderFields() {
    fields.replaceChildren();
    controls = {};
    const pair = el('div', 'field-pair'),
      options = nodes(),
      edges = editableEdges(),
      current = initial.edge;
    if (['remove', 'reconnect', 'insert'].includes(action.value)) {
      controls.edge = selectField(
        fields,
        'Existing connection',
        edges.map((e) => [edgeKey(e), describeEdge(e) + (action.value === 'insert' && e.callSite ? ` · ${e.file}:${e.range.start.line}:${e.range.start.column}` : '')]),
        current && edgeKey(current)
      );
      controls.edge.addEventListener('change', () => {
        const edge = existingEdge();
        if (!edge) return;
        if (action.value === 'reconnect') {
          controls.source.value = edge.source;
          controls.target.value = edge.target;
        }
        if (controls.kind) controls.kind.value = edge.kind;
        if (controls.after) controls.after.value = edge.kind;
      });
    }
    if (action.value === 'connect' || action.value === 'reconnect') {
      const old = existingEdge();
      controls.source = selectField(pair, 'From', options, initial.source ?? old?.source);
      controls.target = selectField(
        pair,
        'To',
        options,
        initial.target ?? old?.target ?? options[1]?.[0]
      );
      fields.append(pair);
      controls.kind = selectField(fields, 'Relationship', kinds, old?.kind ?? 'call');
    }
    if (action.value === 'insert' || action.value === 'node') {
      controls.id = textField(pair, 'New marker ID', 'auth.audit-login');
      controls.role = selectField(pair, 'Role', roles, 'func');
      fields.append(pair);
      controls.name = textField(fields, 'Symbol name (optional)', 'auditLogin');
    }
    if (action.value === 'insert') {
      const relations = el('div', 'field-pair');
      controls.before = selectField(relations, 'Into new step', kinds, 'call');
      controls.after = selectField(relations, 'Out of new step', kinds, existingEdge()?.kind ?? 'call');
      fields.append(relations);
    }
  }
  function newNodeChange() {
    const id = controls.id.value.trim();
    const name = controls.name.value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(id))
      throw new Error('Enter a marker ID starting with a letter or digit.');
    if (nodes().some(([key]) => key === id)) throw new Error('Choose an unused marker ID.');
    return { op: 'add-node', id, role: controls.role.value, ...(name && { name }) };
  }
  function buildChanges() {
    if (action.value === 'node') return [newNodeChange()];
    if (action.value === 'connect') {
      if (!controls.source.value || !controls.target.value)
        throw new Error('Choose nodes with stable identities.');
      return [
        {
          op: 'add-edge',
          source: controls.source.value,
          target: controls.target.value,
          kind: controls.kind.value
        }
      ];
    }
    const edge = existingEdge();
    if (!edge) throw new Error('Choose an existing connection.');
    const changes = [edgeChange('remove-edge', edge)];
    if (action.value === 'reconnect') {
      const { source, target, kind } = controls;
      if (!source.value || !target.value) throw new Error('Choose the new endpoints.');
      if (source.value === edge.source && target.value === edge.target && kind.value === edge.kind)
        throw new Error('Change an endpoint or the relationship.');
      changes.push({ op: 'add-edge', source: source.value, target: target.value, kind: kind.value });
    }
    if (action.value === 'insert') {
      const node = newNodeChange();
      if (edge.callSite && controls.before.value === 'call' && controls.after.value === edge.kind)
        return [node, insertStepChange(edge, node.id)];
      changes.push(
        node,
        { op: 'add-edge', source: edge.source, target: node.id, kind: controls.before.value },
        { op: 'add-edge', source: node.id, target: edge.target, kind: controls.after.value }
      );
    }
    return changes;
  }
  function renderDraft() {
    const list = byId('draft-changes');
    list.replaceChildren();
    groups.forEach((changes, index) => {
      const li = el('li', 'change-text', changes.map(changeText).join(' · '));
      li.append(
        button('Remove', () => {
          groups.splice(index, 1);
          renderDraft();
          renderFields();
        })
      );
      list.append(li);
    });
  }
  action.addEventListener('change', () => {
    initial = {};
    dirty = true;
    message();
    renderFields();
  });
  fields.addEventListener('input', () => {
    dirty = true;
    message();
  });
  byId('add-change').addEventListener('click', () => {
    try {
      groups.push(buildChanges());
      dirty = false;
      message();
      renderDraft();
      renderFields();
    } catch (e) {
      message(e.message);
    }
  });
  dialog.querySelectorAll('.close').forEach((b) => b.addEventListener('click', () => dialog.close()));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (writing) return;
    try {
      const changes = groups.flat();
      if (!changes.length || dirty) changes.push(...buildChanges());
      const title = form.elements.title.value.trim(),
        description = form.elements.description.value.trim(),
        feature = form.elements.feature.value.trim();
      if (!title) throw new Error('Enter a proposal title.');
      writing = true;
      submit.disabled = true;
      message();
      const p = await api('/api/proposals', {
        title,
        changes,
        ...(description && { description }),
        ...(feature && { feature })
      });
      dialog.close();
      await onCreated(p.id);
    } catch (e) {
      message(e.message);
    } finally {
      writing = false;
      submit.disabled = false;
    }
  });
  return function open(options = {}) {
    if (writing || !getWorkspace()) return;
    form.reset();
    groups = [];
    dirty = false;
    initial = options;
    message();
    form.elements.feature.value = options.feature ?? '';
    action.value = options.action ?? (nodes().length ? 'connect' : 'node');
    renderFields();
    renderDraft();
    dialog.showModal();
    form.elements.title.focus();
  };
}

export function renderProposals(
  parent,
  proposals,
  activeId,
  onSelect,
  onUpdate,
  note,
  saveNote,
  preview,
  handoff,
  codex
) {
  parent.replaceChildren();
  if (!proposals.length) {
    parent.append(
      el(
        'div',
        'empty-panel',
        'No proposals yet. Use New proposal or select a connection on the flow map to propose a change.'
      )
    );
    return;
  }
  const shell = el('div', 'proposal-layout'),
    sidebar = el('div', 'proposal-sidebar'),
    detail = el('article', 'proposal-detail');
  const active = proposals.find((p) => p.id === activeId) ?? proposals[0];
  for (const p of proposals) {
    const row = button('', () => onSelect(p.id), 'proposal-row');
    row.setAttribute('aria-current', String(p.id === active.id));
    row.append(el('strong', '', p.title), el('small', '', statusLabels.get(p.status) ?? p.status));
    sidebar.append(row);
  }
  detail.append(
    el(
      'span',
      'status-tag',
      `${statusLabels.get(active.status) ?? active.status} · ${active.feature || 'All features'}`
    ),
    el('h2', '', active.title)
  );
  if (active.description) detail.append(el('p', '', active.description));
  function section(title) {
    const group = el('section', 'section-block');
    group.append(el('h3', '', title));
    detail.append(group);
    return group;
  }
  const changes = el('ol', 'changes-list');
  for (const change of active.changes) changes.append(el('li', 'change-text', changeText(change)));
  section('Proposed changes').append(
    changes,
    button('Preview on map', () => preview(active.id))
  );
  const verification = active.verification,
    checks = el('ul', 'check-list');
  for (const check of verification.checks)
    checks.append(el('li', '', `${check.met ? 'Met' : 'Pending'} · ${check.detail}`));
  section(`Verification · ${verification.state}`).append(checks);
  renderHandoff(section('Agent handoff'), active, handoff, codex);
  const activity = section('Activity'),
    history = el('ol', 'history');
  for (const h of active.history) {
    const li = el('li'),
      at = h.at ? new Date(h.at) : undefined;
    li.append(
      el('small', '', at && Number.isFinite(+at) ? at.toLocaleString() : ''),
      document.createTextNode(
        `${h.actor ?? 'Workspace'} · ${statusLabels.get(h.status) ?? h.status ?? ''}${h.note ? ' — ' + h.note : ''}`
      )
    );
    history.append(li);
  }
  activity.append(history);
  const field = el('textarea');
  field.rows = 2;
  field.placeholder = 'Leave a note for the next reviewer…';
  field.value = note(active.id);
  field.setAttribute('aria-label', 'Activity note');
  field.addEventListener('input', () => saveNote(active.id, field.value));
  const actions = el('div', 'row-actions');
  activity.append(field, actions);
  async function update(status) {
    const value = field.value.trim();
    if (!status && !value) {
      field.focus();
      return;
    }
    const items = [...actions.querySelectorAll('button')];
    items.forEach((item) => (item.disabled = true));
    try {
      await onUpdate(active.id, {
        actor: 'Developer',
        ...(status && { status }),
        ...(value && { note: value })
      });
    } finally {
      items.forEach((item) => (item.disabled = false));
    }
  }
  const next = {
    open: ['in-progress', 'Claim'],
    'in-progress': ['submitted', 'Submit for review'],
    submitted: ['accepted', 'Accept proposal']
  }[active.status];
  if (next) {
    const b = button(next[1], () => update(next[0]), 'primary');
    if (next[0] === 'accepted' && verification.state !== 'matched') {
      b.disabled = true;
      b.title = 'All checks must match the current source.';
    }
    actions.append(b);
  }
  if (active.status === 'submitted')
    actions.append(button('Request changes', () => update('in-progress')));
  if (next) actions.append(button('Reject', () => update('rejected')));
  actions.append(button('Add note', () => update(undefined)));
  shell.append(sidebar, detail);
  parent.append(shell);
}
