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
  return { op: 'insert-step', kind: 'call', source: edge.source, target: edge.target, via,
    site: { file: edge.file, line: edge.range.start.line, column: edge.range.start.column, anchor: edge.callSite } };
}
export function changeText(change) {
  if (change.op === 'add-node') return `Add ${change.id} [${change.role}]`;
  if (change.op === 'insert-step') return `${change.source} → ${change.via} → ${change.target} · ${change.site.file}:${change.site.line}:${change.site.column}`;
  return `${change.op === 'add-edge' ? 'Add' : 'Remove'} ${change.kind} · ${change.source} → ${change.target}`;
}
