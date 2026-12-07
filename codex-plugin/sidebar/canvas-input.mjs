// Pointer capture keeps a drag alive outside a card. Hit-test its destination in
// viewport coordinates because a captured event always targets the canvas.
export function bindCanvasInput(canvas, actions) {
  const pointers = new Map();
  let gesture,
    space = false,
    blankClicks = 0;
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function itemAt(target) {
    const item = target?.closest('[data-node], [data-edge]');
    if (!item || !canvas.contains(item)) return;
    return item.hasAttribute('data-node')
      ? { type: 'node', key: item.dataset.node }
      : { type: 'edge', key: item.dataset.edge };
  }
  function cancel() {
    gesture = undefined;
    const captured = [...pointers.keys()];
    pointers.clear();
    for (const id of captured) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    canvas.classList.remove('dragging');
  }
  function pinch() {
    const [a, b] = pointers.values();
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
    };
  }
  canvas.addEventListener('pointerdown', (event) => {
    if ((event.button !== 0 && event.button !== 1) || pointers.size >= 2) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    const p = point(event),
      item = itemAt(event.target);
    if (pointers.size === 1 && gesture?.type === 'connect') actions.clearTrace();
    pointers.set(event.pointerId, p);
    canvas.setPointerCapture(event.pointerId);
    if (pointers.size === 2) {
      blankClicks = 0;
      actions.clearInsertion();
      gesture = { type: 'pinch', last: pinch() };
      return;
    }
    let type = 'pan';
    if (!space && event.button !== 1 && item) {
      type = item.type === 'node' ? (actions.mode() === 'arrow' ? 'connect' : 'move') : 'select';
    }
    const blankClick = !item && !space && event.isPrimary && event.button === 0 && actions.mode() === 'cursor'
      && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (!blankClick) blankClicks = 0;
    gesture = { type, origin: p, last: p, item, moved: false, blankClick };
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!gesture || !pointers.has(event.pointerId)) return;
    const p = point(event);
    pointers.set(event.pointerId, p);
    if (gesture.type === 'pinch') {
      const next = pinch();
      actions.zoom(next.distance / gesture.last.distance, gesture.last, next);
      gesture.last = next;
      return;
    }
    if (!gesture.moved && Math.hypot(p.x - gesture.origin.x, p.y - gesture.origin.y) < 4) return;
    gesture.moved = true;
    blankClicks = 0;
    const dx = p.x - gesture.last.x,
      dy = p.y - gesture.last.y;
    if (gesture.type === 'move') actions.move(gesture.item.key, dx, dy, event);
    if (gesture.type === 'pan') actions.pan(dx, dy);
    if (gesture.type === 'connect') {
      const over = itemAt(document.elementFromPoint(event.clientX, event.clientY));
      actions.trace(gesture.item.key, over?.type === 'node' ? over.key : undefined, p);
    }
    canvas.classList.toggle('dragging', gesture.type === 'pan' || gesture.type === 'move');
    gesture.last = p;
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!gesture || !pointers.has(event.pointerId)) return;
    const end = gesture;
    cancel();
    if (end.type === 'pinch') return;
    blankClicks = end.blankClick && !end.moved ? blankClicks + 1 : 0;
    if (end.moved && end.type === 'move') actions.finishMove(end.item.key, event);
    if (end.moved && end.type === 'connect') {
      const target = itemAt(document.elementFromPoint(event.clientX, event.clientY));
      if (target?.type === 'node') actions.connect(end.item.key, target.key);
      else actions.cancel();
    } else if (!end.moved && !space && event.button === 0) actions.pick(end.item);
  });
  canvas.addEventListener('dblclick', (event) => {
    // Pointer capture can retarget a card or wire click to the SVG root.
    if (blankClicks < 2 || space || actions.mode() !== 'cursor' ||
        itemAt(document.elementFromPoint(event.clientX, event.clientY))) return;
    blankClicks = 0;
    event.preventDefault();
    actions.createCard(point(event));
  });
  function interrupted(event) {
    if (pointers.has(event.pointerId) && !canvas.hasPointerCapture(event.pointerId)) actions.cancel();
  }
  canvas.addEventListener('lostpointercapture', interrupted);
  canvas.addEventListener('pointercancel', () => actions.cancel());
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      actions.zoom(Math.exp(-Math.sign(event.deltaY) * 0.12), point(event));
    },
    { passive: false }
  );
  canvas.tabIndex = 0;
  document.addEventListener('keydown', (event) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !canvas.getClientRects().length ||
      document.querySelector('dialog[open], :popover-open') ||
      event.target.closest('input,textarea,select,[contenteditable=true]')
    )
      return;
    const item = itemAt(event.target);
    if (['Delete', 'Backspace'].includes(event.key) && canvas.contains(event.target)) {
      if (!event.repeat && !event.isComposing && !gesture) actions.remove(item);
    } else if (event.key === 'Enter' && item) actions.pick(item);
    else if (event.key === 'Enter' && event.target === canvas && actions.mode() === 'cursor') {
      actions.createCard({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
    }
    else if (event.key === 'Escape') actions.cancel();
    else if (event.code === 'Space' && (canvas.contains(event.target) || event.target === document.body)) {
      space = true;
      canvas.classList.add('hand');
    } else if (event.key.toLowerCase() === 'a') actions.setMode('arrow');
    else if (event.key.toLowerCase() === 'v') actions.setMode('cursor');
    else if (event.key.toLowerCase() === 'f') actions.fit();
    else return;
    event.preventDefault();
  });
  function releaseSpace() {
    space = false;
    canvas.classList.remove('hand');
  }
  document.addEventListener('keyup', (event) => {
    if (event.code === 'Space') releaseSpace();
  });
  window.addEventListener('blur', () => {
    releaseSpace();
    if (gesture) actions.cancel();
  });
  return { cancel };
}
