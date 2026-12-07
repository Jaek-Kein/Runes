export function el(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}
export function button(label, callback, className = 'quiet') {
  const item = el('button', className, label);
  item.type = 'button';
  item.addEventListener('click', callback);
  return item;
}
let appTransport;
export let appCanvas;
export function useAppTransport(request, canvasFactory) {
  appTransport = request;
  appCanvas = canvasFactory;
}
export function isAppWorkspace() {
  return Boolean(appTransport);
}
export async function api(route, payload) {
  if (appTransport) return appTransport(route, payload);
  const options =
    payload === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        };
  const response = await fetch(route, { cache: 'no-store', ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
export function insertStepChange(edge, via) {
  return { op: 'insert-step', kind: edge.kind, source: edge.source, target: edge.target, via,
    site: { file: edge.file, line: edge.range.start.line, column: edge.range.start.column, anchor: edge.callSite } };
}
// Older servers store a whole-relationship insertion as three ordinary graph changes.
export function relationshipInsertion(changes) {
  const edges = changes.filter(c => !('id' in c));
  const [removed, into, onward] = edges;
  if (edges.length === 3 && removed.op === 'remove-edge' && into.op === 'add-edge' && onward.op === 'add-edge' &&
      into.kind === 'call' && onward.kind === removed.kind && into.source === removed.source &&
      into.target === onward.source && onward.target === removed.target) {
    return { source: removed.source, target: removed.target, kind: removed.kind, via: into.target };
  }
}
export function changeText(change) {
  if (change.op === 'add-node') return `Add ${change.id} [${change.role}]`;
  if (change.op === 'remove-node') return `Remove ${change.name} [${change.role}] · ${change.file}`;
  if (change.op === 'remove-edge' && change.site) return `Remove ${change.kind} · ${change.source} → ${change.target} · ${change.site.file}:${change.site.line}:${change.site.column}`;
  if (change.op === 'insert-step') return `${change.source} → ${change.via} → ${change.target} · ${change.site.file}:${change.site.line}:${change.site.column}`;
  return `${change.op === 'add-edge' ? 'Add' : 'Remove'} ${change.kind} · ${change.source} → ${change.target}`;
}
