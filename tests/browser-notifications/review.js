const status = document.getElementById('fixture-state');
const eventTypes = Object.fromEntries(['GENERATION_STARTED', 'GENERATION_AFTER_COMMANDS', 'GENERATION_ENDED',
    'GENERATION_STOPPED', 'CHAT_CHANGED', 'CHARACTER_MESSAGE_RENDERED'].map(name => [name, name]));
const subscribers = new Map();
const eventSource = {
    on(event, fn) {
        if (!subscribers.has(event)) subscribers.set(event, new Set());
        subscribers.get(event).add(fn);
    },
    removeListener(event, fn) { subscribers.get(event)?.delete(fn); },
};
const emit = (event, ...args) => [...(subscribers.get(event) || [])].forEach(fn => fn(...args));
const chat = [];
const context = {
    eventSource, eventTypes, characterId: 0, chatId: 'notification-review', chat,
    streamingProcessor: null, canPerformToolCalls: () => false,
    getRequestHeaders: () => ({}),
};
window.SillyTavern = {getContext: () => context};

const definitions = [
    {id: 'review.hub', label: 'MieMie-Hub', accent: '#b495ff'},
    {id: 'miemie.preset-manager', label: '咩咩预设管理', accent: '#E8BB70'},
    {id: 'review.director', label: '故事导演', accent: '#70d7c2'},
    {id: 'review.neutral', label: '网络面板'},
];
const tasks = [
    {source: 0, title: '酒馆小手机 2.2.0 安装', detail: '从应用目录获取扩展包', progress: .42},
    {source: 1, title: '同步云端预设库', detail: '测试配置端点', progress: .68},
    {source: 2, title: '渲染房间 #04 剧情分镜', detail: '第 2 幕，共 3 幕', progress: .66},
    {source: 0, title: '扩展包完整性校验', detail: 'SHA-256 · 5 项校验', progress: .4},
    {source: 3, title: '测试 API 端点', detail: '使用隔离样例数据', progress: null},
];

async function mountBuild() {
    const frame = document.createElement('iframe');
    frame.srcdoc = '<!doctype html><body></body>';
    const ready = new Promise(resolve => frame.addEventListener('load', resolve, {once: true}));
    document.body.append(frame);
    await ready;
    frame.contentWindow.fetch = () => Promise.resolve(Response.json({items: []}));
    const script = frame.contentDocument.createElement('script');
    script.src = '/build/miemie-hub.js';
    await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = reject;
        frame.contentDocument.body.append(script);
    });
    await window.__MieMieHub.ready;
    return frame;
}

try {
    const frame = await mountBuild();
    const leases = [];
    const notifications = [];
    const state = {actions: 0, serial: 0};
    for (const source of definitions) {
        const preset = source.id === 'miemie.preset-manager';
        const extension = window.__MieMieHub.extensions.provide({
            schemaVersion: 1, apiVersion: 2, id: source.id, name: source.label, version: '1.0.0',
            ...(source.id === 'review.director' ? {icon: 'https://notification-review.test/forbidden-remote-icon.png'} : {}),
            ...(preset ? {contributes: {launcher: {title: source.label}}} : {}),
        }, api => {
            notifications[definitions.indexOf(source)] = api.registerNotifications({accent: source.accent});
            if (!preset) return {};
            const manager = document.createElement('section');
            manager.dataset.reviewPresetPanel = '';
            manager.tabIndex = -1;
            manager.style.cssText = 'flex-direction:column;overflow:hidden;border:1px solid #6a5076;background:#211833;border-radius:16px';
            manager.innerHTML = `<header style="flex:none;min-height:52px;padding:4px;display:flex;justify-content:space-between;align-items:center">
                咩咩预设管理<button type="button" style="width:44px;height:44px" aria-label="关闭测试管理器">×</button></header>
                <div style="overflow:auto;padding:12px;height:100%"><input aria-label="测试管理输入"><p style="height:600px">纯配置区</p></div>`;
            manager.querySelector('button').onclick = () => state.closePreset();
            document.documentElement.append(manager);
            api.attachPanel(manager);
            api.onCleanup(() => manager.remove());
            return {open(lease) {
                state.closePreset = () => api.closePanel(lease);
                return api.showPanel(lease);
            }};
        });
        leases.push(extension);
        await extension.ready;
    }

    const markAction = () => { state.actions++; };
    function renderCompact(entry, doc) {
        const row = doc.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:10px;height:51px;min-width:0;white-space:nowrap';
        const heading = doc.createElement('strong');
        heading.textContent = entry.title;
        heading.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis';
        const phase = doc.createElement('span');
        if (entry.status === 'success') {
            phase.textContent = '✓ 已完成';
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                phase.animate([{opacity: .3}, {opacity: 1}], {duration: 200});
            }
        } else if (entry.sourceId === 'review.director') {
            phase.textContent = '◆◆◇  第 2/3 幕';
        } else {
            phase.textContent = '◔  拉取 ' + Math.round(entry.progress * 100) + '%';
            phase.style.cssText = 'border-radius:20px;padding:2px 7px;border:1px solid currentColor;background:#5f462924';
        }
        phase.style.color = 'var(--mm-notice-accent)';
        phase.style.fontSize = '11px';
        const symbol = doc.createElement('span');
        symbol.textContent = entry.sourceId === 'review.director' ? '✦' : '≋';
        symbol.style.cssText = 'display:grid;place-items:center;width:27px;height:27px;border:1px solid currentColor;border-radius:8px;color:var(--mm-notice-accent)';
        row.append(symbol, heading, phase);
        return row;
    }

    function renderTable(entry, doc) {
        const wrapper = doc.createElement('div');
        const table = doc.createElement('table');
        table.style.cssText = 'width:100%;border-collapse:collapse;font-size:11px;text-align:left';
        table.innerHTML = '<thead><tr><th>配置项</th><th>模型</th><th>状态</th></tr></thead>' +
            '<tbody><tr><td>主力聊天</td><td>本地测试模型</td><td>142 ms</td></tr>' +
            '<tr><td>备用端点</td><td>备用配置</td><td>待检测</td></tr></tbody>';
        const control = doc.createElement('button');
        control.id = 'review-table-action';
        control.type = 'button';
        control.textContent = '检测端点';
        control.style.cssText = 'margin-top:8px;padding:3px 7px;border:1px solid #ae92d56b;border-radius:6px;color:inherit;background:#312043';
        control.addEventListener('click', markAction);
        wrapper.append(table, control);
        return wrapper;
    }

    function setTasks(count) {
        tasks.forEach((task, index) => {
            const source = notifications[task.source];
            const key = 'task-' + index;
            if (index >= count) {
                source.removeTask(key);
                return;
            }
            source.upsertTask(key, {
                title: task.title, detail: task.detail, progress: task.progress,
                actions: [{label: '查看详情', run: markAction}],
                ...(task.source === 1 || task.source === 2 ? {renderCompact} : {}),
                ...(task.source === 1 ? {renderExpanded: renderTable} : {}),
            });
        });
    }

    function preview() {
        notifications[1].pushTemporary('preview-' + (++state.serial), {
            title: '预设库已同步', detail: '本地样例 · 新增两份配置',
            renderPreview(entry, doc) {
                const line = doc.createElement('div');
                line.textContent = '✧  ' + entry.title + ' · 新增两份配置';
                line.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;line-height:48px;color:var(--mm-notice-accent)';
                return line;
            },
        });
    }

    function nativeReply(visible = false) {
        const time = Date.now();
        emit('GENERATION_STARTED');
        emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
        const index = chat.push({is_user: false, gen_started: time, gen_finished: time + 1}) - 1;
        const row = document.createElement('p');
        row.className = 'mes';
        row.setAttribute('mesid', String(index));
        row.textContent = '样例角色回复';
        const scroller = document.getElementById('chat');
        scroller.append(row);
        scroller.scrollTop = visible ? scroller.scrollHeight : 0;
        emit('CHARACTER_MESSAGE_RENDERED', index, 'normal');
    }

    function addPanel() {
        notifications[3].upsertPanel('service-table', {renderExpanded: renderTable});
    }

    function finish(index = 1) {
        notifications[tasks[index].source].finishTask('task-' + index, {status: 'success'}, {
            retain: true, notify: false, onComplete: ({remove}) => setTimeout(remove, 960),
        });
    }

    function noise() {
        emit('GENERATION_STARTED');
        emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
        emit('GENERATION_STOPPED');
        emit('GENERATION_ENDED');
        emit('CHAT_CHANGED');
    }

    const updateProgress = progress => notifications[0].upsertTask('task-0', {progress, detail: '后台收到更新'});
    const withdrawPreview = () => notifications[1].removeTemporary('preview-' + state.serial);
    const removeTask = index => notifications[tasks[index].source].removeTask('task-' + index);
    const finishResult = index => notifications[tasks[index].source].finishTask('task-' + index, {status: 'success'});
    const retireTaskSource = index => notifications[tasks[index].source].dispose();
    function publishRetention() {
        const title = 'X'.repeat(160) + '标题末尾';
        const detail = 'Y'.repeat(1000) + '详情末尾';
        const action = 'Z'.repeat(80) + '动作末尾';
        notifications[0].pushTemporary('retained', {title, detail, actions: Array.from({length:11}, (_, index) =>
            ({label:index === 10 ? action : '测试动作 ' + index, run:markAction}))});
        notifications[1].upsertTask('retention-active', {title:'仍在进行', progress:.42});
        for (let index = 0; index < 60; index++) notifications[3].pushTemporary('flood-' + index, {title:'另一来源 ' + index});
        return {title, detail, action};
    }
    let presetReading;
    const publishPresetReading = () => notifications[1].upsertTask('task-1', {
        title: '主请求失败',
        progress: .53,
        renderCompact(entry, doc) {
            presetReading = doc.createElement('div');
            presetReading.className = 'mm-reply-reading';
            presetReading.dataset.progress = '';
            presetReading.textContent = '接口返回 HTTP 400';
            return presetReading;
        },
    });
    const setPresetFailed = failed => presetReading.toggleAttribute('data-failed', failed);
    function mountHostToast(height = 79) {
        const stack = document.createElement('div');
        stack.id = 'toast-container';
        stack.className = 'toast-top-center';
        stack.style.cssText = 'position:fixed;top:35px;left:50%;transform:translateX(-50%);z-index:999999;width:min(300px,100vw)';
        const toast = document.createElement('button');
        toast.className = 'toast toast-error';
        toast.textContent = '上游返回错误';
        toast.style.cssText = `width:100%;height:${height}px;background:#a83c36;color:white`;
        toast.addEventListener('click', markAction);
        stack.append(toast);
        document.body.append(stack);
    }
    const controls = {setTasks, updateProgress, preview, withdrawPreview, native: nativeReply, panel: addPanel, complete: finish, noise,
        removeTask, finishResult, retireTaskSource, publishRetention,
        publishPresetReading, setPresetFailed, mountHostToast,
        openPreset: () => window.__MieMieHub.extensions.open('miemie.preset-manager'),
        actions: () => state.actions, destroy: () => frame.remove()};
    window.notificationReview = controls;
    document.querySelectorAll('[data-tasks]').forEach(item => item.addEventListener('click', () => setTasks(Number(item.dataset.tasks))));
    document.querySelectorAll('[data-fixture]').forEach(item => item.addEventListener('click', () => {
        if (item.dataset.fixture === 'reset') location.reload();
        else controls[item.dataset.fixture]?.();
    }));
    status.textContent = '候选 ' + window.__MieMieHub.version;
} catch (error) {
    status.textContent = '候选构建加载失败';
    throw error;
}
