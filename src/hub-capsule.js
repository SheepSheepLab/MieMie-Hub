export function mountHubCapsule(surface, footer) {
  const doc = surface.ownerDocument;
  const capsule = doc.createElement('div');
  const actions = doc.createElement('div');
  capsule.className = 'mm-hub-capsule';
  actions.className = 'mm-hub-capsule-actions';
  actions.append(...footer.children);
  capsule.append(actions);
  footer.classList.add('mm-hub-capsule-wrap');
  footer.append(capsule);
  surface.classList.add('mm-hub-capsule-surface');
  surface.append(footer);
  return capsule;
}

export function mountHubCapsuleNavigation(host, capsule, tabs) {
  const group = tabs.ownerDocument.createElement('div');
  const scroll = tabs.ownerDocument.createElement('div');
  group.className = 'mm-hub-capsule-nav';
  scroll.className = 'mm-hub-capsule-scroll';
  scroll.append(tabs);
  group.append(scroll);
  capsule.append(group);

  function updateEdges() {
    group.toggleAttribute('data-scroll-start', scroll.scrollLeft > 1);
    group.toggleAttribute('data-scroll-end', scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft > 1);
  }
  function reveal(tab = tabs.querySelector('[aria-current=page]')) {
    if (!scroll.clientWidth) return;
    if (tab) {
      const left = tab.offsetLeft;
      const right = left + tab.offsetWidth;
      const padding = 12; // Keep the focused face outside the fade at either edge.
      if (left < scroll.scrollLeft + padding) scroll.scrollLeft = left - padding;
      else if (right > scroll.scrollLeft + scroll.clientWidth - padding) {
        scroll.scrollLeft = right + padding - scroll.clientWidth;
      }
    }
    updateEdges();
  }
  const revealFocused = event => reveal(event.target.closest('button'));
  scroll.addEventListener('scroll', updateEdges, {passive:true});
  tabs.addEventListener('focusin', revealFocused);
  const size = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(() => reveal()) : null;
  size?.observe(scroll);
  updateEdges();
  return {reveal, dispose() {
    size?.disconnect();
    scroll.removeEventListener('scroll', updateEdges);
    tabs.removeEventListener('focusin', revealFocused);
    group.remove();
  }};
}
