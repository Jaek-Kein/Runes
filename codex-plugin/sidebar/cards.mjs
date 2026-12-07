// A proposal is the source of truth for the card. Its canvas placement is local to this project and panel.
export function cardPlacements() {
  let key, locations = new Map();
  return {
    open(project) {
      key = 'runes.card-positions:' + project;
      locations = new Map();
      try {
        const entries = JSON.parse(localStorage.getItem(key) ?? '[]');
        for (const [id, point] of entries) {
          if (typeof id === 'string' && Number.isFinite(point?.x) && Number.isFinite(point?.y))
            locations.set(id, point);
        }
      } catch { /* Sandbox storage may be unavailable. */ }
    },
    get(id) { return locations.get(id); },
    set(id, point) {
      locations.set(id, point);
      try { localStorage.setItem(key, JSON.stringify([...locations])); } catch { /* Keep this session's layout. */ }
    }
  };
}

export function createCardEditor(canvas, { width, toWorld, toScreen, save }) {
  const form = document.getElementById('card-editor');
  const name = form.elements.cardName, submit = form.querySelector('[type=submit]');
  const cancel = form.querySelector('[data-cancel]'), error = form.querySelector('output');
  const extras = form.querySelector('.edit-extras');
  let draft, saving = false;
  function position() {
    if (!draft) return;
    const { x, y, scale } = toScreen(draft.center);
    // Keep the title legible even when a large graph is fitted into a narrow panel.
    const editWidth = Math.min(width * Math.max(1, scale), Math.max(1, canvas.clientWidth - 10));
    form.style.width = editWidth + 'px';
    form.style.setProperty('--edit-scale', editWidth / width);
    form.style.left = Math.max(5, Math.min(x - form.offsetWidth / 2, canvas.clientWidth - form.offsetWidth - 5)) + 'px';
    const top = Math.max(5, Math.min(y - form.offsetHeight / 2, canvas.clientHeight - form.offsetHeight - 5));
    form.style.top = top + 'px';
    const below = canvas.clientHeight - top - form.offsetHeight;
    form.classList.toggle('extras-above', below < extras.offsetHeight + 8 && top > below);
  }
  function close() {
    draft = undefined;
    form.hidden = true;
  }
  function dismiss() {
    if (saving) return;
    close();
    canvas.focus({ preventScroll: true });
  }
  cancel.addEventListener('click', dismiss);
  form.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && event.target === name) {
      event.preventDefault();
      form.requestSubmit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!draft || saving) return;
    const title = name.value.trim();
    if (!title) { name.focus(); return; }
    const current = draft;
    saving = cancel.disabled = submit.disabled = name.readOnly = true;
    try {
      await save(current.id, title, current.center, current.retry);
      if (draft === current) close();
      if (!draft && document.activeElement === document.body) canvas.focus({ preventScroll: true });
    } catch (e) {
      if (draft !== current) return;
      current.retry = true;
      cancel.disabled = submit.disabled = name.readOnly = false;
      error.textContent = e.message;
      error.hidden = false;
      position();
      name.focus();
    } finally { saving = false; }
  });
  return {
    open(local) {
      if (saving) return;
      draft = { id: 'card.' + crypto.randomUUID(), center: toWorld(local), retry: false };
      form.reset();
      cancel.disabled = submit.disabled = name.readOnly = false;
      form.hidden = false;
      error.hidden = true;
      position();
      name.focus({ preventScroll: true });
    },
    position, close
  };
}
