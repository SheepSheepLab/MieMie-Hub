import {createNotificationMotion, notificationOutline} from './notification-motion.js';

const notificationSvgNamespace = 'http://www.w3.org/2000/svg';
const notificationIdleSize = {form: 0, width: 42, height: 34};
const notificationOutcomeLabels = {success: '已完成', error: '失败', pending: '待确认'};
const compactTaskHeight = 52;
const compactOverflowHeight = 44;
const compactPreviewHeight = 48;
const compactExitMs = 220;
const compactExitEase = 'cubic-bezier(.4, 0, 1, 1)';
const compactShiftEase = 'cubic-bezier(.2, 0, 0, 1)';
const compactEnterEase = 'cubic-bezier(0, 0, .2, 1)';
export const presetNotificationSourceId = 'miemie.preset-manager';
let notificationViewId = 0;

export function createNotificationView({host, center, mascotUrl, onCompactBounds}) {
    const doc = host.ownerDocument ?? host;
    const win = doc.defaultView;
    const parent = host.ownerDocument ? host : host.body;
    const id = `mm-notice-${++notificationViewId}`;
    const media = win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const listeners = [];
    const noticeActions = new WeakMap();
    const temporarySlides = new WeakMap();
    const listen = (target, type, callback, options) => {
        target.addEventListener(type, callback, options);
        listeners.push(() => target.removeEventListener(type, callback, options));
    };
    const el = (tag, cssClass, text) => {
        const node = doc.createElement(tag);
        if (cssClass) node.className = cssClass;
        if (text) node.textContent = text;
        return node;
    };
    const button = (cssClass, text, label, onClick) => {
        const node = el('button', cssClass, text);
        node.type = 'button';
        if (label) node.setAttribute('aria-label', label);
        noticeActions.set(node, onClick);
        return node;
    };
    const svgEl = (tag, attributes) => {
        const node = doc.createElementNS(notificationSvgNamespace, tag);
        for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
        return node;
    };
    const range = value => Math.max(0, Math.min(value, 1));
    const entryLabel = entry => entry.title || entry.sourceLabel || '通知';
    const outcomeLabel = entry => notificationOutcomeLabels[entry.status];
    const visibleEntries = new Map();
    const groupRecords = new Map();
    const progressRecords = new Map();
    const nativeRecords = new Map();
    const taskDepartures = new Map();
    let taskMotion;
    let mode = 'idle';
    let shownMode = 'idle';
    let previewEntry;
    let previewRecord;
    let compactTasks = [];
    let compactAnchor = false;
    let pinnedPreview = false;
    let pinnedToastOffset = 0;
    let compactBottom = 0;
    let lastFocusedTarget = 0;
    let returnTrigger;
    let pendingBadge = false;
    let unread = 0;
    let shownUnread = 0;
    let painted = notificationIdleSize;
    let paintedWidth;
    let disposed = false;
    let swipe;
    let swipedRow;
    let swipeEndedAt = -Infinity;
    let hubForeground = false;
    let presetSurface = false;
    let nativePresetSurface = false;
    let presetPopoverLane;
    let skipReturnFocus = false;
    let deferredEscapePress = false;
    let ownsEscapePress = false;
    let focusTimer;
    let focusSourceId;
    let announcementSourceId;
    let announcementKey;
    const now = () => win.performance.now();
    const relativeTime = new Intl.RelativeTimeFormat('zh-CN', {numeric: 'always'});

    const root = el('div', 'mm-notice-root');
    root.dataset.mode = 'idle';
    if (doc.getElementById('top-settings-holder')) root.dataset.tavern = '';
    const svg = svgEl('svg', {class: 'mm-notice-vector', 'aria-hidden': 'true'});
    const defs = svgEl('defs', {});
    const path = svgEl('path', {id: `${id}-outline`});
    const clip = svgEl('clipPath', {id: `${id}-clip`, clipPathUnits: 'userSpaceOnUse'});
    clip.append(svgEl('use', {href: `#${id}-outline`}));
    defs.append(path, clip);
    const outline = svgEl('use', {class: 'mm-notice-outline', href: `#${id}-outline`});
    svg.append(defs, outline);
    const steady = el('div', 'mm-notice-steady');
    const departureLayer = el('div', 'mm-notice-task-departures');
    departureLayer.setAttribute('aria-hidden', 'true');
    departureLayer.setAttribute('inert', '');
    const layers = el('div', 'mm-notice-layers');
    const sprite = el('img', 'mm-notice-mascot');
    sprite.alt = '';
    sprite.draggable = false;
    if (mascotUrl) sprite.src = mascotUrl;
    const badge = el('span', 'mm-notice-badge mm-notice-anchor-badge');
    badge.setAttribute('aria-hidden', 'true');
    badge.hidden = true;

    function openFrom(entry, element) {
        returnTrigger = {key: entry?.key, sourceId: entry?.sourceId, element};
        center.open(entry?.key);
    }

    const idle = button('mm-notice-idle', '', '打开通知中心', () => openFrom(null, idle));
    idle.setAttribute('aria-controls', `${id}-panel`);
    const announcement = el('div', 'mm-notice-announce');
    announcement.setAttribute('role', 'status');

    const progress = el('div', 'mm-notice-progress mm-notice-lane');
    const progressList = el('div', 'mm-notice-progress-list');
    progressList.setAttribute('aria-label', '进行中任务');
    progressList.setAttribute('role', 'group');
    const overflow = button('mm-notice-overflow', '', '展开查看其他任务', () => openFrom(null, overflow));
    const overflowLabel = el('span');
    overflow.setAttribute('aria-controls', `${id}-panel`);
    overflow.append(overflowLabel);
    overflow.hidden = true;
    const progressViewport = el('div', 'mm-notice-progress-viewport');
    progressViewport.append(progressList, overflow);
    const preview = el('div', 'mm-notice-preview');
    progress.append(progressViewport, preview);
    const panel = el('section', 'mm-notice-panel mm-notice-lane');
    panel.id = `${id}-panel`;
    panel.tabIndex = -1;

    const header = el('header', 'mm-notice-header');
    const title = el('h2', 'mm-notice-title', '通知中心');
    title.id = `${id}-title`;
    panel.setAttribute('aria-labelledby', title.id);
    const panelBadge = el('span', 'mm-notice-badge');
    panelBadge.hidden = true;
    const markAll = button('mm-notice-mark', '全部已读', '', () => {
        if (doc.activeElement === markAll) collapse.focus({preventScroll: true});
        center.markAllRead();
    });
    const collapse = button('mm-notice-collapse', '', '收起通知中心', () => center.close());
    header.append(title, panelBadge, markAll, collapse);

    function makeSection(label, type) {
        const section = el('section', `mm-notice-section mm-notice-${type}`);
        const heading = el('h3', 'mm-notice-section-title', label);
        heading.id = `${id}-${type}`;
        const scroll = el('div', 'mm-notice-scroll');
        scroll.setAttribute('role', 'region');
        scroll.setAttribute('aria-labelledby', heading.id);
        scroll.tabIndex = 0;
        const empty = el('p', 'mm-notice-empty', '暂无通知');
        const list = el('div', 'mm-notice-list');
        scroll.append(empty, list);
        section.append(heading, scroll);
        return {section, scroll, list, empty};
    }

    const apps = makeSection('应用通知', 'apps');
    const native = makeSection('原生酒馆通知', 'native');
    panel.append(header, apps.section, native.section);
    const lanes = {compact: progress, expanded: panel};
    const laneMode = value => value === 'progress' || value === 'preview' ? 'compact' : value;
    const currentLane = () => compactAnchor && laneMode(mode) === 'compact' ? 'idle' : laneMode(mode);
    for (const lane of Object.values(lanes)) {
        lane.hidden = true;
        lane.setAttribute('inert', '');
    }
    layers.append(sprite, progress, panel);
    root.append(svg, steady, departureLayer, layers, idle, badge, announcement);
    parent.append(root);
    const sharedGeometry = doc.documentElement;
    const supportsNativeModal = win.CSS?.supports('selector(:modal)');
    const safetyDialogOpen = () => supportsNativeModal && !!doc.querySelector('dialog:modal');

    function setAccent(node, accent) {
        if (accent && win.CSS?.supports('color', accent) && !/^(?:var\(|currentcolor|inherit)/i.test(accent)) {
            node.style.setProperty('--mm-notice-accent', accent);
            node.dataset.accent = '';
        } else {
            node.style.removeProperty('--mm-notice-accent');
            node.removeAttribute('data-accent');
        }
    }

    function sourceIcon(data) {
        if (data.id === presetNotificationSourceId) {
            const icon = svgEl('svg', {class: 'mm-notice-group-icon', viewBox: '0 0 24 24', 'aria-hidden': 'true'});
            // Preset Manager sliders artwork: Copyright (C) 2026 louisSSR, GPL-3.0-or-later.
            icon.append(svgEl('path', {d: 'M4 7h6m5 0h5M4 17h10m5 0h1 M15 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm4 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z'}));
            return icon;
        }
        const icon = el('span', 'mm-notice-group-icon');
        icon.setAttribute('aria-hidden', 'true');
        if (typeof data.icon === 'string' && /^data:image\/(?:png|gif|webp|jpeg);base64,[a-z0-9+/=]+$/i.test(data.icon)) {
            icon.classList.add('mm-notice-group-icon-embedded');
            icon.style.setProperty('--mm-notice-source-icon', `url("${data.icon}")`);
        }
        return icon;
    }

    function customContent(entry, renderer) {
        if (typeof entry[renderer] !== 'function') return null;
        try {
            const content = entry[renderer](entry, doc);
            if (!content || ![1, 3, 11].includes(content.nodeType) || content.isConnected) return null;
            const container = el('div', 'mm-notice-custom');
            const shadow = container.attachShadow({mode: 'open'});
            const rules = el('style', '', '*,*::before,*::after{box-sizing:border-box}');
            shadow.append(rules, content);
            return container;
        } catch {
            return null;
        }
    }

    function defaultCompact(entry, temporary) {
        const content = el('div', 'mm-notice-summary');
        const symbol = el('span', `mm-notice-symbol mm-notice-symbol-${temporary ? 'preview' : 'task'}`);
        symbol.setAttribute('aria-hidden', 'true');
        const title = el('span', 'mm-notice-summary-title', entryLabel(entry));
        content.append(symbol, title);
        if (temporary) {
            content.append(el('span', 'mm-notice-summary-meta', outcomeLabel(entry) || entry.sourceLabel));
        } else if (entry.status === 'running') {
            const progressLabel = entry.progress === null ? '进行中' : `${Math.round(entry.progress * 100)}%`;
            content.append(el('span', 'mm-notice-summary-meta', progressLabel));
            if (entry.progress !== null) {
                const track = el('span', 'mm-notice-meter');
                const fill = el('span', 'mm-notice-meter-fill');
                fill.style.width = `${entry.progress * 100}%`;
                track.append(fill);
                content.append(track);
            }
        } else {
            const statusLabel = outcomeLabel(entry);
            if (statusLabel) content.append(el('span', 'mm-notice-summary-meta', statusLabel));
        }
        return content;
    }

    function presetReading(row) {
        return row.querySelector('.mm-notice-compact-content > .mm-notice-custom')?.shadowRoot
            ?.querySelector('.mm-reply-reading[data-progress]');
    }

    function makeCompact(entry, temporary = false) {
        const row = el('div', `mm-notice-compact${temporary ? ' mm-notice-preview-row' : ''}`);
        row.toggleAttribute('data-preset-task', !temporary && entry.sourceId === presetNotificationSourceId);
        const body = el('div', 'mm-notice-compact-content');
        body.setAttribute('inert', '');
        const activate = button('mm-notice-hit', '', entryLabel(entry), () => openFrom(entry, activate));
        activate.setAttribute('aria-controls', panel.id);
        row.append(body, activate);
        const refresh = (next, previous) => {
            if (!temporary && next.status === 'running' && next.progress !== null) {
                activate.setAttribute('aria-label', `${entryLabel(next)}，${Math.round(next.progress * 100)}%`);
            } else {
                activate.setAttribute('aria-label', entryLabel(next));
            }
            const outcome = temporary && outcomeLabel(next);
            if (outcome) activate.setAttribute('aria-description', outcome);
            else activate.removeAttribute('aria-description');
            setAccent(row, next.accent);
            // The bundled preset keeps a live reading and updates it in place for this task.
            const hasPresetReading = !temporary && next.sourceId === presetNotificationSourceId &&
                next.key === previous?.key && next.renderCompact && presetReading(row);
            if (!hasPresetReading)
                body.replaceChildren(customContent(next, temporary ? 'renderPreview' : 'renderCompact') ?? defaultCompact(next, temporary));
        };
        refresh(entry);
        return {node: row, activate, refresh, entry};
    }

    function stampTime(entry) {
        const delta = Math.max(0, Date.now() - entry.timestamp);
        const text = delta < 60000 ? '刚刚'
            : delta < 3600000 ? relativeTime.format(-Math.floor(delta / 60000), 'minute')
                : delta < 86400000 ? relativeTime.format(-Math.floor(delta / 3600000), 'hour')
                    : relativeTime.format(-Math.floor(delta / 86400000), 'day');
        const time = el('time', 'mm-notice-time', text);
        time.dateTime = new Date(entry.timestamp).toISOString();
        return time;
    }

    function defaultExpanded(entry) {
        const body = el('div', 'mm-notice-default');
        if (entry.title) body.append(el('strong', 'mm-notice-entry-title', entry.title));
        if (entry.detail) body.append(el('p', 'mm-notice-detail', entry.detail));
        if (entry.actions?.length) {
            const actions = el('div', 'mm-notice-actions');
            for (const action of entry.actions) {
                actions.append(button('mm-notice-action', action.label, '', () => {
                    Promise.resolve().then(() => action.run()).catch(() => {});
                }));
            }
            body.append(actions);
        }
        return body;
    }

    function replaceExpandedContent(content, next) {
        const outerFocus = doc.activeElement;
        const hadFocus = !hubForeground && content.contains(outerFocus);
        const previousRoot = outerFocus?.shadowRoot ?? content;
        const focused = previousRoot.activeElement ?? outerFocus;
        const selector = 'button, a[href], input, select, textarea, [tabindex]';
        const index = hadFocus ? [...previousRoot.querySelectorAll(selector)].indexOf(focused) : -1;
        content.replaceChildren(next);
        if (!hadFocus) return;
        const nextRoot = next.shadowRoot ?? content;
        const byId = focused?.id && nextRoot.querySelector(`#${win.CSS.escape(focused.id)}`);
        const replacement = byId || nextRoot.querySelectorAll(selector)[index] || content.closest('article');
        replacement?.focus({preventScroll: true});
    }

    function makeExpanded(entry, isNative = false) {
        const row = el('article', `mm-notice-entry${isNative ? ' mm-notice-native-row' : ''}`);
        row.tabIndex = -1;
        const slide = el('div', 'mm-notice-entry-surface');
        const content = el('div', 'mm-notice-entry-content');
        slide.append(content);
        row.append(slide);
        const temporary = entry.kind === 'temporary';
        if (temporary) {
            row.classList.add('mm-notice-temporary');
            const dot = el('span', 'mm-notice-unread-dot');
            dot.setAttribute('aria-hidden', 'true');
            slide.prepend(dot);
            slide.append(stampTime(entry), button('mm-notice-dismiss', '×', `清除${entryLabel(entry)}`, () => center.dismiss(entry.key)));
            temporarySlides.set(row, {slide, key: entry.key, sourceId: entry.sourceId});
        }
        const refresh = (next, previous) => {
            row.setAttribute('aria-label', `${entryLabel(next)}${next.unread ? '，未读' : ''}`);
            row.toggleAttribute('data-unread', Boolean(next.unread));
            if (!previous || next.title !== previous.title || next.detail !== previous.detail || next.actions !== previous.actions ||
                next.progress !== previous.progress || next.status !== previous.status || next.renderExpanded !== previous.renderExpanded) {
                const nextContent = customContent(next, 'renderExpanded') ?? defaultExpanded(next);
                replaceExpandedContent(content, nextContent);
            }
        };
        refresh(entry);
        return {node: row, entry, refresh};
    }

    function syncRows(list, records, entries, makeRow, beforeRemove) {
        const keys = new Set(entries.map(entry => entry.key));
        for (const [key, record] of records) {
            if (keys.has(key)) continue;
            beforeRemove?.(record);
            record.node.remove();
            records.delete(key);
        }
        entries.forEach((entry, index) => {
            let record = records.get(entry.key);
            if (!record) {
                record = makeRow(entry);
                records.set(entry.key, record);
            } else if (record.entry !== entry) {
                const previous = record.entry;
                record.entry = entry;
                record.refresh(entry, previous);
            }
            const neighbor = list.children[index];
            if (neighbor !== record.node) list.insertBefore(record.node, neighbor ?? null);
        });
    }

    function removeFocusedEntry(record, fallback) {
        if (!hubForeground && record.node.contains(doc.activeElement)) fallback.focus({preventScroll: true});
    }

    function syncExpanded(snapshot) {
        const wanted = new Set(snapshot.groups.map(group => group.id));
        for (const [key, group] of groupRecords) {
            if (wanted.has(key)) continue;
            removeFocusedEntry(group, panel);
            group.node.remove();
            groupRecords.delete(key);
        }
        visibleEntries.clear();
        snapshot.groups.forEach((data, index) => {
            let group = groupRecords.get(data.id);
            if (!group) {
                const node = el('section', 'mm-notice-group');
                const heading = el('h4', 'mm-notice-group-title');
                heading.append(sourceIcon(data), el('span', '', data.label));
                const list = el('div', 'mm-notice-group-list');
                node.setAttribute('aria-label', data.label);
                node.tabIndex = -1;
                node.append(heading, list);
                group = {id:data.id, node, list, records: new Map()};
                groupRecords.set(data.id, group);
            }
            setAccent(group.node, data.accent);
            const neighbor = apps.list.children[index];
            if (neighbor !== group.node) apps.list.insertBefore(group.node, neighbor ?? null);
            syncRows(group.list, group.records, data.entries, entry => makeExpanded(entry),
                record => removeFocusedEntry(record, group.node));
            for (const [key, record] of group.records) visibleEntries.set(key, {node: record.node, scroll: apps.scroll, group});
        });
        syncRows(native.list, nativeRecords, snapshot.native, entry => makeExpanded(entry, true),
            record => removeFocusedEntry(record, native.scroll));
        for (const [key, record] of nativeRecords) visibleEntries.set(key, {node: record.node, scroll: native.scroll});
        apps.empty.hidden = snapshot.groups.length > 0;
        native.empty.hidden = snapshot.native.length > 0;
    }

    let expandedUpdate;
    let deferredActionFocus;
    function rememberExpandedUpdate(snapshot, retiredSourceId) {
        const navigating = snapshot.target && snapshot.target.sequence !== lastFocusedTarget;
        if (!snapshot.expanded || mode !== 'expanded' || hubForeground || navigating || retiredSourceId) {
            expandedUpdate = deferredActionFocus = undefined;
            return;
        }
        if (!expandedUpdate) {
            const focused = doc.activeElement;
            const actionId = focused?.shadowRoot?.activeElement?.id;
            const group = actionId && [...groupRecords].find(([, entry]) => entry.node.contains(focused));
            const action = group ? {groupId: group[0], id: actionId}
                : deferredActionFocus?.holder === focused ? deferredActionFocus.action : undefined;
            // A source can replace its status with a task in successive synchronous emissions.
            const update = {
                action, positions: [panel, apps.scroll, native.scroll].map(node => [node, node.scrollTop, node.scrollLeft]),
            };
            expandedUpdate = update;
            win.queueMicrotask(() => { if (expandedUpdate === update) expandedUpdate = undefined; });
        }
        return expandedUpdate;
    }
    function syncExpandedInPlace(snapshot, update) {
        syncExpanded(snapshot);
        if (!update) return;
        const {action, positions} = update;
        const group = action && groupRecords.get(action.groupId)?.node;
        const replacement = group && [...group.querySelectorAll('.mm-notice-custom')]
            .map(node => node.shadowRoot?.getElementById(action.id))
            .find(node => node && !node.matches(':disabled'));
        replacement?.focus({preventScroll: true});
        deferredActionFocus = action && !replacement ? {action, holder: doc.activeElement} : undefined;
        for (const [node, top, left] of positions) {
            node.scrollTop = top;
            node.scrollLeft = left;
        }
    }

    function compactTrigger() {
        return progressRecords.values().next().value?.activate ?? (!overflow.hidden ? overflow : null) ??
            (!preview.hidden ? previewRecord?.activate : null) ?? idle;
    }

    function syncCompact() {
        const available = root.clientWidth ? layers.clientHeight : Infinity;
        const hasPreview = (mode === 'preview' || pinnedPreview) && available >= compactPreviewHeight;
        const space = available - (hasPreview ? compactPreviewHeight : 0);
        let count = Math.min(2, compactTasks.length, Math.floor(space / compactTaskHeight));
        const needsOverflow = compactTasks.length > count && space >= compactOverflowHeight;
        if (needsOverflow) count = Math.min(count, Math.floor((space - compactOverflowHeight) / compactTaskHeight));
        const hidden = compactTasks.slice(count);
        syncRows(progressList, progressRecords, compactTasks.slice(0, count), entry => makeCompact(entry));
        overflow.hidden = !needsOverflow;
        if (needsOverflow) {
            const label = `另有 ${hidden.length} 项${hidden.every(entry => entry.status === 'running') ? '进行中' : '任务'}`;
            overflowLabel.textContent = label;
            overflow.setAttribute('aria-label', `${label}，展开通知中心`);
        }
        progressViewport.hidden = !count && !needsOverflow;
        preview.hidden = !hasPreview;
        compactAnchor = laneMode(mode) === 'compact' && progressViewport.hidden && preview.hidden;
        root.toggleAttribute('data-compact-anchor', compactAnchor);
    }

    function applyBadge(node, value) {
        node.hidden = value <= 0;
        node.textContent = value > 99 ? '99+' : String(value);
        node.setAttribute('aria-label', `${value} 条未读通知`);
    }

    function announce(key, sourceId, message) {
        if (hubForeground) return;
        announcementKey = key;
        announcementSourceId = sourceId;
        announcement.textContent = message;
    }

    function focusDestination(snapshot, entering) {
        const target = snapshot.target;
        if (hubForeground) {
            if (target) lastFocusedTarget = target.sequence;
            return;
        }
        if (!target || target.sequence === lastFocusedTarget) {
            if (entering && returnTrigger?.element === overflow) {
                apps.scroll.focus({preventScroll: true});
            } else if (entering && !panel.contains(doc.activeElement)) {
                panel.focus({preventScroll: true});
            }
            return;
        }
        lastFocusedTarget = target.sequence;
        const fallback = groupRecords.get(target.sourceId ?? returnTrigger?.sourceId)?.node;
        const record = visibleEntries.get(target.key) ?? (fallback && {node: fallback, scroll: apps.scroll});
        if (!record) {
            panel.focus({preventScroll: true});
            return;
        }
        const bounds = record.node.getBoundingClientRect();
        const viewport = record.scroll.getBoundingClientRect();
        if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
            record.scroll.scrollTop += bounds.top - viewport.top - 4;
        }
        // This also accounts for the short-screen panel itself scrolling.
        record.node.focus({preventScroll: true});
        if (panel.scrollHeight > panel.clientHeight) {
            const pane = panel.getBoundingClientRect();
            if (bounds.top < pane.top + header.offsetHeight || bounds.bottom > pane.bottom) {
                panel.scrollTop += bounds.top - pane.top - header.offsetHeight - 3;
            }
        }
        announce(target.key, target.sourceId, `已定位到${record.node.getAttribute('aria-label') || '通知'}`);
        root.querySelector('[data-located]')?.removeAttribute('data-located');
        record.node.dataset.located = '';
        win.clearTimeout(focusTimer);
        focusSourceId = target.sourceId;
        focusTimer = win.setTimeout(() => {
            focusSourceId = undefined;
            record.node.removeAttribute('data-located');
        }, 800);
    }

    function returnFocus() {
        const trigger = returnTrigger?.element;
        if (!hubForeground && !skipReturnFocus) {
            const fallback = currentLane() === 'idle' ? idle : progressRecords.get(returnTrigger?.key)?.activate ?? compactTrigger();
            const target = trigger?.isConnected && !trigger.closest('[inert],[hidden]') ? trigger : fallback;
            target?.focus({preventScroll: true});
        }
        returnTrigger = null;
    }

    function showLane(visibleLane) {
        shownMode = visibleLane;
        for (const [name, lane] of Object.entries(lanes)) {
            const measureCompact = name === 'compact' && mode === 'expanded';
            lane.hidden = name !== visibleLane && !measureCompact;
            lane.toggleAttribute('data-measuring', measureCompact);
            lane.toggleAttribute('inert', name !== currentLane());
        }
        idle.hidden = currentLane() !== 'idle';
        idle.setAttribute('aria-expanded', String(mode === 'expanded'));
    }

    function paint(frame, moving) {
        const form = range(frame.form);
        const width = Math.max(notificationIdleSize.width, frame.width);
        const height = Math.max(notificationIdleSize.height, frame.height);
        if (moving || paintedWidth !== rootWidth || painted.form !== form || painted.width !== width || painted.height !== height) {
            path.setAttribute('d', notificationOutline(form, width, height, rootWidth / 2));
            paintedWidth = rootWidth;
        }
        painted = {...frame};
        root.toggleAttribute('data-moving', moving);
        // The plate and all contents share the same shell boundary during
        // morphing. In steady state its CSS border takes over at the exact
        // rounded endpoint, with no SVG clipping on the interactive list.
        if (moving) {
            layers.style.clipPath = `url(#${id}-clip)`;
            outline.style.strokeOpacity = String(Math.min(1, form * 4) * (.19 + .35 * Math.sin(Math.PI * form)));
            outline.style.stroke = `rgb(${Math.round(94 + 88 * form)} ${Math.round(66 + 83 * form)} ${Math.round(88 + 167 * form)})`;
        } else {
            layers.style.removeProperty('clip-path');
            steady.style.width = `${width}px`;
            steady.style.height = `${height}px`;
            if (currentLane() === 'idle' && shownMode !== 'idle') showLane('idle');
            if (pendingBadge) {
                pendingBadge = false;
                refreshBadge();
            }
        }
        // A single sprite is anchored over the same origin for the whole
        // transition. Its pixels are a texture inside the deforming surface.
        const texture = range(1 - form / .49);
        const textureWidth = Math.min(2.34, width / notificationIdleSize.width);
        const textureHeight = Math.min(1.45, height / notificationIdleSize.height);
        sprite.style.opacity = String(texture);
        sprite.style.transform = `translateX(-50%) translateY(${form * 3}px) scale(${textureWidth}, ${textureHeight})`;
        sprite.style.filter = form > 0 && texture > 0 ? `brightness(${1 - form * .35})` : '';
        const lane = lanes[shownMode];
        if (lane) {
            lane.style.opacity = String(range((form - .48) / .38));
            lane.style.transform = `translateX(-50%) translateY(${4 * range((.88 - form) / .4)}px)`;
        }
    }

    function refreshBadge() {
        if (!pendingBadge) shownUnread = unread;
        applyBadge(panelBadge, unread);
        applyBadge(badge, shownUnread);
        idle.setAttribute('aria-label', shownUnread ? `打开通知中心，${shownUnread} 条未读` : '打开通知中心');
        markAll.disabled = unread <= 0;
    }

    let rootWidth = root.clientWidth || 400;
    const canAnimate = typeof win.requestAnimationFrame === 'function';
    const motion = createNotificationMotion({
        requestFrame: callback => win.requestAnimationFrame(callback),
        cancelFrame: frame => win.cancelAnimationFrame(frame),
        initial: notificationIdleSize,
        reduced: !canAnimate || media?.matches,
        paint,
    });

    function viewDestination() {
        const lane = lanes[currentLane()];
        if (!lane) return notificationIdleSize;
        const {width, height} = lane.getBoundingClientRect();
        return {form: 1, width: width || rootWidth, height: height || 44};
    }

    function clearTaskDeparture(key) {
        const departure = taskDepartures.get(key);
        if (!departure) return;
        taskDepartures.delete(key);
        departure.node.remove();
        departure.animation.cancel();
    }

    function clearTaskMotion() {
        if (!taskMotion) return;
        const {animations, body} = taskMotion;
        taskMotion = undefined;
        root.removeAttribute('data-task-moving');
        root.removeAttribute('data-task-idle');
        root.removeAttribute('data-moving');
        body?.remove();
        for (const animation of animations) animation.cancel();
    }

    function clearTaskDepartures() {
        for (const key of taskDepartures.keys()) clearTaskDeparture(key);
    }

    function visualPosition(node) {
        const bounds = node.getBoundingClientRect();
        const {opacity, borderBottomColor} = win.getComputedStyle(node);
        return {bounds, opacity: Number(opacity), borderBottomColor};
    }

    function captureTaskRemoval(key) {
        const record = progressRecords.get(key);
        if (!record || media?.matches || hubForeground || progress.hidden ||
            progress.hasAttribute('inert') || progressViewport.hidden || typeof record.node.animate !== 'function') return;
        const row = visualPosition(record.node);
        const laneOpacity = Number(win.getComputedStyle(progress).opacity);
        const spriteClip = painted.form < 1 && !taskMotion;
        if (!row.bounds.width || !row.bounds.height || laneOpacity === 0 ||
            (spriteClip && row.bounds.top >= root.getBoundingClientRect().top + painted.height)) return;

        const nodes = [...progressList.children];
        if (!preview.hidden && previewRecord) nodes.push(previewRecord.node);
        if (!overflow.hidden) nodes.push(overflow);
        const positions = new Map(nodes.map(node => [node, visualPosition(node)]));
        const shell = steady.getBoundingClientRect();
        const radius = win.getComputedStyle(steady).borderTopLeftRadius;
        const movedFocus = record.node.contains(doc.activeElement);
        const failed = record.entry.sourceId === presetNotificationSourceId && presetReading(record.node)?.hasAttribute('data-failed');
        const start = spriteClip
            ? {width: painted.width, height: painted.height, radius}
            : {width: shell.width, height: shell.height, radius};

        clearTaskMotion();
        record.activate.remove();
        progressRecords.delete(key);
        if (typeof departureLayer.moveBefore === 'function') departureLayer.moveBefore(record.node, null);
        else departureLayer.append(record.node);
        return {record, row, positions, start, movedFocus, laneOpacity, failed};
    }

    function playTaskDeparture(key, node, position, keyframes, timing, sourceId) {
        clearTaskDeparture(key);
        const origin = root.getBoundingClientRect();
        const {bounds, opacity, borderBottomColor} = position;
        Object.assign(node.style, {
            left: `${bounds.left - origin.left}px`,
            top: `${bounds.top - origin.top}px`,
            width: `${bounds.width}px`,
            height: `${bounds.height}px`,
            opacity: String(opacity),
            borderBottomColor,
        });
        if (node.parentNode !== departureLayer) departureLayer.append(node);
        const animation = node.animate(keyframes, {...timing, fill: 'both'});
        taskDepartures.set(key, {sourceId, node, animation});
        animation.onfinish = () => {
            if (taskDepartures.get(key)?.animation === animation) clearTaskDeparture(key);
        };
    }

    function animateTaskRemoval(removal, key) {
        const {record, row, positions, start, laneOpacity, movedFocus} = removal;
        const target = viewDestination();
        const toIdle = mode === 'idle';
        const opacity = row.opacity * laneOpacity;
        const rowFrames = toIdle
            ? [{transform: 'scale(1)'}, {transform: 'scale(0)'}]
            : [{opacity, transform: 'scale(1)'}, {opacity: 0, transform: 'scale(.98)'}];
        const rowTiming = toIdle
            ? {id: 'hub-last-row-exit', duration: 175, easing: 'cubic-bezier(.2, .9, .3, 1)'}
            : {id: 'hub-row-exit', duration: compactExitMs, easing: compactExitEase};
        if (opacity > 0) {
            playTaskDeparture(key, record.node, {...row, opacity}, rowFrames, rowTiming, record.entry.sourceId);
        } else {
            record.node.remove();
        }
        if (overflow.hidden && positions.has(overflow)) {
            const oldOverflow = positions.get(overflow);
            const ghost = overflow.cloneNode(true);
            ghost.hidden = false;
            playTaskDeparture(overflow, ghost, oldOverflow, [{opacity: oldOverflow.opacity}, {opacity: 0}],
                {id: 'hub-more-exit', duration: 180, easing: compactExitEase});
        }
        if (!toIdle && !target.form) {
            motion.setTarget(target);
            return false;
        }

        motion.jumpTo(target);
        const animations = [];
        let finalAnimation;
        let endTime = 0;
        const animate = (node, keyframes, id, duration, easing, delay = 0) => {
            const animation = node.animate(keyframes, {id, duration, easing, delay, fill: 'both'});
            animations.push(animation);
            if (duration + delay >= endTime) {
                endTime = duration + delay;
                finalAnimation = animation;
            }
        };
        let body;
        if (toIdle) {
            root.setAttribute('data-task-idle', '');
            body = el('div', 'mm-notice-morph-body');
            body.setAttribute('aria-hidden', 'true');
            steady.append(body);
        }
        root.setAttribute('data-task-moving', '');
        root.setAttribute('data-moving', '');
        const targetRadius = toIdle ? '17px' : win.getComputedStyle(steady).borderTopLeftRadius;
        animate(steady, [
            {width: `${start.width}px`, height: `${start.height}px`, borderRadius: start.radius},
            {width: `${target.width}px`, height: `${target.height}px`, borderRadius: targetRadius},
        ], toIdle ? 'hub-shell-collapse' : 'hub-shell-resize', toIdle ? 290 : 220,
        toIdle ? 'cubic-bezier(.22, 1, .36, 1)' : compactShiftEase, toIdle ? 30 : compactExitMs);

        if (toIdle) {
            animate(body, [{transform: 'scale(1)'}, {transform: 'scale(0)'}],
                'hub-morph-body-tuck', 150, compactExitEase, 280);
            animate(sprite, [
                {clipPath: 'circle(0% at 50% 52%)', transform: 'translateX(-50%) scale(.58)', offset: 0},
                {clipPath: 'circle(76% at 50% 52%)', transform: 'translateX(-50%) scale(1.05)', offset: .72},
                {clipPath: 'circle(76% at 50% 52%)', transform: 'translateX(-50%) scale(1)', offset: 1},
            ], 'hub-idle-enter', 280, compactEnterEase, 200);
        } else {
            // The outgoing slot still exists visually until the shell and live
            // rows resize together. Clip the translated rows to that shell.
            animate(progress, [
                {clipPath: `inset(0 0 ${target.height - start.height}px round ${start.radius})`},
                {clipPath: `inset(0 0 0 round ${targetRadius})`},
            ], 'hub-progress-clip', 220, compactShiftEase, compactExitMs);
            const liveRows = [...progressList.children];
            if (!preview.hidden && previewRecord) liveRows.push(previewRecord.node);
            let shifting = false;
            for (const node of liveRows) {
                const previous = positions.get(node);
                const top = node.getBoundingClientRect().top;
                if (previous) {
                    const delta = previous.bounds.top - top;
                    if (Math.abs(delta) < .5 && previous.opacity === 1) continue;
                    shifting ||= Math.abs(delta) >= .5;
                    animate(node, [
                        {transform: `translateY(${delta}px)`, opacity: previous.opacity},
                        {transform: 'translateY(0)', opacity: 1},
                    ], 'hub-row-shift', 220, compactShiftEase, compactExitMs);
                } else if (node !== previewRecord?.node) {
                    animate(node, [
                        {transform: 'translateY(14px)', opacity: 0, visibility: 'hidden'},
                        {transform: 'translateY(0)', opacity: 1, visibility: 'visible'},
                    ], 'hub-row-enter', 200, compactEnterEase, shifting ? 300 : compactExitMs);
                } else if (top < row.bounds.bottom && top + compactPreviewHeight > row.bounds.top) {
                    animate(node, [{opacity: 0}, {opacity: 1}], 'hub-preview-enter', 150, compactEnterEase, 150);
                }
            }
        }
        taskMotion = {target, animations, body, sourceId: record.entry.sourceId, focusIdle: toIdle && movedFocus, failed: removal.failed};
        finalAnimation.onfinish = () => {
            if (!taskMotion?.animations.includes(finalAnimation)) return;
            const focusIdle = taskMotion.focusIdle;
            clearTaskMotion();
            if (toIdle || removal.failed) measure();
            if (focusIdle && !hubForeground && doc.activeElement === doc.body) idle.focus({preventScroll: true});
        };
        return toIdle;
    }

    let watchedToastStack;
    let watchedPresetReadings = [];
    let toastFrame;
    let toastOffset = 0;
    function scheduleToastMeasure() {
        if (!canAnimate) {measure(); return;}
        if (toastFrame !== undefined) return;
        toastFrame = win.requestAnimationFrame(() => {
            toastFrame = undefined;
            measure();
        });
    }
    const toastObserver = typeof win.MutationObserver === 'function' ? new win.MutationObserver(scheduleToastMeasure) : null;
    const presetFailureObserver = typeof win.MutationObserver === 'function' ? new win.MutationObserver(scheduleToastMeasure) : null;

    function failureToastAnchor() {
        const readings = [];
        let anchor;
        if (!hubForeground && laneMode(mode) === 'compact' && !progressViewport.hidden) {
            for (const record of progressRecords.values()) {
                if (record.entry.sourceId !== presetNotificationSourceId) continue;
                const reading = presetReading(record.node);
                if (!reading) continue;
                readings.push(reading);
                if (reading.hasAttribute('data-failed')) anchor ??= record.activate;
            }
        }
        // The preset sets the terminal marker after its normal task update.
        if (readings.length !== watchedPresetReadings.length ||
            readings.some((reading, index) => reading !== watchedPresetReadings[index])) {
            presetFailureObserver?.disconnect();
            for (const reading of readings) {
                presetFailureObserver?.observe(reading, {attributes: true, attributeFilter: ['data-failed']});
            }
            watchedPresetReadings = readings;
        }
        return anchor;
    }

    function setToastOffset(offset) {
        if (offset === toastOffset) return;
        toastOffset = offset;
        if (offset) root.style.setProperty('--mm-notice-toast-offset', `${offset}px`);
        else root.style.removeProperty('--mm-notice-toast-offset');
    }

    function lowerPresetNotice() {
        presetPopoverLane = undefined;
        if (!root.hasAttribute('popover')) return;
        if (root.matches(':popover-open')) root.hidePopover();
        root.removeAttribute('popover');
    }

    function placeManagedNotice(active) {
        // Safari's fixed Tavern body has its own stacking context. The managed
        // Preset panel and the Hub shell are its siblings under the document root.
        const layer = active ? sharedGeometry : parent;
        if (root.parentNode === layer) return;
        if (typeof layer.moveBefore === 'function') {
            layer.moveBefore(root, null);
            return;
        }
        let focused = root.contains(doc.activeElement) ? doc.activeElement : null;
        while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
        layer.append(root);
        if (focused && !hubForeground && !safetyDialogOpen()) focused.focus({preventScroll: true});
    }

    function syncPresetLayer(reorder = false, closing = false) {
        const companion = !hubForeground && (presetSurface || nativePresetSurface);
        const expanded = companion && mode === 'expanded';
        const compact = companion && !expanded && !compactAnchor && (mode !== 'idle' || closing || !!taskMotion?.body);
        root.toggleAttribute('data-preset-layer', expanded);
        root.toggleAttribute('data-preset-compact-layer', compact);
        const needsPopover = (expanded || compact) && nativePresetSurface && typeof root.showPopover === 'function';
        if (!needsPopover) lowerPresetNotice();
        placeManagedNotice((expanded || compact) && presetSurface && !nativePresetSurface);
        if (!needsPopover) return;
        // Native safety dialogs retain their actual browser top-layer ordering.
        if (safetyDialogOpen() || doc.querySelector('dialog.mm-reply-comparison[open]')) return;
        const lane = expanded ? 'expanded' : 'compact';
        if (!reorder && presetPopoverLane === lane && root.matches(':popover-open')) return;
        let focused = root.contains(doc.activeElement) ? doc.activeElement : null;
        while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
        lowerPresetNotice();
        root.setAttribute('popover', 'manual');
        try {
            root.showPopover();
            presetPopoverLane = lane;
            if (compact) doc.dispatchEvent(new win.Event('miemie:preset-above-compact-notice'));
        }
        catch { root.removeAttribute('popover'); }
        if (focused?.isConnected && !focused.closest('[hidden],[inert]')) focused.focus({preventScroll: true});
    }

    function updateNativePresetLayer() {
        if (typeof root.showPopover !== 'function') return;
        const next = !!doc.querySelector('[data-miemie-window-shield]:popover-open');
        nativePresetSurface = next;
        measure(true);
    }

    function publishCompactBounds() {
        const height = mode === 'idle' || progress.hidden ? 0 : progress.getBoundingClientRect().height;
        // The laid-out compact lane keeps its own height while the shell morphs or is expanded.
        const bottom = height ? root.getBoundingClientRect().top + height + pinnedToastOffset : 0;
        if (bottom === compactBottom && sharedGeometry.dataset.mmNotifOwner === 'hub') return;
        compactBottom = bottom;
        sharedGeometry.dataset.mmNotifOwner = 'hub';
        sharedGeometry.style.setProperty('--mm-notif-active', bottom ? '1' : '0');
        sharedGeometry.style.setProperty('--mm-notif-bottom', `${bottom}px`);
        onCompactBounds?.(bottom);
    }

    function nativeToastClearance(cards, anchors) {
        let offset = 0;
        for (const {node, bounds} of cards) {
            const style = win.getComputedStyle(node);
            if (style.visibility !== 'visible' || style.pointerEvents === 'none' || Number(style.opacity) === 0) continue;
            // Check lower rows first. Moving a lower row past this card may
            // bring a higher row into it, and both share the same offset.
            for (const hit of anchors) {
                const baseTop = hit.top - toastOffset;
                const baseBottom = hit.bottom - toastOffset;
                const left = Math.max(hit.left, bounds.left), right = Math.min(hit.right, bounds.right);
                const top = Math.max(baseTop + offset, bounds.top), bottom = Math.min(baseBottom + offset, bounds.bottom);
                if (right <= left || bottom <= top) continue;
                const target = doc.elementFromPoint?.((left + right) / 2, (top + bottom) / 2);
                if (target && !node.contains(target)) continue;
                offset = Math.ceil(bounds.bottom + 8 - baseTop);
            }
        }
        return offset;
    }

    function avoidNativeToasts(keepFailureOffset) {
        const failure = failureToastAnchor();
        const previewAnchor = mode === 'preview' ? previewRecord?.activate : null;
        if (!hubForeground && !failure && !previewAnchor && (keepFailureOffset || taskMotion?.failed)) return;
        if ((!failure && !previewAnchor) || hubForeground) {
            if (watchedToastStack !== undefined) toastObserver?.disconnect();
            watchedToastStack = undefined;
            setToastOffset(0);
            return;
        }
        const stack = doc.querySelector('#toast-container.toast-top-center');
        if (stack !== watchedToastStack) {
            watchedToastStack = stack;
            toastObserver?.disconnect();
            // Toastr creates/removes its container directly on the host body.
            toastObserver?.observe(parent, {childList: true});
            if (stack) toastObserver?.observe(stack, {childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden']});
        }
        if (!stack) {setToastOffset(0); return;}
        const viewport = win.visualViewport;
        const viewportBottom = viewport ? viewport.offsetTop + viewport.height : win.innerHeight;
        const cards = [...stack.children].filter(node => node.classList.contains('toast')).map(node => ({node, bounds: node.getBoundingClientRect()}));
        cards.sort((a, b) => a.bounds.top - b.bounds.top);
        const previewHit = previewAnchor?.getBoundingClientRect();
        const previewBounds = previewHit?.width && previewHit.height ? [previewHit] : [];
        const failureHit = failure?.getBoundingClientRect();
        if (failureHit?.width && failureHit.height) {
            const offset = nativeToastClearance(cards, [...previewBounds, failureHit]);
            // Keep all current compact slots within the existing available
            // space so offsetting cannot hide the row that asked for it.
            const compactBottom = progress.getBoundingClientRect().bottom - toastOffset;
            const spaceBottom = root.getBoundingClientRect().top + layers.clientHeight;
            if (compactBottom + offset <= Math.min(viewportBottom, spaceBottom)) {
                setToastOffset(offset);
                return;
            }
        }
        const offset = nativeToastClearance(cards, previewBounds);
        setToastOffset(previewBounds.length && previewHit.bottom - toastOffset + offset <= viewportBottom ? offset : 0);
    }

    function measure(reorder = false, departure = null) {
        if (disposed) return;
        const compact = laneMode(mode) === 'compact';
        const focused = doc.activeElement;
        const hadCompactFocus = compact && !hubForeground && (progress.contains(focused) || focused === idle);
        if (compact || mode === 'expanded') {
            syncCompact();
            if (compact && shownMode !== currentLane()) showLane(currentLane());
        }
        const previousOffset = toastOffset;
        avoidNativeToasts(departure?.failed);
        if (compact && previousOffset !== toastOffset) {
            syncCompact();
            if (shownMode !== currentLane()) showLane(currentLane());
        }
        if (hadCompactFocus && (!focused.isConnected || focused.closest('[hidden],[inert]'))) {
            compactTrigger().focus({preventScroll: true});
        }
        syncPresetLayer(reorder === true, Boolean(departure) && mode === 'idle');
        publishCompactBounds();
        rootWidth = root.clientWidth || 400;
        if (departure) return;
        const target = viewDestination();
        if (taskMotion) {
            const previous = taskMotion.target;
            if (target.form === previous.form && target.width === previous.width && target.height === previous.height) return;
            const {width, height} = steady.getBoundingClientRect();
            const form = taskMotion.body && target.form
                ? range((width - notificationIdleSize.width) / (target.width - notificationIdleSize.width || 1))
                : previous.form;
            clearTaskMotion();
            motion.jumpTo({form, width, height});
        }
        motion.setTarget(target);
    }

    function setHubForeground(active, companion = false) {
        if (disposed || (hubForeground === Boolean(active) && presetSurface === companion)) return;
        presetSurface = companion;
        hubForeground = Boolean(active);
        if (hubForeground) {
            clearTaskMotion();
            clearTaskDepartures();
            // Leave the view in the tavern stacking context and yield focus to the Hub entry.
            let focused = doc.activeElement;
            if (root.contains(focused)) {
                while (focused.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
                focused.blur();
            }
            if (swipe) {
                const {row, pointerId} = swipe;
                endSwipe({pointerId, type: 'pointercancel'});
                if (row.hasPointerCapture?.(pointerId)) row.releasePointerCapture(pointerId);
            }
            clearAnnouncement();
            ownsEscapePress = false;
        }
        root.toggleAttribute('inert', hubForeground);
        if (hubForeground) root.setAttribute('aria-hidden', 'true');
        else root.removeAttribute('aria-hidden');
        measure();
    }

    function clearAnnouncement() {
        announcement.textContent = '';
        announcementKey = announcementSourceId = undefined;
    }

    function clearPreview() {
        const lostFocus = preview.contains(doc.activeElement);
        preview.replaceChildren();
        preview.hidden = true;
        previewEntry = previewRecord = undefined;
        pinnedPreview = false;
        pinnedToastOffset = 0;
        return lostFocus;
    }

    function removeCompactTask(key) {
        const compact = progressRecords.get(key);
        const lostCompactFocus = compact?.node.contains(doc.activeElement);
        if (compact) {
            compact.node.remove();
            progressRecords.delete(key);
        }
        return lostCompactFocus;
    }

    function removeWithdrawnRows(key) {
        if (announcementKey === key) clearAnnouncement();
        if (swipe?.key === key) endSwipe({pointerId: swipe.pointerId, type: 'pointercancel'});
        const lostCompactFocus = removeCompactTask(key);
        const item = visibleEntries.get(key);
        if (item?.group) {
            const {group, node} = item;
            removeFocusedEntry(item, group.records.size > 1 ? group.node : apps.scroll);
            node.remove();
            group.records.delete(key);
            visibleEntries.delete(key);
            if (!group.records.size) {
                group.node.remove();
                groupRecords.delete(group.id);
            }
        }
        if (returnTrigger?.key === key) returnTrigger = null;
        return (previewEntry?.key === key && clearPreview()) || lostCompactFocus;
    }

    function removeSourceRows(sourceId) {
        // Hidden lanes normally keep their DOM for the closing animation.
        // A retired source must release its rows and author callbacks now.
        for (const [key, departure] of taskDepartures) {
            if (departure.sourceId === sourceId) clearTaskDeparture(key);
        }
        const finishesIdle = taskMotion?.sourceId === sourceId && taskMotion.focusIdle;
        const retiringRows = [...progressRecords.values(), previewRecord].filter(record => record?.entry.sourceId === sourceId);
        if (taskMotion && (taskMotion.sourceId === sourceId || taskMotion.animations.some(animation =>
            retiringRows.some(record => animation.effect.target === record.node)))) {
            clearTaskMotion();
        }
        const group = groupRecords.get(sourceId);
        if (group) {
            removeFocusedEntry(group, panel);
            for (const key of group.records.keys()) visibleEntries.delete(key);
            group.node.remove();
            groupRecords.delete(sourceId);
        }
        if (swipe?.sourceId === sourceId) swipe = null;
        if (temporarySlides.get(swipedRow)?.sourceId === sourceId) swipedRow = undefined;
        if (focusSourceId === sourceId) {
            win.clearTimeout(focusTimer);
            focusSourceId = undefined;
        }
        if (announcementSourceId === sourceId) clearAnnouncement();
        let lostCompactFocus = Boolean(finishesIdle);
        for (const [key, record] of progressRecords) {
            if (record.entry.sourceId !== sourceId) continue;
            lostCompactFocus ||= record.node.contains(doc.activeElement);
            record.node.remove();
            progressRecords.delete(key);
        }
        if (previewEntry?.sourceId === sourceId) lostCompactFocus = clearPreview() || lostCompactFocus;
        if (returnTrigger?.sourceId === sourceId) returnTrigger = null;
        return lostCompactFocus;
    }

    function render(snapshot, retiredSourceId, withdrawnKey, finishedTaskKey) {
        const expandedPosition = rememberExpandedUpdate(snapshot, retiredSourceId);
        const oldMode = mode;
        const nextMode = snapshot.expanded ? 'expanded' : snapshot.preview ? 'preview' : snapshot.tasks.length ? 'progress' : 'idle';
        const removedKey = withdrawnKey ?? finishedTaskKey;
        const removal = removedKey && !snapshot.expanded && captureTaskRemoval(removedKey);
        if (nextMode === 'expanded') {
            clearTaskMotion();
            clearTaskDepartures();
        }
        const lostCompactFocus = retiredSourceId ? removeSourceRows(retiredSourceId)
            : withdrawnKey ? removeWithdrawnRows(withdrawnKey) : finishedTaskKey && removeCompactTask(finishedTaskKey);
        mode = nextMode;
        if (mode !== 'expanded') {
            pinnedPreview = false;
            pinnedToastOffset = 0;
        } else if (oldMode === 'preview' && !preview.hidden) {
            pinnedPreview = true;
            pinnedToastOffset = toastOffset;
        }
        if (mode !== oldMode) root.dataset.mode = mode;
        pendingBadge ||= oldMode === 'preview' && nextMode !== 'preview' && nextMode !== 'expanded' && snapshot.unread > shownUnread;
        if (mode === 'expanded') pendingBadge = false;
        unread = snapshot.unread;
        refreshBadge();

        compactTasks = snapshot.tasks.filter(entry => entry.status === 'running')
            .concat(snapshot.tasks.filter(entry => entry.status !== 'running'));
        for (const entry of compactTasks) clearTaskDeparture(entry.key);
        if (laneMode(mode) === 'compact') {
            if (snapshot.preview && previewEntry !== snapshot.preview) {
                previewEntry = snapshot.preview;
                previewRecord = makeCompact(previewEntry, true);
                preview.replaceChildren(previewRecord.node);
                announce(previewEntry.key, previewEntry.sourceId,
                    [entryLabel(previewEntry), outcomeLabel(previewEntry)].filter(Boolean).join('，'));
            }
        } else {
            compactAnchor = false;
            root.removeAttribute('data-compact-anchor');
        }
        if (mode === 'expanded') syncExpandedInPlace(snapshot, expandedPosition);
        // Keep a closing lane visible under the shrinking clip until it has
        // faded. Its controls are already inert once the destination changes.
        showLane(mode === 'idle' && painted.form > 0 ? shownMode : currentLane());
        measure(false, removal);
        const hidingIdle = removal && animateTaskRemoval(removal, removedKey);
        if (mode === 'expanded') {
            const entering = oldMode !== 'expanded';
            if (entering && !snapshot.target) {
                panel.scrollTop = 0;
                apps.scroll.scrollTop = 0;
                native.scroll.scrollTop = 0;
            }
            focusDestination(snapshot, entering);
        }
        if (oldMode === 'expanded' && mode !== 'expanded') returnFocus();
        else if (!hubForeground && !hidingIdle && (lostCompactFocus || removal?.movedFocus)) {
            const next = currentLane() === 'idle' ? idle : mode === 'expanded' ? panel : compactTrigger();
            next?.focus({preventScroll: true});
        }
    }

    function updateViewport() {
        const viewport = win.visualViewport;
        if (viewport) {
            root.style.setProperty('--mm-notice-vh', `${viewport.height}px`);
            root.style.setProperty('--mm-notice-vv-top', `${viewport.offsetTop}px`);
            if (viewport.scale !== 1 || viewport.offsetLeft) {
                root.style.setProperty('--mm-notice-vw', `${viewport.width}px`);
                root.style.setProperty('--mm-notice-vv-left', `${viewport.offsetLeft + viewport.width / 2}px`);
            } else {
                root.style.removeProperty('--mm-notice-vw');
                root.style.removeProperty('--mm-notice-vv-left');
            }
        }
        measure();
    }

    listen(root, 'pointerdown', event => {
        if (hubForeground || !event.isPrimary || event.button !== 0) return;
        const row = event.target.closest?.('.mm-notice-temporary');
        const item = temporarySlides.get(row);
        if (item) swipe = {row, ...item, pointerId: event.pointerId, x: event.clientX, y: event.clientY, locked: false, offset: 0};
    });
    listen(root, 'pointermove', event => {
        if (!swipe || swipe.pointerId !== event.pointerId) return;
        const dx = event.clientX - swipe.x;
        const dy = event.clientY - swipe.y;
        if (!swipe.locked && dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            swipe.locked = true;
            swipe.row.dataset.swiping = '';
            swipe.row.setPointerCapture?.(event.pointerId);
        } else if (!swipe.locked && Math.abs(dy) > 12) {
            swipe = null;
            return;
        }
        if (swipe.locked) {
            swipe.offset = Math.max(-120, Math.min(0, dx));
            swipe.slide.style.transform = `translateX(${swipe.offset}px)`;
        }
    });
    function endSwipe(event) {
        if (!swipe || swipe.pointerId !== event.pointerId) return;
        const {row, slide, key, offset, locked} = swipe;
        swipe = null;
        row.removeAttribute('data-swiping');
        slide.style.removeProperty('transform');
        if (!locked) return;
        swipedRow = row;
        swipeEndedAt = now();
        if (offset <= -72 && event.type === 'pointerup') center.dismiss(key);
    }
    listen(root, 'pointerup', endSwipe);
    listen(root, 'pointercancel', endSwipe);
    listen(root, 'lostpointercapture', event => {
        // Touch starts with implicit capture on the original child. Its
        // release while capture moves to the row does not end the gesture.
        if (event.target === swipe?.row) endSwipe(event);
    });
    listen(root, 'click', event => {
        if (hubForeground || (event.detail && now() < swipeEndedAt + 220 && event.composedPath().includes(swipedRow))) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);
    listen(root, 'click', event => {
        const action = event.composedPath().map(node => noticeActions.get(node)).find(Boolean);
        action?.(event);
    });

    function onEscape(event) {
        if (event.key !== 'Escape') return;
        const defer = hubForeground || event.composedPath().some(node => node.matches?.('dialog[open],[aria-modal="true"]')) ||
            (doc.activeElement === doc.body && win.CSS?.supports('selector(:modal)') && !!doc.querySelector('dialog:modal'));
        if (!event.repeat) {
            ownsEscapePress = false;
            deferredEscapePress = defer;
        }
        if (defer || deferredEscapePress) return;
        if (!ownsEscapePress) {
            if (mode !== 'expanded' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!ownsEscapePress) {
            ownsEscapePress = true;
            center.close();
        }
    }

    const resize = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => measure()) : null;
    resize?.observe(root);
    resize?.observe(layers);
    Object.values(lanes).forEach(lane => resize?.observe(lane));
    const toolbar = doc.getElementById('top-settings-holder');
    if (toolbar) resize?.observe(toolbar);
    const onMotionPreference = event => {
        const focusIdle = taskMotion?.focusIdle;
        if (event.matches) {
            clearTaskMotion();
            clearTaskDepartures();
            syncPresetLayer();
        }
        motion.setReduced(!canAnimate || event.matches);
        if (focusIdle && event.matches && !hubForeground && doc.activeElement === doc.body) idle.focus({preventScroll: true});
    };
    const onWindowResize = () => updateViewport();
    media?.addEventListener?.('change', onMotionPreference);
    win.addEventListener('resize', onWindowResize);
    win.visualViewport?.addEventListener('resize', onWindowResize);
    win.visualViewport?.addEventListener('scroll', onWindowResize);
    listen(doc, 'keydown', onEscape, true);
    listen(doc, 'miemie:preset-native-layer', updateNativePresetLayer);
    listen(doc, 'close', () => { if (nativePresetSurface) syncPresetLayer(); }, true);
    listen(doc, 'focusin', () => {
        if (nativePresetSurface && !root.hasAttribute('popover')) syncPresetLayer();
    }, true);
    listen(doc, 'pointerdown', event => {
        if (hubForeground || !(presetSurface || nativePresetSurface) || mode !== 'expanded') return;
        if (event.composedPath().some(node => node === root || node.matches?.('dialog[open],[aria-modal="true"]'))) return;
        if (safetyDialogOpen()) return;
        skipReturnFocus = true;
        try { center.close(); } finally { skipReturnFocus = false; }
    }, true);
    listen(doc, 'keyup', event => {
        if (event.key === 'Escape') ownsEscapePress = deferredEscapePress = false;
    }, true);
    listen(win, 'blur', () => { ownsEscapePress = deferredEscapePress = false; });
    const unsubscribe = center.subscribe(render);
    updateViewport();
    updateNativePresetLayer();

    function destroy() {
        if (disposed) return;
        disposed = true;
        unsubscribe();
        clearTaskMotion();
        clearTaskDepartures();
        motion.destroy();
        toastObserver?.disconnect();
        presetFailureObserver?.disconnect();
        watchedPresetReadings = [];
        if (toastFrame !== undefined) win.cancelAnimationFrame(toastFrame);
        watchedToastStack = undefined;
        for (const unlisten of listeners.splice(0)) unlisten();
        resize?.disconnect();
        media?.removeEventListener?.('change', onMotionPreference);
        win.removeEventListener('resize', onWindowResize);
        win.visualViewport?.removeEventListener('resize', onWindowResize);
        win.visualViewport?.removeEventListener('scroll', onWindowResize);
        win.clearTimeout(focusTimer);
        lowerPresetNotice();
        root.remove();
        if (sharedGeometry.dataset.mmNotifOwner === 'hub') {
            delete sharedGeometry.dataset.mmNotifOwner;
            sharedGeometry.style.removeProperty('--mm-notif-active');
            sharedGeometry.style.removeProperty('--mm-notif-bottom');
        }
        for (const list of [progressList, preview, apps.list, native.list, announcement]) list.replaceChildren();
        for (const records of [progressRecords, groupRecords, nativeRecords, visibleEntries]) records.clear();
        previewEntry = previewRecord = returnTrigger = swipe = swipedRow = undefined;
    }

    return {destroy, setHubForeground};
}
