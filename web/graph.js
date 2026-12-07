const SVG = 'http://www.w3.org/2000/svg';
const W = 182;
const H = 52;
const GAP_X = 44;
const GAP_Y = 45;
const palette = new Map(
  Object.entries({
    entry: ['↳', '#dcebd9', '#30603e'],
    component: ['◇', '#e4e9f4', '#435a86'],
    func: ['ƒ', '#eee7f5', '#665480'],
    hook: ['∿', '#e5edf6', '#476484'],
    store: ['≡', '#f2ead6', '#806222'],
    http: ['⇢', '#f6e4d6', '#87502e'],
    endpoint: ['↗', '#f0eddc', '#726431']
  })
);

export function edgeKey(edge) {
  return JSON.stringify([edge.source, edge.target, edge.kind, edge.file, edge.range?.start.offset]);
}

export function scopedGraph(graph, feature, neighbors) {
  const inScope = new Set(
    graph.nodes.filter((n) => !feature || n.features.includes(feature)).map((n) => n.id)
  );
  const visible = new Set(inScope);
  if (feature && neighbors) {
    for (const edge of graph.edges) {
      if (inScope.has(edge.source)) visible.add(edge.target);
      if (inScope.has(edge.target)) visible.add(edge.source);
    }
  }
  return {
    nodes: graph.nodes.filter((n) => visible.has(n.id)),
    edges: graph.edges.filter((e) => visible.has(e.source) && visible.has(e.target)),
    inScope
  };
}

// Rank nodes by their dependencies. Break cycles deterministically so cyclic and
// disconnected components remain selectable alongside ordinary entry-point flows.
export function layout(nodes, edges, {
  width: nodeWidth = W, height: nodeHeight = H, gapX = GAP_X, gapY = GAP_Y, alignParents = false
} = {}) {
  const ids = [...new Set(nodes.map((n) => n.id))];
  const adjacent = new Map(ids.map((id) => [id, new Set()]));
  const degree = new Map(ids.map((id) => [id, 0]));
  const rank = new Map(ids.map((id) => [id, 0]));
  for (const edge of edges) {
    const targets = adjacent.get(edge.source);
    if (edge.source === edge.target || !targets || !degree.has(edge.target) || targets.has(edge.target))
      continue;
    targets.add(edge.target);
    degree.set(edge.target, degree.get(edge.target) + 1);
  }
  const queue = ids.filter((id) => degree.get(id) === 0);
  const pending = new Set(ids);
  let cursor = 0;
  while (pending.size) {
    const id = queue[cursor] ?? pending.values().next().value;
    if (queue[cursor] !== undefined) cursor++;
    if (!pending.delete(id)) continue;
    for (const target of adjacent.get(id)) {
      if (!pending.has(target)) continue;
      rank.set(target, Math.max(rank.get(target), rank.get(id) + 1));
      degree.set(target, degree.get(target) - 1);
      if (degree.get(target) === 0) queue.push(target);
    }
  }
  const rows = [];
  for (const id of ids) (rows[rank.get(id)] ??= []).push(id);
  if (alignParents) {
    const parents = new Map(ids.map(id => [id, []]));
    for (const [source, targets] of adjacent) {
      for (const target of targets) if (rank.get(source) < rank.get(target)) parents.get(target).push(source);
    }
    // Place callees under their callers so crossing wires do not cover nearby call-site badges.
    const centers = new Map();
    for (const row of rows) {
      const preferred = new Map(row.map((id, i) => {
        const incoming = parents.get(id);
        const center = incoming.length ? incoming.reduce((sum, parent) => sum + centers.get(parent), 0) / incoming.length
          : (i + 0.5) / row.length;
        return [id, center];
      }));
      row.sort((a, b) => preferred.get(a) - preferred.get(b));
      row.forEach((id, i) => centers.set(id, (i + 0.5) / row.length));
    }
  }
  // Wrap disconnected nodes rather than producing a single unbounded horizontal row.
  const capacity = Math.max(3, Math.ceil(Math.sqrt(ids.length) * 1.1));
  const lines = rows.flatMap((row) => {
    const chunks = [];
    for (let i = 0; i < row.length; i += capacity) chunks.push(row.slice(i, i + capacity));
    return chunks;
  });
  const columns = lines.reduce((max, row) => Math.max(max, row.length), 1);
  const width = columns * (nodeWidth + gapX) - gapX;
  const positions = new Map();
  lines.forEach((row, y) =>
    row.forEach((id, x) => {
      const offset = ((columns - row.length) * (nodeWidth + gapX)) / 2;
      positions.set(id, { x: x * (nodeWidth + gapX) + offset, y: y * (nodeHeight + gapY) });
    })
  );
  return { positions, width, height: Math.max(nodeHeight, lines.length * (nodeHeight + gapY) - gapY) };
}

export function svg(tag, attrs = {}, text) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

function activate(element, callback) {
  element.addEventListener('click', callback);
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      callback();
    }
  });
}

// # £createGraphView.component id=workspace.flow-map feature=workspace
export function createGraphView(canvas, select) {
  const layer = svg('g');
  const defs = svg('defs');
  const arrow = svg('marker', {
    id: 'arrow',
    viewBox: '0 0 8 8',
    refX: 7,
    refY: 4,
    markerWidth: 6,
    markerHeight: 6,
    orient: 'auto'
  });
  arrow.append(svg('path', { d: 'M0,0 L8,4 L0,8 Z', fill: '#71866f' }));
  defs.append(arrow);
  canvas.append(defs, layer);
  let geometry = { positions: new Map(), width: 1, height: 1 };
  let transform = { x: 0, y: 0, k: 1 };
  let signature = '';
  let nodeElements = [],
    edgeElements = [];
  let fitted = true;
  let drag;

  function apply() {
    layer.setAttribute('transform', `translate(${transform.x} ${transform.y}) scale(${transform.k})`);
  }
  function fit() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const k = Math.max(
      0.02,
      Math.min(1.35, (width - 48) / (geometry.width + 24), (height - 38) / geometry.height)
    );
    transform = { k, x: (width - geometry.width * k) / 2, y: (height - geometry.height * k) / 2 };
    fitted = true;
    apply();
  }
  function resize() {
    const box = canvas.getBoundingClientRect();
    if (box.width && box.height) canvas.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    if (fitted) fit();
  }
  function zoom(factor, point) {
    const box = canvas.getBoundingClientRect();
    const x = point?.x ?? box.width / 2,
      y = point?.y ?? box.height / 2;
    const k = Math.max(0.02, Math.min(4, transform.k * factor));
    const ratio = k / transform.k;
    transform = { k, x: x - (x - transform.x) * ratio, y: y - (y - transform.y) * ratio };
    fitted = false;
    apply();
  }
  function focus(id) {
    const p = geometry.positions.get(id);
    if (!p) return;
    const box = canvas.getBoundingClientRect(),
      k = Math.max(transform.k, 1);
    transform = { k, x: box.width / 2 - (p.x + W / 2) * k, y: box.height / 2 - (p.y + H / 2) * k };
    fitted = false;
    apply();
  }
  function draw(graph) {
    geometry = layout(graph.nodes, graph.edges);
    layer.replaceChildren();
    nodeElements = [];
    edgeElements = [];
    const parallels = new Map();
    for (const edge of graph.edges) {
      const pair = JSON.stringify([edge.source, edge.target]);
      if (!parallels.has(pair)) parallels.set(pair, []);
      parallels.get(pair).push(edge);
    }
    for (const group of parallels.values())
      for (const [i, edge] of group.entries()) {
        const a = geometry.positions.get(edge.source),
          b = geometry.positions.get(edge.target);
        if (!a || !b) continue;
        const key = edgeKey(edge),
          forward = b.y > a.y;
        const x = a.x + W / 2,
          y = a.y + H,
          tx = b.x + W / 2,
          ty = b.y;
        const shift = (i - (group.length - 1) / 2) * 15;
        const mid = (y + ty) / 2 + shift;
        const side = Math.max(a.x, b.x) + W + 18 + Math.abs(shift);
        const d = forward
          ? `M ${x + shift} ${y} C ${x + shift} ${mid}, ${tx + shift} ${mid}, ${tx + shift} ${ty - 2}`
          : `M ${a.x + W} ${a.y + H * 0.65} C ${side + 22} ${a.y + H + 18}, ${side + 22} ${b.y - 18}, ${b.x + W + 2} ${b.y + H * 0.35}`;
        const display = edge.proposalAction ?? edge.certainty;
        const el = svg('g', {
          class: `edge ${edge.certainty} ${edge.proposalAction ?? ''}`,
          tabindex: 0,
          role: 'button',
          'aria-label': `${edge.kind} from ${edge.source} to ${edge.target}, ${display}`
        });
        el.append(
          svg(
            'title',
            {},
            `${edge.kind} · ${display}${edge.file ? '\n' + edge.file + ':' + edge.range.start.line : ''}`
          ),
          svg('path', { class: 'hit-target', d }),
          svg('path', { class: 'wire', d, 'marker-end': 'url(#arrow)' }),
          svg(
            'text',
            { x: forward ? (x + tx) / 2 + shift + 5 : side, y: forward ? mid - 2 : (a.y + b.y + H) / 2 },
            (edge.proposalAction === 'add' ? '+ ' : edge.proposalAction === 'remove' ? '− ' : '') +
              edge.kind
          )
        );
        activate(el, () => select({ type: 'edge', key }));
        edgeElements.push({ el, key, edge });
        layer.append(el);
      }
    for (const node of graph.nodes) {
      const point = geometry.positions.get(node.id);
      const [symbol, fill, ink] = palette.get(node.role) ?? ['•', '#e9eee7', '#416047'];
      const el = svg('g', {
        class: `graph-node ${node.proposalAction ?? ''}${graph.inScope.has(node.id) ? '' : ' neighbor'}`,
        transform: `translate(${point.x} ${point.y})`,
        tabindex: 0,
        role: 'button',
        'aria-label': `${node.name}, ${node.role}, ${node.id}`
      });
      const name = node.name.length > 19 ? node.name.slice(0, 18) + '…' : node.name;
      el.append(
        svg('title', {}, `${node.name}\n${node.id}`),
        svg('rect', { class: 'node-box', width: W, height: H, rx: 8 }),
        svg('rect', { x: 9, y: 10, width: 29, height: 30, rx: 6, fill }),
        svg('text', { class: 'role-icon', x: 23.5, y: 25, fill: ink }, symbol),
        svg('text', { class: 'node-name', x: 46, y: 23 }, name),
        svg(
          'text',
          { class: 'node-role', x: 46, y: 39 },
          node.proposalAction ? '+ ' + node.role : node.role
        )
      );
      activate(el, () => select({ type: 'node', key: node.id }));
      nodeElements.push({ el, id: node.id });
      layer.append(el);
    }
    const next = JSON.stringify([
      graph.nodes.map((n) => n.id),
      graph.edges.map((e) => [e.source, e.target])
    ]);
    if (signature !== next || fitted) fit();
    signature = next;
  }
  function highlight(selection) {
    for (const { el, id } of nodeElements)
      el.classList.toggle('selected', selection?.type === 'node' && id === selection.key);
    for (const { el, key, edge } of edgeElements) {
      el.classList.toggle('selected', selection?.type === 'edge' && key === selection.key);
      el.classList.toggle(
        'active',
        selection?.type === 'node' && [edge.source, edge.target].includes(selection.key)
      );
    }
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, { x: e.clientX - box.left, y: e.clientY - box.top });
    },
    { passive: false }
  );
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('[role=button]')) return;
    drag = { id: e.pointerId, x: e.clientX - transform.x, y: e.clientY - transform.y };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    fitted = false;
    transform.x = e.clientX - drag.x;
    transform.y = e.clientY - drag.y;
    apply();
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = undefined;
    canvas.classList.remove('dragging');
  });
  new ResizeObserver(resize).observe(canvas);
  return { draw, highlight, fit, zoom, focus };
}
