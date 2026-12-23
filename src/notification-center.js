import {HUB_PRODUCT} from './product-identity.js';

// Page-scoped data. A source only controls entries owned by its Runtime lease.
export function createNotificationCenter({setTimeout: after = globalThis.setTimeout, clearTimeout: cancel = globalThis.clearTimeout, now = Date.now, previewMs = 3500} = {}) {
  const sources = new Map(), entries = new Map(), listeners = new Set();
  const nativeId = 'tavern.native';
  const previewQueue = [], actionHandlers = new WeakMap();
  let expanded = false, target = null, sequence = 0, preview = null, timer = null, disposed = false;
  const keyFor = (source, kind, id) => JSON.stringify([source.id, kind, id]);
  const validId = id => typeof id === 'string' && id.length > 0;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const visible = entry => entry.kind !== 'task' || !sources.get(entry.sourceId)?.foreground.has(entry.id);

  function getSnapshot() {
    const groups = new Map(), tasks = [], native = [];
    let unread = 0;
    const waiting = new Set(previewQueue);
    for (const entry of entries.values()) {
      if (!visible(entry)) continue;
      if (entry.unread && entry.key !== preview && !waiting.has(entry.key)) unread++;
      if (entry.sourceId === nativeId) {native.unshift(entry); continue;}
      if (entry.kind === 'task') tasks.push(entry);
      if (!groups.has(entry.sourceId)) groups.set(entry.sourceId, {id:entry.sourceId, label:entry.sourceLabel, accent:entry.accent, icon:sources.get(entry.sourceId)?.icon, entries:[]});
      groups.get(entry.sourceId).entries.push(entry);
    }
    const appGroups = [...groups.values()].map(group => Object.freeze({...group, entries:Object.freeze(group.entries)}));
    return Object.freeze({expanded, tasks:Object.freeze(tasks), groups:Object.freeze(appGroups), native:Object.freeze(native), preview:entries.get(preview) ?? null, unread, target});
  }
  function emit(retiredSourceId, withdrawnKey, finishedTaskKey) {
    if (disposed || !listeners.size) return;
    const state = getSnapshot();
    for (const listener of [...listeners]) {
      try {listener(state, retiredSourceId, withdrawnKey, finishedTaskKey);} catch (error) {console.warn('['+HUB_PRODUCT.englishName+'] 通知界面刷新失败。', error);}
    }
  }
  function stopPreview() {
    if (timer !== null) cancel(timer);
    timer = null; preview = null;
  }
  function nextPreview() {
    if (expanded || preview) return;
    while (previewQueue.length) {
      const key = previewQueue.shift();
      if (!entries.get(key)?.unread) continue;
      preview = key;
      timer = after(() => {stopPreview(); nextPreview(); emit();}, previewMs);
      break;
    }
  }
  function removeEntry(key) {
    if (!entries.delete(key)) return false;
    if (preview === key) stopPreview();
    const waiting = previewQueue.indexOf(key);
    if (waiting >= 0) previewQueue.splice(waiting, 1);
    return true;
  }
  function createEntry(source, id, kind, input, previous) {
    const key = keyFor(source, kind, id);
    const entry = {
      key, id, sourceId:source.id, sourceLabel:source.label, accent:source.accent, kind,
      title:text(Object.hasOwn(input, 'title') ? input.title : previous?.title),
      detail:text(Object.hasOwn(input, 'detail') ? input.detail : previous?.detail),
      progress:Object.hasOwn(input, 'progress') ? Number.isFinite(input.progress) ? Math.max(0, Math.min(1, input.progress)) : null : previous?.progress ?? null,
      status:['running','success','error','pending'].includes(input.status) ? input.status : kind === 'task' ? 'running' : null,
      timestamp:previous?.timestamp ?? now(), unread:kind === 'temporary',
    };
    for (const name of ['renderCompact','renderExpanded','renderPreview']) {
      const render = Object.hasOwn(input, name) ? input[name] : previous?.[name];
      if (typeof render === 'function') entry[name] = render;
    }
    const actions = Object.hasOwn(input, 'actions') ? input.actions : previous?.actions;
    entry.actions = Object.freeze(Array.isArray(actions) ? actions.flatMap(action => {
      const label = text(action?.label), run = actionHandlers.get(action) ?? action?.run;
      if (!label || typeof run !== 'function') return [];
      const item = {label, run() {
        if (!disposed && entries.get(key)?.actions.includes(item) && visible(entry)) return run();
      }};
      actionHandlers.set(item, run);
      return [Object.freeze(item)];
    }) : []);
    return Object.freeze(entry);
  }
  function temporary(source, id, input, finishedTaskKey) {
    const key = keyFor(source, 'temporary', id);
    if (entries.has(key) || source.foreground.has(id)) return false;
    entries.set(key, createEntry(source, id, 'temporary', input));
    if (!expanded) previewQueue.push(key);
    nextPreview(); emit(undefined, undefined, finishedTaskKey); return true;
  }
  function registerSource({id, label, accent, icon} = {}) {
    if (disposed || !validId(id) || id === nativeId || sources.has(id)) return false;
    const source = {id, label:text(label) || id, accent:text(accent) || null, icon, foreground:new Set()};
    sources.set(id, source);
    const live = id => !disposed && sources.get(source.id) === source && validId(id);
    function removeTask(id, expected) {
      if (!live(id)) return false;
      const key = keyFor(source, 'task', id);
      if (expected && entries.get(key) !== expected) return false;
      if (!removeEntry(key)) return false;
      if (target?.key === key) target = null;
      emit(undefined, key); return true;
    }
    return Object.freeze({
      setForeground(id, foreground) {
        if (!live(id) || source.foreground.has(id) === !!foreground) return false;
        if (foreground) source.foreground.add(id); else source.foreground.delete(id);
        emit(); return true;
      },
      upsertTask(id, input = {}) {
        if (!live(id)) return false;
        const key = keyFor(source, 'task', id), previous = entries.get(key);
        entries.set(key, createEntry(source, id, 'task', {...input, status:'running'}, previous?.status === 'running' ? previous : undefined));
        emit(); return true;
      },
      finishTask(id, outcome = {}, {retain = false, notify = !retain, onComplete} = {}) {
        if (!live(id) || !['success','error','pending'].includes(outcome.status)) return false;
        const key = keyFor(source, 'task', id), previous = entries.get(key);
        if (previous?.status !== 'running') return false;
        if (source.foreground.has(id)) {removeTask(id); return true;}
        const result = createEntry(source, id, 'task', outcome, previous);
        if (retain) entries.set(key, result); else removeEntry(key);
        const finished = retain ? undefined : key;
        if (!notify || !temporary(source, id, result, finished)) emit(undefined, undefined, finished);
        if (typeof onComplete === 'function') onComplete(Object.freeze({entry:result, remove:() => removeTask(id, result)}));
        return true;
      },
      removeTask,
      upsertPanel(id, input = {}) {
        if (!live(id)) return false;
        const key = keyFor(source, 'panel', id);
        entries.set(key, createEntry(source, id, 'panel', input, entries.get(key)));
        emit(); return true;
      },
      removePanel(id) {
        if (!live(id)) return false;
        const key = keyFor(source, 'panel', id);
        if (!removeEntry(key)) return false;
        if (target?.key === key) target = null;
        emit(undefined, key); return true;
      },
      pushTemporary(id, input = {}) {return live(id) && temporary(source, id, input);},
      removeTemporary(id) {
        if (!live(id)) return false;
        const key = keyFor(source, 'temporary', id);
        if (!removeEntry(key)) return false;
        if (target?.key === key) target = null;
        nextPreview(); emit(undefined, key); return true;
      },
      dispose() {
        if (sources.get(id) !== source) return;
        sources.delete(id);
        for (const [key, entry] of entries) if (entry.sourceId === id) removeEntry(key);
        if (target?.sourceId === id) target = null;
        nextPreview(); emit(id);
      },
    });
  }
  const nativeSource = {id:nativeId, label:'原生酒馆', accent:null, foreground:new Set()};
  function markRead(key) {
    const entry = entries.get(key);
    if (entry?.unread) entries.set(key, Object.freeze({...entry, unread:false}));
  }
  return Object.freeze({
    registerSource,
    pushNative(id, input = {}) {return !disposed && validId(id) && temporary(nativeSource, id, input);},
    getSnapshot,
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener); listener(getSnapshot());
      return () => listeners.delete(listener);
    },
    open(key) {
      if (disposed) return;
      expanded = true; stopPreview(); previewQueue.length = 0;
      const entry = entries.get(key);
      target = entry && visible(entry) ? Object.freeze({key, sourceId:entry.sourceId, sequence:++sequence}) : null;
      if (target) markRead(key);
      emit();
    },
    close() {if (!disposed) {expanded = false; target = null; emit();}},
    markAllRead() {
      if (disposed) return;
      for (const key of entries.keys()) markRead(key);
      stopPreview(); previewQueue.length = 0; emit();
    },
    dismiss(key) {
      if (disposed || entries.get(key)?.kind !== 'temporary') return;
      removeEntry(key); nextPreview(); emit();
    },
    dispose() {
      disposed = true; stopPreview(); previewQueue.length = 0; entries.clear(); sources.clear(); listeners.clear();
      expanded = false; target = null;
    },
  });
}
