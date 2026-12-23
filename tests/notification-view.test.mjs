import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {createNotificationCenter} from '../src/notification-center.js';
import {createNotificationView} from '../src/notification-view.js';

test('notification mode only mutates when it changes, while progress stays live', async () => {
    const {window} = new JSDOM('<!doctype html><body></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    const root = document.querySelector('.mm-notice-root');
    const observer = new window.MutationObserver(() => {});
    observer.observe(root, {attributes: true, attributeFilter: ['data-mode'], attributeOldValue: true});
    try {
        const source = center.registerSource({id: 'progress.fixture'});
        source.upsertTask('download', {title: '下载中', progress: 0.1});
        source.upsertTask('download', {title: '继续下载', progress: 0.5});
        assert.equal(root.dataset.mode, 'progress');
        assert.match(root.querySelector('.mm-notice-progress-list').textContent, /继续下载/);
        center.open();
        center.close();
        source.dispose();
        assert.equal(root.dataset.mode, 'idle');
        assert.deepEqual(observer.takeRecords().map(record => record.oldValue), ['idle', 'progress', 'expanded', 'progress']);
    } finally {
        observer.disconnect();
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('expanded notifications retain the title, detail, source label and every action through their final characters', async () => {
    const {window} = new JSDOM('<!doctype html><body></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    const title = '甲'.repeat(160) + '末', detail = '乙'.repeat(1000) + '末 <img src=x>';
    const sourceLabel = '丙'.repeat(80) + '末', actionLabel = '丁'.repeat(80) + '末';
    const source = center.registerSource({id: 'long.fixture', label: sourceLabel});
    const activated = [];
    try {
        source.pushTemporary('full', {title, detail, actions: Array.from({length: 11}, (_, index) =>
            ({label: index === 10 ? actionLabel : 'Action ' + index, run: () => activated.push(index)}))});
        center.open(center.getSnapshot().preview.key);
        const entry = document.querySelector('.mm-notice-entry');
        assert.equal(document.querySelector('.mm-notice-group-title').textContent, sourceLabel);
        assert.equal(entry.querySelector('.mm-notice-entry-title').textContent, title);
        assert.equal(entry.querySelector('.mm-notice-detail').textContent, detail);
        assert.equal(entry.querySelector('img'), null);
        const controls = [...entry.querySelectorAll('.mm-notice-action')];
        assert.equal(controls.length, 11);
        const last = controls.at(-1);
        assert.equal(last.textContent, actionLabel);
        last.focus();
        assert.equal(document.activeElement, last);
        last.click();
        await Promise.resolve();
        assert.deepEqual(activated, [10]);
        source.dispose();
        last.click();
        await Promise.resolve();
        assert.deepEqual(activated, [10]);
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('an untargeted reopen resets the panel and both lists after live changes preserve their positions', () => {
    const {window} = new JSDOM('<!doctype html><body></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    try {
        const source = center.registerSource({id: 'scroll.fixture', label: '预设工具'});
        source.upsertPanel('status', {title: '通知状态'});
        const idle = document.querySelector('.mm-notice-idle');
        const panel = document.querySelector('.mm-notice-panel');
        const scrollers = [panel, ...panel.querySelectorAll('.mm-notice-scroll')];
        const positions = () => scrollers.map(node => node.scrollTop);
        idle.click();
        scrollers.forEach((node, index) => { node.scrollTop = (index + 1) * 40; });
        source.upsertPanel('status', {title: '更新通知状态'});
        assert.deepEqual(positions(), [40, 80, 120]);

        panel.querySelector('.mm-notice-collapse').click();
        idle.click();
        assert.deepEqual(positions(), [0, 0, 0]);
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('the foreground Hub suspends notification input while keeping the same live view and outline', () => {
    const {window} = new JSDOM('<!doctype html><body><button id="hub">Hub</button></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    const source = center.registerSource({id: 'focus.fixture'});
    const publishControl = title => source.upsertPanel('control', {renderExpanded(entry, doc) {
        const control = doc.createElement('button');
        control.textContent = title;
        return control;
    }});
    try {
        publishControl('检测端点');
        center.open();
        const dock = document.querySelector('.mm-notice-root');
        const path = dock.querySelector('defs > path');
        dock.querySelector('.mm-notice-custom').shadowRoot.querySelector('button').focus();

        view.setHubForeground(true);
        assert.equal(dock.hasAttribute('inert'), true);
        assert.equal(dock.getAttribute('aria-hidden'), 'true');
        assert.equal(dock.contains(document.activeElement), false);
        const hub = document.getElementById('hub');
        hub.focus();
        publishControl('当前端点');
        hub.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
        assert.equal(document.activeElement, hub);
        assert.equal(center.getSnapshot().expanded, true);

        view.setHubForeground(false);
        assert.equal(dock.parentNode, document.body);
        assert.equal(dock.hasAttribute('inert'), false);
        assert.equal(dock.hasAttribute('aria-hidden'), false);
        assert.equal(document.activeElement, hub);
        assert.equal(dock.dataset.mode, 'expanded');
        assert.equal(dock.querySelector('defs > path'), path);
        assert.equal(dock.querySelector('.mm-notice-custom').shadowRoot.querySelector('button').textContent, '当前端点');
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('default task previews expose the actual outcome and leave authored preview text intact', () => {
    const {window} = new JSDOM('<!doctype html><body></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    const source = center.registerSource({id: 'preview.fixture', label: '来源名称'});
    const preview = () => document.querySelector('.mm-notice-preview-row');
    const announcer = document.querySelector('.mm-notice-announce');
    try {
        for (const [status, label] of [['success', '已完成'], ['error', '失败'], ['pending', '待确认']]) {
            source.upsertTask('release', {title: '扩展包'});
            source.finishTask('release', {status});
            assert.equal(preview().querySelector('.mm-notice-summary-meta').textContent, label);
            assert.equal(preview().querySelector('button').getAttribute('aria-description'), label);
            assert.equal(announcer.textContent, '扩展包，' + label);
            center.dismiss(center.getSnapshot().preview.key);
        }

        source.pushTemporary('ordinary', {title: '日常提醒'});
        assert.equal(preview().querySelector('.mm-notice-summary-meta').textContent, '来源名称');
        assert.equal(preview().querySelector('button').hasAttribute('aria-description'), false);
        center.dismiss(center.getSnapshot().preview.key);

        source.pushTemporary('authored', {title: '扩展包', status: 'error', renderPreview(entry, doc) {
            return doc.createTextNode('作者自己的预告');
        }});
        assert.equal(preview().querySelector('.mm-notice-custom').shadowRoot.textContent.endsWith('作者自己的预告'), true);
        assert.equal(preview().querySelector('.mm-notice-summary-meta'), null);
        assert.equal(announcer.textContent, '扩展包，失败');
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('disposing a source clears cached rows and actions in every lane without removing other notices', () => {
    const {window} = new JSDOM('<!doctype html><body></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    try {
        const source = center.registerSource({id: 'retired.fixture'});
        const neighbor = center.registerSource({id: 'neighbor.fixture'});
        let runs = 0;
        source.upsertTask('same', {title: 'Old progress'});
        neighbor.upsertTask('same', {title: 'Other progress'});
        source.pushTemporary('result', {title: 'Old result', actions: [{label: 'Old action', run: () => ++runs}]});
        center.pushNative('result', {title: 'Native result'});
        const oldResult = center.getSnapshot().preview;
        center.open(oldResult.key);

        const root = document.querySelector('.mm-notice-root');
        const path = root.querySelector('defs > path');
        const oldPreview = root.querySelector('.mm-notice-preview-row');
        const oldExpanded = root.querySelector('.mm-notice-entry[aria-label="Old result"]');
        assert.ok(root.querySelector('.mm-notice-progress-list [aria-label="Old progress"]'));
        assert.ok(oldPreview);
        assert.ok(oldExpanded);
        assert.equal(document.activeElement, oldExpanded);

        center.close();
        const oldProgress = root.querySelector('.mm-notice-progress-list [aria-label="Old progress"]');
        oldProgress.focus();
        source.dispose();

        for (const node of [oldProgress, oldPreview, oldExpanded]) assert.equal(node.isConnected, false);
        assert.equal(document.activeElement.getAttribute('aria-label'), 'Other progress');
        oldResult.actions[0].run();
        assert.equal(runs, 0);
        assert.equal(root.querySelector('defs > path'), path);

        center.open();
        assert.match(root.querySelector('.mm-notice-apps').textContent, /Other progress/);
        assert.match(root.querySelector('.mm-notice-native').textContent, /Native result/);
        assert.doesNotMatch(root.textContent, /Old progress|Old result|Old action/);
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('destroying the dock releases rendered notifications even when its root is still referenced', () => {
    const {window} = new JSDOM('<!doctype html><body></body>');
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    try {
        const source = center.registerSource({id: 'shutdown.fixture'});
        source.upsertTask('active', {title: 'Task before shutdown'});
        source.pushTemporary('result', {title: 'Preview before shutdown'});
        center.pushNative('reply', {title: 'Native before shutdown'});
        center.open();
        const root = document.querySelector('.mm-notice-root');
        assert.match(root.textContent, /Task before shutdown/);
        assert.match(root.textContent, /Preview before shutdown/);
        assert.match(root.textContent, /Native before shutdown/);

        view.destroy();
        assert.equal(root.isConnected, false);
        assert.equal(root.querySelector('.mm-notice-entry, .mm-notice-preview-row, .mm-notice-compact-row'), null);
        assert.doesNotMatch(root.textContent, /before shutdown/);
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});

test('explicit withdrawals clear cached task and panel controls before the shell finishes closing', () => {
    const {window} = new JSDOM('<!doctype html><body></body>', {pretendToBeVisual:true});
    const {document} = window;
    const center = createNotificationCenter();
    const view = createNotificationView({host: document.body, center});
    const source = center.registerSource({id: 'withdraw.fixture'});
    try {
        source.upsertTask('running', {title: 'Task before withdrawal'});
        source.upsertPanel('panel', {title: 'Panel before withdrawal'});
        center.open();
        const root = document.querySelector('.mm-notice-root');
        assert.match(root.textContent, /Task before withdrawal/);
        assert.match(root.textContent, /Panel before withdrawal/);
        center.close();
        source.removePanel('panel');
        source.removeTask('running');
        assert.doesNotMatch(root.textContent, /Task before withdrawal|Panel before withdrawal/);
    } finally {
        view.destroy();
        center.dispose();
        window.close();
    }
});
