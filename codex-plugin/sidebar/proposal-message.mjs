import { relationshipInsertion } from '../../web/ui.js';

// Keep each graph item on one line so a small edit fits in the chat panel.
function graphJson(fields) {
  const lines = Object.entries(fields).map(([key, value]) => {
    const json = Array.isArray(value)
      ? '[\n' + value.map(item => '    ' + JSON.stringify(item, null, 1).replace(/\n */g, ' ')).join(',\n') + '\n  ]'
      : JSON.stringify(value);
    return '  ' + JSON.stringify(key) + ': ' + json;
  });
  return '{\n' + lines.join(',\n') + '\n}';
}

export function proposalGraphMessage(root, config, graph, proposals, proposal) {
  const names = new Map(graph.nodes.map(node => [node.id, node.name]));
  for (const p of proposals) {
    const [card] = p.changes;
    if (p.changes.length === 1 && card.op === 'add-node' && (card.id.startsWith('card.') || !names.has(card.id))) {
      names.set(card.id, card.name ?? p.title);
    }
  }
  const addedNodes = [], removedNodes = [], removedEdges = [], addedEdges = [];
  for (const change of proposal.changes) {
    if (change.op === 'add-node') {
      const { id, role, name } = change;
      const label = names.get(id);
      addedNodes.push({ id, role, name, ...(label && label !== name && { label }) });
    } else if (change.op === 'remove-node') {
      const { id, name, role, file } = change;
      removedNodes.push({ id, name, role, file });
    } else {
      const { source, kind, target } = change;
      const edge = { source, kind, target };
      if (change.op === 'insert-step') {
        // This removes one source occurrence. Parallel requests to the same endpoint stay intact.
        const { file, line, column } = change.site;
        const site = { file, line, column };
        removedEdges.push({ ...edge, site });
        addedEdges.push({ source, kind: 'call', target: change.via, site }, { source: change.via, kind, target });
      } else if (change.op === 'remove-edge') {
        if (change.site) {
          const { file, line, column } = change.site;
          removedEdges.push({ ...edge, site: { file, line, column } });
        } else removedEdges.push(edge);
      }
      else addedEdges.push(edge);
    }
  }
  const relations = proposal.changes.filter(c => c.op !== 'add-node');
  const step = relations.length === 1 && relations[0].op === 'insert-step' ? relations[0] : relationshipInsertion(proposal.changes);
  const summary = step ? [step.source, step.via, step.target].map(id => names.get(id) ?? id).join(' → ') : proposal.title;
  const json = graphJson({
    proposalId: proposal.id, projectRoot: root, ...(config && { config }), ...(proposal.feature && { feature: proposal.feature }),
    ...(addedNodes.length && { addedNodes }), ...(removedNodes.length && { removedNodes }),
    ...(removedEdges.length && { removedEdges }), ...(addedEdges.length && { addedEdges })
  });
  return [summary.replace(/\s+/gu, ' ').trim() + ' — $runes-markers로 이 제안을 구현해 주세요.', '', '```json', json, '```'].join('\n');
}
