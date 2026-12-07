import { edgeKey, layout, svg } from '../../web/graph.js';
import { button, el } from '../../web/ui.js';
import { bindCanvasInput } from './canvas-input.mjs';
import { cardPlacements, createCardEditor } from './cards.mjs';

const width = 152,
  height = 56;
const roles = {
  entry: '진입점',
  func: '함수',
  component: '컴포넌트',
  hook: '훅',
  store: '스토어',
  http: 'HTTP',
  endpoint: '엔드포인트'
};
const byId = (id) => document.getElementById(id);

// Keep individual call sites selectable when several arrows share both nodes.
function route(a, b, out, into, self, tip) {
  if (self) {
    const x = a.x + width,
      y = a.y + height * out,
      right = x + 24 + out * 14;
    return {
      d: `M ${x} ${y} H ${right} V ${a.y - 17} H ${a.x + width * into} V ${a.y - 3}`,
      x: right,
      y: a.y - 17
    };
  }
  const end = tip ? b : { x: b.x + width / 2, y: b.y + height / 2 };
  if (Math.abs(end.y - a.y - height / 2) < height && Math.abs(end.x - a.x - width / 2) >= width) {
    const right = end.x > a.x + width / 2;
    const x = a.x + (right ? width : 0),
      y = a.y + height * out;
    const tx = tip ? b.x : b.x + (right ? -3 : width + 3),
      ty = tip ? b.y : b.y + height * into;
    const mid = (x + tx) / 2;
    return { d: `M ${x} ${y} H ${mid} V ${ty} H ${tx}`, x: mid, y: (y + ty) / 2 };
  }
  const down = end.y >= a.y + height / 2;
  const x = a.x + width * out,
    y = a.y + (down ? height : 0);
  const tx = tip ? b.x : b.x + width * into,
    ty = tip ? b.y : b.y + (down ? -3 : height + 3);
  const mid = y + (ty - y) * (0.26 + 0.48 * out);
  return { d: `M ${x} ${y} V ${mid} H ${tx} V ${ty}`, x: (x + tx) / 2, y: mid };
}

// # £createSidebarCanvas.component id=workspace.sidebar-canvas feature=workspace
export function createSidebarCanvas(
  canvas,
  { select, attachSource, connectionProblem, saveConnection, saveCard, edit }
) {
  const world = svg('g'),
    defs = svg('defs'),
    pane = canvas.parentElement;
  const wires = svg('g'),
    badges = svg('g'),
    cards = svg('g');
  const preview = svg('path', { class: 'draft-wire', 'marker-end': 'url(#draft-tip)', hidden: '' });
  const sheet = byId('inspector'),
    tools = byId('canvas-tools'),
    notice = byId('canvas-notice');
  const percent = el('output', 'zoom-percent'),
    filename = el('span', 'canvas-file');
  document.querySelector('.map-footer .legend').replaceWith(filename);
  byId('zoom-in').before(percent);
  byId('zoom-in').after(byId('fit'));
  byId('fit').textContent = '맞춤';
  byId('fit').title = '모든 노드에 맞추기 (F)';
  byId('empty-map').textContent = '이 범위에 표시할 Runes 마커가 없습니다.';
  for (const [id, fill] of [
    ['edge-tip', '#829989'],
    ['draft-tip', '#87549a']
  ]) {
    const marker = svg('marker', {
      id,
      viewBox: '0 0 8 8',
      refX: 7,
      refY: 4,
      markerWidth: 6,
      markerHeight: 6,
      orient: 'auto'
    });
    marker.append(svg('path', { d: 'M0 0 8 4 0 8Z', fill }));
    defs.append(marker);
  }
  world.append(wires, badges, preview, cards);
  canvas.append(defs, world);
  let nodes = new Map(),
    edges = new Map(),
    positions = new Map();
  const moved = new Map();
  let camera = { x: 0, y: 0, k: 1 },
    fitted = true,
    signature,
    mode = 'cursor';
  let selection,
    start,
    draft,
    saving,
    hint = '';
  const placements = cardPlacements();
  const editor = createCardEditor(canvas, {
    toWorld: p => ({ x: (p.x - camera.x) / camera.k, y: (p.y - camera.y) / camera.k }),
    toScreen: p => ({ x: p.x * camera.k + camera.x, y: p.y * camera.k + camera.y }),
    save: (id, title, center, retry) => saveCard(id, title, { x: center.x - width / 2, y: center.y - height / 2 }, retry)
  });

  function transform() {
    world.setAttribute('transform', 'translate(' + camera.x + ' ' + camera.y + ') scale(' + camera.k + ')');
    percent.textContent = Math.round(camera.k * 100) + '%';
    pane.style.backgroundSize = 20 * camera.k + 'px ' + 20 * camera.k + 'px';
    pane.style.backgroundPosition = camera.x + 'px ' + camera.y + 'px';
    editor.position();
  }
  function fit() {
    const box = canvas.getBoundingClientRect();
    if (!positions.size || !box.width || !box.height) return;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const p of positions.values()) {
      left = Math.min(left, p.x);
      top = Math.min(top, p.y);
      right = Math.max(right, p.x + width);
      bottom = Math.max(bottom, p.y + height);
    }
    const k = Math.max(
      0.02,
      Math.min(1.2, (box.width - 40) / (right - left), (box.height - 124) / (bottom - top))
    );
    camera = { k, x: (box.width - (right + left) * k) / 2, y: (box.height - (bottom + top) * k) / 2 + 10 };
    fitted = true;
    transform();
  }
  function zoom(factor, point, anchor = point) {
    const box = canvas.getBoundingClientRect();
    const p = point ?? { x: box.width / 2, y: box.height / 2 };
    const k = Math.min(4, Math.max(0.02, camera.k * factor)),
      ratio = k / camera.k;
    camera = {
      k,
      x: (anchor ?? p).x - (p.x - camera.x) * ratio,
      y: (anchor ?? p).y - (p.y - camera.y) * ratio
    };
    fitted = false;
    transform();
  }
  function focus(id) {
    const p = positions.get(id);
    if (!p) return;
    const box = canvas.getBoundingClientRect(),
      k = Math.max(1, camera.k);
    camera = { k, x: box.width / 2 - (p.x + width / 2) * k, y: box.height / 2 - (p.y + height / 2) * k };
    fitted = false;
    transform();
  }
  function placeEdge(item) {
    const { edge, out, into } = item;
    const line = route(
      positions.get(edge.source),
      positions.get(edge.target),
      out,
      into,
      edge.source === edge.target
    );
    for (const path of item.group.children) path.setAttribute('d', line.d);
    item.badge.setAttribute('transform', 'translate(' + line.x + ' ' + line.y + ')');
  }
  function draw(graph) {
    cancel();
    const automatic = graph.nodes.filter(node => !node.cardChange || !placements.get(node.id));
    positions = layout(automatic, graph.edges, {
      width,
      height,
      gapX: 36,
      gapY: 116,
      alignParents: true
    }).positions;
    nodes = new Map();
    edges = new Map();
    cards.replaceChildren();
    wires.replaceChildren();
    badges.replaceChildren();
    for (const node of graph.nodes) {
      if (node.cardChange && placements.get(node.id)) positions.set(node.id, placements.get(node.id));
      if (moved.has(node.id)) positions.set(node.id, moved.get(node.id));
      const point = positions.get(node.id);
      const card = svg('g', {
        class: 'graph-node',
        'data-node': node.id,
        'data-role': node.role,
        'data-change': node.proposalAction ?? '',
        role: 'button',
        tabindex: 0,
        'aria-label': node.name + ' · ' + node.role,
        transform: 'translate(' + point.x + ' ' + point.y + ')'
      });
      card.classList.toggle('neighbor', !graph.inScope.has(node.id));
      card.append(
        svg('title', {}, node.name + '\n' + node.id),
        svg('rect', { class: 'node-box', width, height, rx: 9 }),
        svg('text', { class: 'node-role', x: 12, y: 19 }, (roles[node.role] ?? node.role) + (node.cardChange ? ' · 제안' : '')),
        svg(
          'text',
          { class: 'node-name', x: 12, y: 40 },
          node.name.length > 17 ? node.name.slice(0, 16) + '…' : node.name
        )
      );
      nodes.set(node.id, { node, card, incoming: [], outgoing: [] });
      cards.append(card);
    }
    for (const edge of graph.edges) {
      if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
      const key = edgeKey(edge);
      const label = edge.proposalAction ? '제안' : String(edge.range?.start.line ?? edge.kind);
      const caption =
        edge.source + ' → ' + edge.target + ' · ' + (edge.file ? edge.file + ':' + label : edge.kind);
      const group = svg('g', {
        class: 'edge ' + edge.certainty + ' ' + (edge.proposalAction ?? ''),
        'data-edge': key
      });
      group.append(
        svg('path', { class: 'hit-target' }),
        svg('path', {
          class: 'wire',
          'marker-end': edge.proposalAction ? 'url(#draft-tip)' : 'url(#edge-tip)'
        })
      );
      const badge = svg('g', {
        class: 'call-site',
        'data-edge': key,
        'data-change': edge.proposalAction ?? '',
        tabindex: 0,
        role: 'button',
        'aria-label': caption
      });
      const size = Math.max(27, label.length * 8 + 12);
      badge.append(
        svg('title', {}, caption),
        svg('rect', { x: -size / 2, y: -10, width: size, height: 20, rx: 6 }),
        svg('text', { y: 4, 'text-anchor': 'middle' }, label)
      );
      const item = { edge, group, badge };
      edges.set(key, item);
      nodes.get(edge.source).outgoing.push(item);
      nodes.get(edge.target).incoming.push(item);
      wires.append(group);
      badges.append(badge);
    }
    for (const node of nodes.values()) {
      for (const [items, port, peer] of [
        [node.outgoing, 'out', 'target'],
        [node.incoming, 'into', 'source']
      ]) {
        items.sort((a, b) => positions.get(a.edge[peer]).x - positions.get(b.edge[peer]).x);
        items.forEach((item, i) => {
          item[port] = (i + 1) / (items.length + 1);
        });
      }
    }
    for (const item of edges.values()) placeEdge(item);
    const files = new Set(graph.nodes.map((n) => n.file).filter(Boolean));
    filename.textContent = files.size === 1 ? [...files][0] : files.size ? files.size + '개 파일' : '';
    const next = JSON.stringify(automatic.map(node => node.id));
    if (next !== signature || fitted) fit();
    signature = next;
  }
  function highlight(item) {
    selection = item;
    const edge = item?.type === 'edge' && edges.get(item.key)?.edge;
    for (const [id, { card }] of nodes)
      card.classList.toggle(
        'selected',
        (item?.type === 'node' && id === item.key) || (edge && [edge.source, edge.target].includes(id))
      );
    for (const [key, { edge, group, badge }] of edges) {
      const on =
        (item?.type === 'edge' && item.key === key) ||
        (item?.type === 'node' && [edge.source, edge.target].includes(item.key));
      group.classList.toggle('selected', Boolean(on));
      badge.classList.toggle('selected', Boolean(on));
    }
  }
  function status(message = '') {
    hint = message;
    notice.textContent =
      hint ||
      (mode === 'arrow' && !draft && !selection
        ? start
          ? '도착 노드를 선택하세요'
          : '출발 노드에서 도착 노드로 끌어주세요'
        : '');
    notice.hidden = !notice.textContent;
  }
  function header(title, onClose) {
    const row = el('div', 'sheet-heading'),
      close = button('×', onClose);
    close.setAttribute('aria-label', '상세 닫기');
    row.append(el('h2', '', title), close);
    sheet.replaceChildren(row);
    sheet.hidden = false;
  }
  function inspect(node, edge, inPreview) {
    if (draft) return;
    sheet.hidden = !node && !edge;
    if (sheet.hidden) {
      sheet.replaceChildren();
      status(hint);
      return;
    }
    const name = (id) => nodes.get(id)?.node.name ?? id;
    header(node?.name ?? name(edge.source) + ' → ' + name(edge.target), () => select(undefined));
    if (node) {
      const { incoming, outgoing } = nodes.get(node.id);
      const sites = el('div', 'call-list');
      for (const { edge: call } of new Set([...outgoing, ...incoming])) {
        const other = node.id === call.source ? '→ ' + name(call.target) : '← ' + name(call.source);
        sites.append(
          button(other + ' · ' + (call.range ? call.range.start.line + '행' : call.kind), () =>
            select({ type: 'edge', key: edgeKey(call) })
          )
        );
      }
      if (sites.childElementCount) sheet.append(sites);
      attachSource(sheet, node.file, node.declaration);
    } else {
      attachSource(sheet, edge.file, edge.range, true);
      if (edge.proposalAction)
        sheet.append(el('small', 'muted', edge.proposalAction === 'add' ? '추가 제안' : '삭제 제안'));
      if (
        !inPreview &&
        [edge.source, edge.target].every((id) => nodes.get(id)?.node.identity === 'explicit')
      ) {
        const more = el('details', 'edge-actions');
        more.append(el('summary', '', '연결 편집'));
        for (const [action, label] of [
          ['reconnect', '다시 연결'],
          ['insert', '단계 삽입'],
          ['remove', '연결 삭제']
        ])
          more.append(button(label, () => edit({ action, edge })));
        sheet.append(more);
      }
    }
    sheet.scrollTop = 0;
    status();
  }
  function trace(source, target, tip) {
    const a = positions.get(source),
      b = positions.get(target);
    for (const [id, { card }] of nodes) card.classList.toggle('endpoint', id === source || id === target);
    preview.toggleAttribute('hidden', !a || !(b || tip));
    if (a && (b || tip)) preview.setAttribute('d', route(a, b ?? tip, 0.5, 0.5, false, !b).d);
  }
  function clearTrace() {
    start = draft = undefined;
    trace();
    sheet.hidden = true;
    status();
  }
  function cancel() {
    input.cancel();
    editor.close();
    clearTrace();
  }
  function setMode(next) {
    cancel();
    mode = next;
    select(undefined);
    canvas.dataset.mode = mode;
    for (const tool of tools.querySelectorAll('button'))
      tool.setAttribute('aria-pressed', String(tool.dataset.mode === mode));
    status();
  }
  function propose(source, target) {
    cancel();
    select(undefined);
    const problem = connectionProblem(source, target);
    if (problem) {
      status(problem);
      return;
    }
    draft = { source, target };
    const current = draft;
    trace(source, target);
    header(nodes.get(source).node.name + ' → ' + nodes.get(target).node.name, () => setMode('cursor'));
    const row = el('div', 'draft-actions'),
      save = button(
        '제안 저장',
        async () => {
          if (saving || draft !== current) return;
          saving = current;
          save.disabled = true;
          try {
            await saveConnection(source, target);
          } catch (e) {
            if (draft === current) {
              status(e.message);
              save.disabled = false;
            }
          } finally {
            if (saving === current) saving = undefined;
          }
        },
        'primary'
      );
    row.append(el('span', 'muted', '호출 연결 제안'), save);
    sheet.append(row);
    status();
  }
  function pick(item) {
    if (item?.type === 'node' && mode === 'arrow') {
      if (start) return propose(start, item.key);
      cancel();
      select(undefined);
      start = item.key;
      trace(start);
      status();
      return;
    }
    cancel();
    select(item);
  }
  const input = bindCanvasInput(canvas, {
    mode: () => mode,
    pick,
    createCard: point => {
      cancel();
      select(undefined);
      editor.open(point);
    },
    trace: (source, target, local) => {
      if (draft) {
        draft = undefined;
        sheet.hidden = true;
      }
      trace(source, target, { x: (local.x - camera.x) / camera.k, y: (local.y - camera.y) / camera.k });
    },
    connect: propose,
    clearTrace,
    cancel: () => {
      cancel();
      select(undefined);
    },
    move(id, dx, dy) {
      const p = positions.get(id);
      const next = { x: p.x + dx / camera.k, y: p.y + dy / camera.k };
      positions.set(id, next);
      moved.set(id, next);
      fitted = false;
      const node = nodes.get(id);
      node.card.setAttribute('transform', 'translate(' + next.x + ' ' + next.y + ')');
      for (const edge of new Set([...node.incoming, ...node.outgoing])) placeEdge(edge);
    },
    finishMove(id) {
      if (nodes.get(id)?.node.cardChange) placements.set(id, positions.get(id));
    },
    pan(dx, dy) {
      camera.x += dx;
      camera.y += dy;
      fitted = false;
      transform();
    },
    zoom,
    fit,
    setMode
  });
  tools.addEventListener('click', (event) => {
    const tool = event.target.closest('[data-mode]');
    if (tool) setMode(tool.dataset.mode);
  });
  new ResizeObserver(() => {
    if (fitted) fit();
    editor.position();
  }).observe(canvas);
  canvas.removeAttribute('viewBox');
  sheet.hidden = true;
  return {
    draw,
    highlight,
    inspect,
    fit,
    focus,
    zoom,
    cancel,
    setMode,
    placeCard(id, point) {
      placements.set(id, point);
      fitted = false;
    },
    reset(project) {
      placements.open(project);
      moved.clear();
      signature = undefined;
      fitted = true;
      setMode('cursor');
    }
  };
}
