import { createGraphView, edgeKey, scopedGraph } from './graph.js';
import { proposalComposer, renderProposals } from './proposals.js';
import { api, appCanvas, button, el, insertStepChange, isAppWorkspace, relationshipInsertion } from './ui.js';
import { createCodexHandoff, renderCodexHandoff, workspaceSelection } from './codex.js';

const $ = (id) => document.getElementById(id);
const views = { flow: 'Flow map', proposals: 'Proposals', diagnostics: 'Diagnostics' };
let workspace,
  codex,
  scoped,
  selection,
  proposalId,
  previewId,
  recentProposalId,
  choosingChatFor,
  fromNode,
  activeView = 'flow',
  loading,
  pending = false;
const notes = new Map(),
  sourceCache = new Map();
const graphView = appCanvas
  ? appCanvas($('graph'), { select: selectGraphItem, attachSource, connectionProblem, saveConnection, saveCard, saveInsertion,
      removalAction, saveRemoval,
      canInsert: () => !previewId,
      edit: options => openComposer({ ...options, feature: currentFeature() }) })
  : createGraphView($('graph'), selectGraphItem);
const openComposer = proposalComposer(
  () => workspace,
  async (id) => {
    proposalId = id;
    await refresh();
    switchView('proposals');
  }
);

function reportError(message = '') {
  $('error').textContent = message;
  $('error').hidden = !message;
}
function connection(label, good = false) {
  const badge = $('connection');
  badge.classList.toggle('live', good);
  badge.querySelector('span').textContent = label;
}
function plural(n, noun) {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
function currentFeature() {
  return $('feature').value;
}
function selectedNode() {
  return selection?.type === 'node' ? scoped?.nodes.find((node) => node.id === selection.key) : undefined;
}
function selectedEdge() {
  return selection?.type === 'edge'
    ? scoped?.edges.find((edge) => edgeKey(edge) === selection.key)
    : undefined;
}
function section(parent, title) {
  const group = el('section', 'section-block');
  group.append(el('h3', '', title));
  parent.append(group);
  return group;
}

function attachSource(container, file, range, expanded = false) {
  if (!file || !range || !workspace.graph.files.includes(file)) return;
  const wrap = el('div', 'section-block'),
    loc = `${file}:${range.start.line}:${range.start.column}`;
  wrap.append(el('p', 'filepath', loc));
  const detail = el('details', 'source-preview'),
    summary = el('summary', '', appCanvas ? '소스 코드' : 'Source excerpt'),
    code = el('pre', '', 'Loading…');
  detail.append(summary, code);
  wrap.append(detail);
  container.append(wrap);
  async function load() {
    if (!detail.open || code.dataset.loaded) return;
    try {
      if (!sourceCache.has(file))
        sourceCache.set(
          file,
          api('/api/source?file=' + encodeURIComponent(file)).catch((e) => {
            sourceCache.delete(file);
            throw e;
          })
        );
      const { content } = await sourceCache.get(file);
      const lines = content.split(/\r\n?|\n/);
      const last = Math.min(
        lines.length,
        range.end.line - (range.end.column === 1 && range.end.line > range.start.line ? 1 : 0)
      );
      code.textContent = lines
        .slice(range.start.line - 1, last)
        .map((line, i) => `${String(range.start.line + i).padStart(String(last).length, ' ')}  ${line}`)
        .join('\n');
      code.dataset.loaded = 'true';
    } catch (e) {
      code.textContent = e.message;
    }
  }
  detail.addEventListener('toggle', load);
  if (expanded) {
    detail.open = true;
    void load();
  }
}
function selectGraphItem(item) {
  if (item?.type === 'node' && fromNode) {
    const target = scoped.nodes.find((node) => node.id === item.key);
    if (target?.identity === 'location') {
      reportError('A durable marker ID is required for the target.');
      return;
    }
    const source = fromNode;
    stopConnecting();
    openComposer({ source, target: item.key, feature: currentFeature() });
    return;
  }
  selection = item;
  graphView.highlight(selection);
  renderInspector();
  if (!appCanvas && matchMedia('(max-width: 700px)').matches) $('inspector').scrollIntoView({ block: 'start' });
}
function connectionProblem(source, target) {
  if (previewId) return '제안 미리보기를 닫고 연결하세요.';
  if (![source, target].every(id => scoped.nodes.some(n => n.id === id && (n.identity === 'explicit' || n.cardChange))))
    return '연결하려면 양쪽 노드에 고유한 마커 ID가 필요합니다.';
  if (source === target) return '다른 도착 노드를 선택하세요.';
  const sameCall = edge => edge.source === source && edge.target === target && edge.kind === 'call';
  if (scoped.edges.some(sameCall)) return '이미 연결된 호출입니다.';
  if (workspace.proposals.some(p => ['open', 'in-progress', 'submitted'].includes(p.status)
    && p.changes.some(c => c.op === 'add-edge' && sameCall(c)))) return '이 호출에 대한 연결 제안이 이미 있습니다.';
}
async function saveConnection(source, target) {
  const problem = connectionProblem(source, target);
  if (problem) throw new Error(problem);
  const endpoints = [source, target].map(id => scoped.nodes.find(n => n.id === id));
  const feature = currentFeature();
  const proposal = await api('/api/proposals', {
    title: endpoints.map(n => n.name).join(' → ').slice(0, 200),
    changes: [...endpoints.flatMap(n => n.cardChange ? [n.cardChange] : []), { op: 'add-edge', source, target, kind: 'call' }],
    ...(feature && { feature })
  });
  proposalId = previewId = proposal.id;
  graphView.setMode('cursor');
  await refresh();
}
async function saveCard(id, title, position, retry) {
  const feature = currentFeature();
  // Freeform card titles can describe a declaration before it has a source identifier.
  const isIdentifier = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(title);
  const change = { op: 'add-node', id, role: 'func', ...(isIdentifier && { name: title }) };
  // The write may have succeeded even if its reply never reached the panel.
  const recovered = retry && (await api('/api/workspace')).proposals.find(p =>
    p.changes.length === 1 && p.changes[0].op === 'add-node' && p.changes[0].id === id);
  const proposal = recovered || await api('/api/proposals', { title, changes: [change], ...(feature && { feature }) });
  graphView.placeCard(id, position);
  proposalId = proposal.id;
  previewId = undefined;
  updateWorkspace({ ...workspace, proposals: [proposal, ...workspace.proposals.filter(p => p.id !== proposal.id)] });
}
async function saveInsertion(edge, via) {
  const gate = scoped.nodes.find(node => node.id === via);
  const { source, target, kind } = edge;
  const matchesEdge = e => e.source === source && e.target === target && e.kind === kind;
  const origin = workspace;
  // A server without site anchors can only express removal of the whole relationship.
  // Recheck its graph before converting the selected site to that older proposal format.
  const snapshot = edge.callSite ? origin : await api('/api/workspace');
  const sites = snapshot.graph.edges.filter(matchesEdge);
  const unique = sites.length === 1;
  if (!edge.callSite) {
    if (sites.length > 1) throw new Error('같은 연결이 여러 곳에 있습니다. 최신 Runes 패널에서 삽입할 위치를 선택하세요.');
    if (!unique || edgeKey(sites[0]) !== edgeKey(edge)) throw new Error('연결 위치가 바뀌었습니다. 지도를 새로고침하고 다시 선택하세요.');
  }
  const changes = edge.callSite ? [insertStepChange(edge, via)] : [
    { op: 'remove-edge', source, target, kind },
    { op: 'add-edge', source, target: via, kind: 'call' },
    { op: 'add-edge', source: via, target, kind }
  ];
  function findSaved(list) {
    return list.find(p => {
      if (!['open', 'in-progress', 'submitted'].includes(p.status)) return false;
      const legacy = relationshipInsertion(p.changes);
      return (unique && legacy && matchesEdge(legacy) && legacy.via === via) ||
        p.changes.some(c => c.op === 'insert-step' && matchesEdge(c) && c.via === via && c.site.anchor === edge.callSite);
    });
  }
  let proposal = findSaved(snapshot.proposals);
  const feature = currentFeature();
  if (!proposal) {
    try {
      proposal = await api('/api/proposals', {
        title: `${gate.name} 단계 삽입 · ${edge.file}:${edge.range.start.line}`.slice(0, 240),
        changes: [...(gate.cardChange ? [gate.cardChange] : []), ...changes], ...(feature && { feature })
      });
    } catch (error) {
      if (workspace !== origin) throw error;
      const latest = await api('/api/workspace');
      proposal = findSaved(latest.proposals);
      if (!proposal) throw error;
    }
  }
  proposalId = previewId = proposal.id;
  selection = undefined;
  updateWorkspace({ ...workspace, proposals: [proposal, ...workspace.proposals.filter(p => p.id !== proposal.id)] });
}
function stopConnecting() {
  fromNode = undefined;
  $('map-message').hidden = true;
}

function sameRemovalSite(edge, site) {
  return site.anchor ? edge.callSite === site.anchor :
    edge.file === site.file && edge.range?.start.line === site.line && edge.range.start.column === site.column;
}

function removalAction(node, edge) {
  if (!node && !edge) return;
  const preview = workspace.proposals.find(p => p.id === previewId);
  const draft = node?.cardChange && workspace.proposals.find(p =>
    p.changes.length === 1 && p.changes[0].op === 'add-node' && p.changes[0].id === node.id &&
    ['open', 'in-progress', 'submitted'].includes(p.status));
  const adding = (node?.proposalAction === 'add' && preview?.changes.some(c => c.op === 'add-node' && c.id === node.id) &&
    !workspace.graph.nodes.some(n => n.id === node.id)) ||
    edge?.proposalAction === 'add';
  const owner = (adding && preview) || draft;
  if (owner) {
    if (owner.status !== 'open' || owner.delivery) return;
    const standalone = owner.changes.length === 1 && owner.changes[0].op === 'add-node';
    return { label: standalone ? '초안 카드 삭제' : '제안 취소', discard: owner.id,
      detail: standalone ? '이 카드의 생성 제안을 취소합니다.' : '이 제안의 변경을 모두 취소합니다. ' + owner.title };
  }
  if (node?.identity === 'explicit') {
    const { id, name, role, file } = node;
    return { label: '카드 삭제', title: (name + ' 카드 삭제').slice(0, 240),
      detail: '선언과 여기에 연결된 화살표를 삭제하도록 제안합니다.',
      change: { op: 'remove-node', id, name, role, file } };
  }
  if (!edge || edge.proposalAction || !edge.range ||
      [edge.source, edge.target].some(id => workspace.graph.nodes.find(n => n.id === id)?.identity === 'location')) return;
  const { source, target, kind, file, range } = edge;
  const name = id => workspace.graph.nodes.find(n => n.id === id)?.name ?? id;
  const site = { file, line: range.start.line, column: range.start.column, ...(edge.callSite && { anchor: edge.callSite }) };
  return { label: '연결 끊기', title: (name(source) + ' → ' + name(target) + ' 연결 끊기').slice(0, 240),
    detail: '선택한 위치의 연결만 끊도록 제안합니다.',
    change: { op: 'remove-edge', source, target, kind, site } };
}

async function saveRemoval(action) {
  const origin = workspace;
  let proposal;
  if (action.discard) {
    proposal = await api('/api/proposals/' + encodeURIComponent(action.discard), { status: 'rejected' });
  } else {
    const c = action.change;
    const find = list => list.find(p => ['open', 'in-progress', 'submitted'].includes(p.status) && p.changes.length === 1 &&
      p.changes.some(other => other.op === c.op && (c.op === 'remove-node' ? other.id === c.id :
        other.source === c.source && other.target === c.target && other.kind === c.kind && other.site &&
        (c.site.anchor ? c.site.anchor === other.site.anchor :
          c.site.file === other.site.file && c.site.line === other.site.line && c.site.column === other.site.column))));
    proposal = find(workspace.proposals);
    if (!proposal) {
      try {
        const feature = currentFeature();
        proposal = await api('/api/proposals', { title: action.title, changes: [c], ...(feature && { feature }) });
      } catch (error) {
        if (origin !== workspace) throw error;
        proposal = find((await api('/api/workspace')).proposals);
        if (!proposal) throw error;
      }
    }
  }
  if (workspace !== origin) return;
  proposalId = proposal.id;
  previewId = action.discard ? undefined : proposal.id;
  recentProposalId = choosingChatFor = selection = undefined;
  updateWorkspace({ ...workspace, proposals: [proposal, ...workspace.proposals.filter(p => p.id !== proposal.id)] });
}
function startConnecting(source) {
  fromNode = source;
  const msg = $('map-message');
  msg.replaceChildren(
    document.createTextNode('Select the target node. '),
    button('Cancel', stopConnecting)
  );
  msg.hidden = false;
  if (matchMedia('(max-width: 700px)').matches) $('graph').scrollIntoView({ block: 'start' });
}
function renderInspector() {
  const pane = $('inspector'),
    node = selectedNode(),
    edge = selectedEdge();
  if (appCanvas) {
    graphView.inspect(node, edge, Boolean(previewId));
    return;
  }
  const heading = el('div', 'inspector-heading');
  heading.append(
    el('h2', '', 'Inspector'),
    button('Back to map', () => $('graph').scrollIntoView({ block: 'start' }))
  );
  pane.replaceChildren(heading);
  if (node) {
    pane.append(
      el('span', 'role-pill', node.proposalAction ? 'Proposed · ' + node.role : node.role),
      el('h2', 'symbol-name', node.name),
      el('p', 'node-id', node.id)
    );
    if (node.label && node.label !== node.name) pane.append(el('p', 'symbol-label', node.label));
    if (node.features.length)
      pane.append(el('p', 'symbol-label', `Feature · ${node.features.join(', ')}`));
    attachSource(pane, node.file, node.declaration, true);
    const neighbors = scoped.edges.filter((e) => e.source === node.id || e.target === node.id);
    const relations = section(pane, `Connections · ${neighbors.length}`);
    if (!neighbors.length) relations.append(el('p', 'muted', 'No connections in this view.'));
    for (const rel of neighbors) {
      const outgoing = rel.source === node.id,
        other = outgoing ? rel.target : rel.source;
      const otherNode = scoped.nodes.find((n) => n.id === other);
      const b = button(
        `${outgoing ? '→' : '←'} ${otherNode?.name ?? other}`,
        () => selectGraphItem({ type: 'edge', key: edgeKey(rel) }),
        'link-row'
      );
      b.append(el('small', '', rel.kind));
      relations.append(b);
    }
    if (!previewId && node.identity !== 'location') {
      const actions = el('div', 'row-actions');
      actions.append(button('Connect from here', () => startConnecting(node.id)));
      pane.append(actions);
    }
  } else if (edge) {
    pane.append(
      el(
        'span',
        'kind-pill',
        edge.proposalAction
          ? 'Proposed ' + (edge.proposalAction === 'add' ? 'addition' : 'removal')
          : edge.certainty
      ),
      el('h2', 'symbol-name', edge.kind)
    );
    for (const [label, key] of [
      ['From', edge.source],
      ['To', edge.target]
    ]) {
      const item = scoped.nodes.find((n) => n.id === key);
      const block = section(pane, label);
      block.append(button(item?.name ?? key, () => selectGraphItem({ type: 'node', key }), 'link-row'));
    }
    attachSource(pane, edge.file, edge.range, true);
    const editable = [edge.source, edge.target].every((id) =>
      scoped.nodes.some((n) => n.id === id && n.identity !== 'location')
    );
    if (editable && !previewId) {
      const actions = el('div', 'row-actions');
      for (const [action, title] of [
        ['reconnect', 'Reconnect'],
        ['insert', 'Insert step'],
        ['remove', 'Remove connection']
      ]) {
        actions.append(button(title, () => openComposer({ action, edge, feature: currentFeature() })));
      }
      pane.append(actions);
    }
  } else pane.append(el('p', 'muted', 'Select a node or connection to inspect its source.'));
}
function searchNodes() {
  const query = $('search').value.trim().toLocaleLowerCase(),
    results = $('search-results');
  results.replaceChildren();
  results.hidden = !query || !scoped;
  if (results.hidden) return;
  const match = scoped.nodes
    .filter((n) =>
      [n.id, n.name, n.label, n.file].some((value) => value?.toLocaleLowerCase().includes(query))
    )
    .slice(0, 20);
  for (const n of match)
    results.append(
      button(n.name + ' · ' + n.id, () => {
        $('search').value = '';
        results.hidden = true;
        selectGraphItem({ type: 'node', key: n.id });
        graphView.focus(n.id);
      })
    );
  if (!match.length) results.append(el('p', 'muted', 'No matching nodes in this view.'));
}
function previewGraph(graph, proposal) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  let edges = [...graph.edges];
  const split = relationshipInsertion(proposal.changes);
  for (const [index, change] of proposal.changes.entries()) {
    if (change.op === 'add-node') {
      const current = nodes.get(change.id);
      nodes.set(change.id, {
        ...(current ?? {
          id: change.id,
          name: change.name || change.id,
          role: change.role,
          features: proposal.feature ? [proposal.feature] : []
        }),
        proposalAction: 'add'
      });
    } else if (change.op === 'remove-node') {
      nodes.delete(change.id);
      edges = edges.filter(e => e.source !== change.id && e.target !== change.id);
    } else if (change.op === 'remove-edge' && change.site) {
      if (proposal.verification.checks[index]?.met) continue;
      edges = edges.filter(e => !(e.source === change.source && e.target === change.target && e.kind === change.kind && sameRemovalSite(e, change.site)));
    } else if (change.op === 'insert-step') {
      const index = edges.findIndex(e => e.kind === change.kind && e.source === change.source &&
        e.target === change.target && e.callSite === change.site.anchor);
      if (index < 0) continue;
      edges[index] = { ...edges[index], kind: 'call', target: change.via, certainty: 'proposed', proposalAction: 'add' };
      if (!edges.some(e => e.kind === change.kind && e.source === change.via && e.target === change.target && e.certainty === 'verified'))
        edges.push({ source: change.via, target: change.target, kind: change.kind, certainty: 'proposed', proposalAction: 'add' });
    } else {
      if (split && change.op === 'remove-edge') {
        edges = edges.filter(e => !(e.source === change.source && e.target === change.target && e.kind === change.kind));
        continue;
      }
      const action = change.op === 'add-edge' ? 'add' : 'remove';
      let found = false;
      edges = edges.map((edge) => {
        if (edge.source !== change.source || edge.target !== change.target || edge.kind !== change.kind)
          return edge;
        found = true;
        return { ...edge, proposalAction: action };
      });
      if (!found)
        edges.push({
          source: change.source,
          target: change.target,
          kind: change.kind,
          certainty: 'proposed',
          proposalAction: action
        });
    }
  }
  return { nodes: [...nodes.values()], edges };
}
function graphWithCards(graph, proposals) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const removed = new Set(proposals.filter(p => p.status !== 'rejected' && p.verification.state === 'matched')
    .flatMap(p => p.changes.filter(c => c.op === 'remove-node').map(c => c.id)));
  for (const proposal of proposals) {
    const [change] = proposal.changes;
    if (proposal.changes.length !== 1 || change.op !== 'add-node' || !change.id.startsWith('card.') || nodes.has(change.id) || removed.has(change.id)
      || !['open', 'in-progress', 'submitted'].includes(proposal.status)) continue;
    nodes.set(change.id, {
      id: change.id, name: change.name ?? proposal.title, role: change.role,
      features: proposal.feature ? [proposal.feature] : [], proposalAction: 'add', cardChange: change
    });
  }
  return { ...graph, nodes: [...nodes.values()] };
}
function renderPreviewBanner() {
  const banner = $('preview');
  const proposal = workspace.proposals.find(p => p.id === (previewId ?? recentProposalId));
  banner.hidden = !proposal;
  if (!proposal) return;
  const close = button(appCanvas ? '×' : 'Close preview', () => {
    choosingChatFor = recentProposalId = previewId = undefined;
    renderFlow();
  });
  close.setAttribute('aria-label', appCanvas ? '제안 배너 닫기' : 'Close preview');
  const deletion = proposal.changes.some(c => c.op === 'remove-node' || (c.op === 'remove-edge' && c.site));
  const prefix = appCanvas ? (previewId ? '제안 · ' : deletion ? '최근 삭제 제안 · ' : '최근 삽입 · ') : 'Proposal · ';
  banner.replaceChildren(el('span', 'preview-title', prefix + proposal.title), close);
  if (!appCanvas) return;
  const receipt = codex.receipt(proposal);
  if (receipt) {
    const label = { queued: '채팅에 보냈습니다', pending: '전송 확인 중 · 채팅을 확인하세요', uncertain: '전송 여부를 채팅에서 확인하세요' };
    banner.append(el('span', 'preview-feedback', label[receipt.status]));
  } else if (choosingChatFor === proposal.id && !workspace.canSendToCurrentChat) {
    const picker = el('div', 'preview-picker');
    renderCodexHandoff(picker, proposal, codex);
    banner.append(picker);
  } else if (proposal.status === 'open') {
    const busy = codex.sending.has(proposal.id);
    const send = button(busy ? '보내는 중…' : workspace.canSendToCurrentChat ? '채팅으로 보내기' : '보낼 채팅 선택…', () => {
      if (workspace.canSendToCurrentChat) void codex.send(proposal.id, true);
      else {
        choosingChatFor = proposal.id;
        renderPreviewBanner();
      }
    }, 'preview-send');
    send.disabled = busy;
    banner.append(send);
    const error = codex.errors.get(proposal.id);
    if (error) banner.append(el('span', 'preview-feedback', error));
  }
}
function renderFlow() {
  const proposal = workspace.proposals.find((p) => p.id === previewId);
  renderPreviewBanner();
  const base = appCanvas ? graphWithCards(workspace.graph, workspace.proposals) : workspace.graph;
  scoped = scopedGraph(
    proposal ? previewGraph(base, proposal) : base,
    currentFeature(),
    $('dependencies').checked
  );
  $('dependencies').disabled = !currentFeature();
  $('empty-map').hidden = scoped.nodes.length > 0;
  if (!selectedNode() && !selectedEdge()) {
    const initial = scoped.nodes.find((n) => n.role === 'entry') ?? scoped.nodes[0];
    selection = !appCanvas && initial ? { type: 'node', key: initial.id } : undefined;
  }
  if (fromNode && !scoped.nodes.some((n) => n.id === fromNode)) stopConnecting();
  graphView.draw(scoped, proposal && (proposal.changes.some(c => c.op === 'insert-step') || relationshipInsertion(proposal.changes)));
  graphView.highlight(selection);
  renderInspector();
  $('summary').textContent = [
    plural(scoped.nodes.length, 'node'),
    plural(scoped.edges.length, 'connection'),
    plural(new Set(scoped.nodes.map((n) => n.file).filter(Boolean)).size, 'source file')
  ].join('  ·  ');
  searchNodes();
}
async function updateProposal(id, payload) {
  try {
    await api('/api/proposals/' + encodeURIComponent(id), payload);
    notes.delete(id);
    await refresh();
  } catch (e) {
    reportError(e.message);
  }
}
function renderQueue() {
  $('summary').textContent = plural(workspace.proposals.length, 'change proposal');
  const field = document.activeElement?.matches('#proposals-view textarea')
    ? document.activeElement
    : undefined;
  const cursor = field ? [field.selectionStart, field.selectionEnd] : undefined;
  const previousFocus = document.activeElement?.dataset.handoffFocus;
  renderProposals(
    $('proposals-view'),
    workspace.proposals,
    proposalId,
    (id) => {
      proposalId = id;
      renderQueue();
    },
    updateProposal,
    (id) => notes.get(id) ?? '',
    (id, value) => notes.set(id, value),
    (id) => {
      previewId = id;
      $('feature').value = '';
      switchView('flow');
      graphView.fit();
    },
    workspace.handoff,
    codex
  );
  if (cursor) {
    const replacement = $('proposals-view').querySelector('textarea');
    replacement?.focus({ preventScroll: true });
    replacement?.setSelectionRange(...cursor);
  } else if (previousFocus) {
    const target = $('proposals-view').querySelector(`[data-handoff-focus="${previousFocus}"]:not(:disabled)`)
      ?? $('proposals-view').querySelector('[data-handoff-focus="delivery"]');
    target?.focus({ preventScroll: true });
  }
}
function renderDiagnostics() {
  const panel = $('diagnostics-view'),
    items = workspace.graph.diagnostics;
  panel.replaceChildren();
  $('summary').textContent = plural(items.length, 'diagnostic');
  if (!items.length) {
    panel.append(el('div', 'empty-panel', 'No diagnostics in the configured project.'));
    return;
  }
  const list = el('div', 'diagnostic-list');
  for (const item of items) {
    const row = el('article', 'diagnostic-row');
    row.append(el('small', '', `${item.severity} · ${item.code}`), el('p', '', item.message));
    if (workspace.graph.files.includes(item.file)) attachSource(row, item.file, item.range);
    else row.append(el('small', 'filepath', item.file));
    list.append(row);
  }
  panel.append(list);
}
function switchView(view) {
  activeView = view;
  graphView.cancel?.();
  stopConnecting();
  for (const key of Object.keys(views)) {
    $(key + '-view').hidden = key !== view;
    const btn = $('tabs').querySelector(`[data-view="${key}"]`);
    if (view === key) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  $('page-title').textContent = views[view];
  if (!workspace) return;
  if (view === 'flow') renderFlow();
  else if (view === 'proposals') renderQueue();
  else renderDiagnostics();
}
function updateWorkspace(next) {
  const previous = workspace;
  workspace = next;
  if (!codex || (previous?.handoff?.root ?? previous?.project) !== (next.handoff?.root ?? next.project)) {
    codex = createCodexHandoff({
      request: api,
      selection: workspaceSelection(next.handoff?.root),
      changed: () => {
        if (activeView === 'proposals') renderQueue();
        else if (activeView === 'flow' && appCanvas) renderPreviewBanner();
      },
      getProposal: (id) => workspace.proposals.find((item) => item.id === id),
      refreshWorkspace: refresh
    });
  }
  sourceCache.clear();
  $('project-name').textContent = next.project;
  document.title = next.project + ' · Runes';
  $('proposal-count').textContent = String(next.proposals.length);
  $('diagnostic-count').textContent = String(next.graph.diagnostics.length);
  $('new-proposal').disabled = false;
  const feature = currentFeature();
  const names = [...new Set(next.graph.nodes.flatMap((n) => n.features))].sort();
  $('feature').replaceChildren(
    new Option('All features', ''),
    ...names.map((name) => new Option(name, name))
  );
  if (names.includes(feature)) $('feature').value = feature;
  $('feature-list').replaceChildren(...names.map((name) => new Option(name, name)));
  if (!previous) switchView(activeView);
  else if (activeView === 'flow') renderFlow();
  else if (activeView === 'proposals') renderQueue();
  else renderDiagnostics();
}

// # £refresh.func id=workspace.synchronize feature=workspace
async function refresh() {
  pending = true;
  if (loading) return loading;
  loading = (async () => {
    while (pending) {
      pending = false;
      try {
        const next = await api('/api/workspace');
        updateWorkspace(next);
        reportError();
      } catch (e) {
        reportError(e.message);
        $('summary').textContent = 'Workspace could not be loaded.';
      }
    }
  })();
  try {
    await loading;
  } finally {
    loading = undefined;
  }
}
for (const btn of $('tabs').querySelectorAll('button'))
  btn.addEventListener('click', () => switchView(btn.dataset.view));
$('new-proposal').addEventListener('click', () =>
  openComposer({ feature: currentFeature(), source: selectedNode()?.id })
);
$('feature').addEventListener('change', () => {
  stopConnecting();
  renderFlow();
});
$('dependencies').addEventListener('change', renderFlow);
$('search').addEventListener('input', searchNodes);
$('search').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    $('search').value = '';
    searchNodes();
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    $('search-results').querySelector('button')?.focus();
  }
  if (event.key === 'Enter') $('search-results').querySelector('button')?.click();
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.search')) $('search-results').hidden = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    stopConnecting();
    $('search-results').hidden = true;
  }
});
$('zoom-in').addEventListener('click', () => graphView.zoom(1.25));
$('zoom-out').addEventListener('click', () => graphView.zoom(0.8));
$('fit').addEventListener('click', graphView.fit);
// Each app entrypoint owns its project selection and refreshes through the host.
export function showAppProject(next, changed, projectKey) {
  if (changed) {
    graphView.reset?.(projectKey);
    if ($('composer').open) $('composer').close();
    workspace = codex = selection = proposalId = previewId = choosingChatFor = undefined;
    recentProposalId = next.proposals.find(p => p.status === 'open' && !p.delivery &&
      (p.changes.some(c => c.op === 'insert-step' || c.op === 'remove-node' || (c.op === 'remove-edge' && c.site)) || relationshipInsertion(p.changes)))?.id;
    notes.clear();
    stopConnecting();
    activeView = 'flow';
    $('search').value = '';
    $('feature').value = '';
  }
  reportError();
  connection('Codex', true);
  updateWorkspace(next);
}

function watchBrowserProject() {
  void refresh();
  const events = new EventSource('/api/events');
  events.addEventListener('open', () => {
    connection('Live sync', true);
    void refresh();
  });
  events.addEventListener('update', () => {
    connection('Live sync', true);
    void refresh();
  });
  events.addEventListener('problem', (event) => {
    connection('Sync issue');
    try {
      reportError(JSON.parse(event.data).message);
    } catch {
      reportError('The project scan failed.');
    }
  });
  events.addEventListener('error', () => connection('Reconnecting'));
}
if (!isAppWorkspace()) watchBrowserProject();
