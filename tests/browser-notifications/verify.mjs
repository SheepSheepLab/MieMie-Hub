// Run against the built Hub with Playwright supplied by the local environment:
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/browser-notifications/verify.mjs [chromium|webkit] [output-dir]
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const browserName = process.argv[2] ?? 'chromium';
const output = resolve(process.argv[3] ?? 'test-results/notification-center/' + browserName);
const { [browserName]: browserType } = await import(process.env.PLAYWRIGHT_MODULE
    ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const hubScript = process.env.HUB_REVIEW_BUILD ? pathToFileURL(resolve(process.env.HUB_REVIEW_BUILD)).href : '../../build/miemie-hub.js';
const origin = 'http://notification-review.test';
const browser = await browserType.launch({headless: true});
const routes = new Map([
    ['/', ['index.html', 'text/html']],
    ['/review.js', ['review.js', 'text/javascript']],
    ['/build/miemie-hub.js', [hubScript, 'text/javascript']],
]);
const rootSelector = '.mm-notice-root';
const result = {browser: await browser.version(), engine: browserName, motion: {}, checks: []};
const ok = detail => {result.checks.push(detail); console.log(detail);};

async function load(options = {}, opensHubCatalog = false) {
    const context = await browser.newContext({locale: 'zh-CN', ...options});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.text().includes('Blocked aria-hidden')) errors.push(message.text());
    });
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (!opensHubCatalog && url.pathname === '/forbidden-remote-icon.png') errors.push('Notification rendered a remote source icon');
        const file = url.origin === origin && routes.get(url.pathname);
        if (!file) return route.abort();
        const body = await readFile(new URL(file[0], import.meta.url));
        return route.fulfill({body, contentType: file[1] + '; charset=utf-8'});
    });
    await page.goto(origin, {waitUntil: 'networkidle'});
    await page.waitForFunction(() => Boolean(window.notificationReview));
    return {context, page, errors};
}

function settle(page, mode) {
    return page.waitForFunction(mode => {
        const node = document.querySelector('.mm-notice-root');
        return node?.dataset.mode === mode && !node.hasAttribute('data-moving');
    }, mode);
}

function run(page, operation, argument) {
    return page.evaluate(([name, value]) => window.notificationReview[name](value), [operation, argument]);
}

function screenshot(page, name) {
    return page.screenshot({path: resolve(output, name + '.png')});
}

async function geometry(page) {
    const frame = await page.evaluate(() => {
        const root = document.querySelector('.mm-notice-root');
        const path = root.querySelector('defs > path');
        const sprite = root.querySelector('.mm-notice-mascot');
        const bounds = sprite.getBoundingClientRect();
        const steady = getComputedStyle(root.querySelector('.mm-notice-steady'));
        return {d: path.getAttribute('d'), center: (bounds.left + bounds.right) / 2, count: root.querySelectorAll('.mm-notice-mascot').length,
            active: root.hasAttribute('data-moving'), clip: root.querySelector('.mm-notice-layers').style.clipPath,
            compactAnchor: root.hasAttribute('data-compact-anchor'),
            steadyVisibility: steady.visibility, steadyColor: steady.backgroundColor,
            vectorDisplay: getComputedStyle(root.querySelector('.mm-notice-vector')).display,
            textureOpacity: Number(sprite.style.opacity),
            fill: getComputedStyle(root.querySelector('.mm-notice-outline')).fill,
            fillOpacity: getComputedStyle(root.querySelector('.mm-notice-outline')).fillOpacity};
    });
    const xs = frame.d.match(/-?\d+(?:\.\d+)?/g).map(Number).filter((_, index) => index % 2 === 0);
    return {...frame, pathWidth: Math.max(...xs) - Math.min(...xs)};
}

async function assertExpandedShell(page) {
    await settle(page, 'expanded');
    const frame = await geometry(page);
    assert.equal(frame.steadyVisibility, 'visible', 'the CSS shell must take over after the SVG morph');
    assert.equal(frame.steadyColor, 'rgb(22, 17, 34)');
    assert.equal(frame.vectorDisplay, 'none');
    assert.equal(frame.clip, '');
    assert.equal(frame.compactAnchor, false);
}

async function series(page, prefix, reverse = false) {
    const frames = [];
    for (const [tag, step] of [['00', 0], ['25', 42], ['50', 35], ['75', 49], ['100', 325]]) {
        if (step) await page.clock.runFor(step);
        frames.push({step: Number(tag), ...await geometry(page)});
        await screenshot(page, prefix + '-' + tag);
    }
    const direction = reverse ? -1 : 1;
    for (let index = 1; index < frames.length; index++) {
        assert.ok(direction * (frames[index].pathWidth - frames[index - 1].pathWidth) > 0);
    }
    for (const frame of frames) {
        assert.equal(frame.count, 1);
        assert.equal(frame.fill, 'rgb(22, 17, 34)');
        assert.equal(frame.fillOpacity, '1');
        assert.equal(frame.d.match(/C/g).length, 32);
        assert.ok(Math.abs(frame.center - frames[0].center) < 1);
        if (frame.step < 100) {
            assert.equal(frame.active, true);
            assert.equal(frame.vectorDisplay, 'block');
            assert.equal(frame.steadyVisibility, 'hidden');
        }
    }
    assert.equal(frames.at(-1).clip, '');
    result.motion[prefix] = frames;
}

try {
    await mkdir(output, {recursive: true});
    const retention = await load({viewport: {width: 320, height: 640}, reducedMotion: 'reduce'});
    const retentionPage = retention.page;
    await retentionPage.getByRole('button', {name: '打开通知中心', exact: true}).click();
    await settle(retentionPage, 'expanded');
    const retained = await run(retentionPage, 'publishRetention');
    const section = retentionPage.getByRole('region', {name: '应用通知'});
    assert.equal(await section.locator('.mm-notice-temporary').count(), 61);
    const oldest = section.locator('.mm-notice-temporary').filter({hasText: retained.title});
    assert.equal(await oldest.locator('.mm-notice-entry-title').textContent(), retained.title);
    const detail = oldest.locator('.mm-notice-detail');
    assert.equal(await detail.textContent(), retained.detail);
    assert.equal(await detail.evaluate(node => {
        const scroller = node.closest('.mm-notice-scroll');
        const text = node.firstChild;
        const tail = node.ownerDocument.createRange();
        tail.setStart(text, text.length - 1);
        tail.setEnd(text, text.length);
        scroller.scrollTop += tail.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 4;
        return tail.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().bottom &&
            tail.getBoundingClientRect().right <= scroller.getBoundingClientRect().right;
    }), true);
    assert.equal(await oldest.locator('.mm-notice-action').count(), 11);
    const lastAction = oldest.getByRole('button', {name:retained.action, exact:true});
    await lastAction.scrollIntoViewIfNeeded();
    const actionBox = await lastAction.boundingBox(), scrollBox = await section.boundingBox();
    assert.ok(actionBox.x >= scrollBox.x && actionBox.x + actionBox.width <= scrollBox.x + scrollBox.width);
    await lastAction.focus();
    await retentionPage.keyboard.press('Enter');
    assert.equal(await run(retentionPage, 'actions'), 1);
    await screenshot(retentionPage, '320px-notice-action-11');
    await retentionPage.getByRole('button', {name: '全部已读', exact: true}).click();
    assert.equal(await section.locator('.mm-notice-temporary').count(), 61);
    assert.deepEqual(retention.errors, []);
    await retention.context.close();
    ok('320px expands uncropped content, reaches the detail tail and action 11 and retains 61 notices.');

    const desktop = await load({viewport: {width: 1440, height: 900}});
    const page = desktop.page;
    await screenshot(page, 'desktop-idle');
    assert.equal(await page.locator('.mm-notice-idle').getAttribute('aria-label'), '打开通知中心');

    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 500));
    await page.evaluate(() => {
        window.originalPath = document.querySelector('.mm-notice-vector defs > path');
        document.querySelector('.mm-notice-idle').click();
    });
    await series(page, 'desktop-open');
    await assertExpandedShell(page);
    assert.equal(await page.evaluate(() => window.originalPath === document.querySelector('.mm-notice-vector defs > path')), true);
    assert.equal(await page.locator('.mm-notice-panel').evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Escape');
    await series(page, 'desktop-close', true);
    assert.equal(await page.locator('.mm-notice-idle').evaluate(node => node === document.activeElement), true);

    await page.evaluate(() => document.querySelector('.mm-notice-idle').click());
    await page.clock.runFor(64);
    const beforeReverse = await geometry(page);
    await page.keyboard.press('Escape');
    const afterReverse = await geometry(page);
    assert.equal(beforeReverse.d, afterReverse.d);
    await page.clock.runFor(66);
    await page.evaluate(() => document.querySelector('.mm-notice-idle').click());
    await page.clock.runFor(420);
    await assertExpandedShell(page);
    assert.equal((await geometry(page)).textureOpacity, 0);
    ok('Desktop same-node expansion, stable horizontal center, reverse, interruption and Escape focus');
    await page.clock.resume();

    await run(page, 'setTasks', 5);
    await run(page, 'native');
    await run(page, 'native');
    await run(page, 'panel');
    await settle(page, 'expanded');
    const appScroll = page.getByRole('region', {name: '应用通知'});
    await appScroll.waitFor();
    const desktopAppBox = await appScroll.boundingBox();
    assert.equal(desktopAppBox.height, 320);
    assert.equal(await page.locator('.mm-notice-group[data-accent]').count(), 3);
    assert.equal(await page.locator('.mm-notice-group:not([data-accent])').count(), 1);
    assert.equal(await page.locator('.mm-notice-group h4').count(), 4);
    const presetHeading = page.getByRole('heading', {name: '咩咩预设管理', exact: true});
    assert.equal(await presetHeading.count(), 1);
    assert.deepEqual(await presetHeading.evaluate(node => {
        const group = getComputedStyle(node.parentNode);
        const row = getComputedStyle(node.parentNode.querySelector('.mm-notice-entry'));
        const shell = getComputedStyle(document.querySelector('.mm-notice-steady'));
        return [getComputedStyle(node).color, group.borderInlineStartWidth, group.borderInlineStartColor,
            group.borderInlineEndWidth, row.borderTopWidth, shell.backgroundColor, shell.backdropFilter || 'none'];
    }), ['rgb(232, 187, 112)', '2px', 'rgb(232, 187, 112)', '0px', '0px', 'rgb(22, 17, 34)', 'none']);
    await screenshot(page, 'desktop-expanded-320');
    await page.setViewportSize({width: 760, height: 310});
    await page.waitForFunction(() => document.querySelector('.mm-notice-apps .mm-notice-scroll').clientHeight < 200);
    await assertExpandedShell(page);
    const shortPanel = await page.locator('.mm-notice-panel').boundingBox();
    const shortNative = await page.locator('.mm-notice-native .mm-notice-scroll').boundingBox();
    assert.ok((await appScroll.boundingBox()).height >= 20);
    assert.ok(shortPanel.y + shortPanel.height <= 310);
    assert.ok(shortNative.y + shortNative.height <= shortPanel.y + shortPanel.height + 1);
    await screenshot(page, 'short-desktop');
    ok('Expanded groups, author-defined layout, theme or neutral edge, 320px cap and short-screen native section');

    const layeredMobile = browserName === 'webkit';
    const layered = await load({viewport: layeredMobile ? {width: 390, height: 844} : {width: 1440, height: 900},
        reducedMotion: 'reduce', hasTouch: layeredMobile, isMobile: layeredMobile}, true);
    const foregroundPage = layered.page;
    const root = foregroundPage.locator(rootSelector);
    const hubPanel = foregroundPage.locator('[data-hub-panel="extension-center"][data-surface-state="open"]');
    const activeHub = foregroundPage.locator('#miemie-hub-shell[data-hub-foreground="true"]');
    await foregroundPage.evaluate(() => {
        // SillyTavern's mobile Safari rules place the body in a distinct
        // stacking context. A higher z-index inside it cannot cover the Hub.
        document.documentElement.style.webkitTransform = 'translateZ(0)';
        document.body.style.cssText = 'position:fixed; inset:0; overflow:hidden;';
        window.layerProbe = document.querySelector('.mm-notice-root');
        window.layerProbePath = window.layerProbe.querySelector('defs > path');
        const nativeControl = document.createElement('button');
        nativeControl.textContent = '酒馆原生浮窗';
        nativeControl.style.cssText = 'position:fixed; z-index:3005; top:50px; left:calc(50% - 60px); width:120px; height:38px';
        nativeControl.onclick = () => nativeControl.remove();
        document.body.append(nativeControl);
    });
    assert.equal(await root.evaluate(node => getComputedStyle(node).zIndex), '2990');
    assert.equal(await root.evaluate(node => node.parentElement === document.body), true);
    await foregroundPage.getByRole('button', {name:'酒馆原生浮窗'}).click({timeout: 3500});
    await run(foregroundPage, 'setTasks', 5);
    await settle(foregroundPage, 'progress');
    await foregroundPage.getByRole('button', {name:/酒馆小手机.*安装/}).click();
    await settle(foregroundPage, 'expanded');
    const authorControl = foregroundPage.locator('.mm-notice-custom').getByRole('button', {name:'检测端点'});
    await authorControl.focus();
    assert.equal(await root.evaluate(node => node.contains(document.activeElement)), true);
    await foregroundPage.evaluate(() => window.__MieMieHub.open());
    await activeHub.waitFor({state:'attached'});
    await foregroundPage.locator('[data-hub-app="extension-center"]').click();
    await hubPanel.waitFor();
    assert.equal(await root.getAttribute('inert'), '');
    assert.equal(await root.getAttribute('aria-hidden'), 'true');
    assert.equal(await root.evaluate(node => node.parentElement === document.body), true);

    const hit = await root.evaluate(node => {
        const rect = node.querySelector('.mm-notice-header').getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        const effective = document.elementFromPoint(x, y);
        return {x, y, notice: node.contains(effective), hub: Boolean(effective?.closest('#miemie-hub-shell'))};
    });
    assert.deepEqual({notice: hit.notice, hub: hit.hub}, {notice: false, hub: true});
    await foregroundPage.mouse.click(hit.x, hit.y);
    await foregroundPage.locator('[data-center-tab="installed"]').click();
    await hubPanel.focus();
    for (let index = 0; index < 10; index++) {
        await foregroundPage.keyboard.press(index % 2 ? 'Tab' : 'Shift+Tab');
        assert.equal(await root.evaluate(node => node.contains(document.activeElement)), false);
    }
    await run(foregroundPage, 'updateProgress', .82);
    await run(foregroundPage, 'preview');
    assert.match(await root.textContent(), /后台收到更新/);
    assert.equal(await root.locator('.mm-notice-announce').textContent(), '');
    assert.equal(await root.getAttribute('data-mode'), 'expanded');
    await screenshot(foregroundPage, 'hub-foreground-expanded');

    await foregroundPage.evaluate(() => {
        const dialog = document.createElement('dialog');
        dialog.style.cssText = 'margin:51px auto auto; padding: 16px;';
        const close = document.createElement('button');
        close.textContent = '原生测试对话框';
        dialog.append(close);
        document.body.append(dialog);
        dialog.showModal();
    });
    const nativeDialog = foregroundPage.locator('dialog[open]');
    await nativeDialog.getByRole('button', {name: '原生测试对话框'}).focus();
    await foregroundPage.keyboard.press('Tab');
    assert.equal(await root.evaluate(node => node.contains(document.activeElement)), false);
    await foregroundPage.evaluate(() => {
        window.lastNativeKey = {focus: document.activeElement?.outerHTML.slice(0, 160)};
        window.addEventListener('keydown', event => {
            window.lastNativeKey.target = event.target?.nodeName;
            queueMicrotask(() => {window.lastNativeKey.prevented = event.defaultPrevented;});
        }, {capture: true, once: true});
    });
    await foregroundPage.keyboard.press('Escape');
    try { await nativeDialog.waitFor({state: 'detached', timeout: 2500}); }
    catch (error) { console.error('Native Escape', await foregroundPage.evaluate(() => window.lastNativeKey)); throw error; }
    assert.equal(await hubPanel.count(), 1);
    await hubPanel.focus();
    await foregroundPage.keyboard.down('Escape');
    await foregroundPage.keyboard.down('Escape');
    await foregroundPage.keyboard.up('Escape');
    await foregroundPage.locator('[data-hub-app="extension-center"]').waitFor();
    assert.equal(await root.getAttribute('data-mode'), 'expanded');

    await foregroundPage.keyboard.down('Escape');
    await activeHub.waitFor({state:'detached'});
    await foregroundPage.keyboard.down('Escape');
    await foregroundPage.keyboard.up('Escape');
    assert.equal(await root.getAttribute('data-mode'), 'expanded');
    assert.equal(await root.evaluate(node => node.parentElement === document.body && node === window.layerProbe &&
        node.querySelector('defs > path') === window.layerProbePath), true);
    assert.equal(await root.evaluate(node => getComputedStyle(node).zIndex), '2990');
    assert.equal(await root.getAttribute('inert'), null);
    assert.equal(await root.getAttribute('aria-hidden'), null);
    await foregroundPage.locator('.mm-notice-collapse').click();
    await settle(foregroundPage, 'progress');
    await foregroundPage.getByRole('button', {name:/酒馆小手机.*82%/}).click();
    await settle(foregroundPage, 'expanded');
    assert.match(await root.textContent(), /后台收到更新/);

    await foregroundPage.evaluate(async () => {
        const hub = window.__MieMieHub;
        const registration = hub.extensions.provide({
            schemaVersion: 1, apiVersion: 2, id: 'review.back', name: 'Back fixture', version: '1.0.0',
            contributes: {launcher: {title: 'Back fixture'}},
        }, api => {
            const panel = document.createElement('section');
            panel.tabIndex = -1;
            panel.dataset.reviewBack = '0';
            document.body.append(panel);
            api.attachPanel(panel);
            api.onCleanup(() => panel.remove());
            api.registerBackHandler(() => {
                const layer = panel.querySelector('[data-review-layer]');
                if (!layer) return false;
                layer.remove();
                panel.dataset.reviewBack = String(Number(panel.dataset.reviewBack) + 1);
                return true;
            });
            return {open: lease => api.showPanel(lease)};
        });
        await registration.ready;
        await hub.open();
    });
    await foregroundPage.locator('[data-hub-app="review.back"]').click();
    const backFixture = foregroundPage.locator('[data-review-back][data-surface-state="open"]');
    await backFixture.waitFor();
    for (const [tag, expected] of [['section', '1'], ['dialog', '2']]) {
        await backFixture.evaluate((panel, tag) => {
            const layer = document.createElement(tag);
            layer.dataset.reviewLayer = '';
            layer.setAttribute('role', 'dialog');
            layer.setAttribute('aria-modal', 'true');
            layer.tabIndex = -1;
            layer.textContent = '扩展内部层';
            panel.append(layer);
            if (tag === 'dialog') layer.show();
            layer.focus();
        }, tag);
        await foregroundPage.keyboard.press('Escape');
        await backFixture.locator('[data-review-layer]').waitFor({state: 'detached', timeout: 2500});
        assert.equal(await backFixture.getAttribute('data-review-back'), expected);
    }
    ok('Hub owns pointer, forward and reverse Tab, and Escape while notices stay live. Native modal Escape takes priority; ARIA and modeless dialogs keep API2 Back routing.');

    const managed = await load({viewport: layeredMobile ? {width: 320, height: 310} : {width: 1440, height: 900},
        reducedMotion: 'reduce', hasTouch: layeredMobile, isMobile: layeredMobile});
    const ownership = managed.page;
    await ownership.evaluate(() => {
        document.documentElement.style.cssText = 'transform:translateZ(0);backface-visibility:hidden;perspective:1000px';
        document.body.style.cssText = 'position:fixed;inset:0;overflow:hidden';
    });
    const managedRoot = ownership.locator(rootSelector);
    const manager = ownership.locator('[data-review-preset-panel][data-surface-state="open"]');
    const compactBounds = () => ownership.evaluate(() => [
        document.documentElement.style.getPropertyValue('--mm-notif-active'),
        parseFloat(document.documentElement.style.getPropertyValue('--mm-notif-bottom')),
    ]);
    await run(ownership, 'setTasks', 3);
    await settle(ownership, 'progress');
    const task = ownership.getByRole('button', {name: /同步云端预设库/});
    await task.evaluate(node => { window.originalPresetTask = node; });
    assert.equal(await managedRoot.evaluate(node => node.parentElement === document.body), true);
    await run(ownership, 'openPreset');
    await manager.waitFor();
    assert.equal(await managedRoot.evaluate(node => node.parentElement === document.documentElement), true);
    assert.deepEqual(await compactBounds(), ['1', 199]);
    assert.equal(await task.evaluate(node => node === window.originalPresetTask), true);
    const before = await manager.boundingBox();
    const compact = await ownership.locator('.mm-notice-progress').boundingBox();
    assert.equal(compact.height, 148);
    assert.equal(before.y, compact.y + compact.height + (layeredMobile ? 4 : 8));
    assert.ok(before.y + before.height <= (layeredMobile ? 302 : 892));
    assert.equal(await ownership.locator(rootSelector).getAttribute('inert'), null);
    await screenshot(ownership, 'managed-active');
    if (layeredMobile) await task.tap(); else await task.click();
    await assertExpandedShell(ownership);
    assert.match(await ownership.evaluate(() => document.activeElement.getAttribute('aria-label')), /同步云端预设库/);
    assert.deepEqual(await manager.boundingBox(), before);
    assert.deepEqual(await compactBounds(), ['1', 199]);
    await screenshot(ownership, 'managed-expanded');
    await ownership.keyboard.press('Escape');
    assert.equal(await task.evaluate(node => node === document.activeElement), true);
    assert.deepEqual(await manager.boundingBox(), before);
    if (layeredMobile) {
        await ownership.setViewportSize({width: 390, height: 844});
        await ownership.waitForFunction(() => document.querySelector('[data-review-preset-panel]').clientHeight > 500);
        await task.tap();
    } else await task.click();
    // At the regular height, the application body intersects the manager.
    // WebKit's fixed body makes this hit fail if the notice stays in the body.
    await settle(ownership, 'expanded');
    assert.equal(await manager.evaluate(node => {
        const app = document.querySelector('.mm-notice-apps .mm-notice-scroll').getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        const top = Math.max(app.top, bounds.top), bottom = Math.min(app.bottom, bounds.bottom);
        const left = Math.max(app.left, bounds.left), right = Math.min(app.right, bounds.right);
        return top < bottom && left < right && !!document.elementFromPoint((left + right) / 2, (top + bottom) / 2)?.closest('.mm-notice-root');
    }), true);
    await screenshot(ownership, 'managed-expanded-overlap');
    if (!layeredMobile) {
        await ownership.getByRole('textbox', {name:'测试管理输入'}).click();
        await settle(ownership, 'progress');
        assert.equal(await ownership.getByRole('textbox', {name:'测试管理输入'}).evaluate(node => node === document.activeElement), true);
    } else await ownership.keyboard.press('Escape');
    await manager.getByRole('button', {name:'关闭测试管理器'}).click();
    await manager.waitFor({state:'detached'});
    assert.equal(await ownership.locator(rootSelector).getAttribute('inert'), '');
    assert.equal(await managedRoot.evaluate(node => node.parentElement === document.body), true);
    assert.equal(await ownership.locator(rootSelector).getAttribute('data-mode'), 'progress');
    await ownership.keyboard.press('Escape');
    await ownership.waitForFunction(() => !document.querySelector('.mm-notice-root').inert);
    assert.equal(await task.evaluate(node => node === window.originalPresetTask), true);

    await ownership.evaluate(() => {
        const shield = document.createElement('div');
        shield.setAttribute('data-miemie-window-shield', '');
        shield.setAttribute('popover', 'manual');
        shield.style.cssText = 'position:fixed;inset:0;margin:0;padding:0;width:auto;height:auto;border:0;background:#09061191';
        document.documentElement.append(shield);
        shield.showPopover();
        document.dispatchEvent(new CustomEvent('miemie:preset-native-layer'));
    });
    assert.equal(await ownership.locator(rootSelector).evaluate(node => node.matches(':popover-open')), true);
    await task.click();
    await settle(ownership, 'expanded');
    await ownership.evaluate(() => {
        const dialog = document.createElement('dialog');
        dialog.textContent = '原生安全层';
        document.body.append(dialog);
        dialog.showModal();
    });
    await ownership.keyboard.press('Escape');
    assert.equal(await ownership.locator('dialog[open]').count(), 0);
    assert.equal(await ownership.locator(rootSelector).getAttribute('data-mode'), 'expanded');
    await ownership.keyboard.press('Escape');
    await run(ownership, 'setTasks', 0);
    assert.equal(await ownership.locator(rootSelector).evaluate(node => node.matches(':popover-open')), false);
    await run(ownership, 'preview');
    await settle(ownership, 'preview');
    assert.equal(await ownership.locator(rootSelector).evaluate(node => node.matches(':popover-open')), true);
    await run(ownership, 'withdrawPreview');
    assert.equal(await ownership.locator(rootSelector).evaluate(node => node.matches(':popover-open')), false);
    await ownership.evaluate(() => {
        document.querySelector('[data-miemie-window-shield]').remove();
        document.dispatchEvent(new CustomEvent('miemie:preset-native-layer'));
    });
    assert.deepEqual(await compactBounds(), ['0', 0]);
    assert.deepEqual(managed.errors, []);
    await managed.context.close();
    ok('Preset manager preserves the live task; measured compact bounds and native top-layer stay stable through expansion, Escape, preview and short viewport.');

    const mobile = await load({viewport: {width: 370, height: 520}, hasTouch: true, isMobile: true, deviceScaleFactor: 1});
    const phone = mobile.page;
    const phoneIdle = phone.locator('.mm-notice-idle');
    assert.equal(await phone.locator('[data-review-preset-panel]').isVisible(), false);
    await phoneIdle.tap();
    await assertExpandedShell(phone);
    const narrowOpened = await screenshot(phone, 'narrow-idle-expanded');
    const shellPixels = await phone.evaluate(async png => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        return [...document.querySelectorAll('.mm-notice-section-title')].map(title => {
            const {right, top, height} = title.getBoundingClientRect();
            return [...ctx.getImageData(Math.round(right - 13), Math.round(top + height / 2), 1, 1).data];
        });
    }, narrowOpened.toString('base64'));
    assert.deepEqual(shellPixels, [[22, 17, 34, 255], [22, 17, 34, 255]]);
    await phone.getByRole('button', {name: '收起通知中心'}).tap();
    await settle(phone, 'idle');
    assert.equal(await phoneIdle.evaluate(node => node === document.activeElement), true);
    await phone.setViewportSize({width: 390, height: 844});
    await phone.clock.install();
    await phone.clock.pauseAt(new Date(Date.now() + 500));
    await run(phone, 'setTasks', 1);
    await series(phone, 'mobile-idle-to-progress');
    await run(phone, 'setTasks', 0);
    await series(phone, 'mobile-progress-to-idle', true);
    await phone.clock.resume();
    const scroll = phone.locator('.mm-notice-progress-list');
    const overflow = phone.locator('.mm-notice-overflow');
    for (const [count, rows, height] of [[1, 1, 52], [2, 2, 104], [3, 2, 148], [4, 2, 148], [5, 2, 148]]) {
        await run(phone, 'setTasks', count);
        await settle(phone, 'progress');
        assert.equal(await scroll.locator('button').count(), rows);
        assert.equal((await phone.locator('.mm-notice-progress').boundingBox()).height, height);
        assert.equal(await overflow.isVisible(), count > 2);
        if (count > 2) assert.match(await overflow.textContent(), new RegExp('另有 ' + (count - 2) + ' 项进行中'));
    }
    await screenshot(phone, 'mobile-five-tasks');
    const list = await scroll.boundingBox();
    if (browserName === 'chromium') {
        await phone.mouse.move(list.x + list.width / 2, list.y + list.height / 2);
        await phone.mouse.wheel(0, 140);
    } else {
        await overflow.focus();
        await phone.keyboard.press('PageDown');
    }
    assert.equal(await scroll.evaluate(node => node.scrollTop), 0);
    assert.equal(await phone.locator(rootSelector).getAttribute('data-mode'), 'progress');
    await overflow.tap();
    await assertExpandedShell(phone);
    const phoneApps = phone.getByRole('region', {name:'应用通知'});
    assert.equal(await phoneApps.evaluate(node => node === document.activeElement && node.scrollTop === 0), true);
    assert.equal(await phone.locator('.mm-notice-apps .mm-notice-entry').count(), 5);
    await screenshot(phone, 'mobile-expanded-320');
    const appsBox = await phoneApps.boundingBox();
    assert.equal(appsBox.height, 320);
    if (browserName === 'chromium') {
        await phone.mouse.move(appsBox.x + appsBox.width / 2, appsBox.y + appsBox.height / 2);
        await phone.mouse.wheel(0, 200);
    } else {
        await phone.keyboard.press('PageDown');
    }
    await phone.waitForFunction(() => document.querySelector('.mm-notice-apps .mm-notice-scroll').scrollTop > 0);
    await screenshot(phone, 'mobile-app-scroll-end');
    if (browserName === 'chromium') await phone.mouse.wheel(0, -200);
    else await phone.keyboard.press('PageUp');
    await phone.waitForFunction(() => document.querySelector('.mm-notice-apps .mm-notice-scroll').scrollTop === 0);

    await phone.setViewportSize({width: 320, height: 750});
    await settle(phone, 'expanded');
    assert.equal((await phone.locator('.mm-notice-panel').boundingBox()).width, 296);
    await screenshot(phone, 'mobile-narrow-expanded');
    await phone.keyboard.press('Escape');
    await settle(phone, 'progress');
    assert.equal(await overflow.evaluate(node => node === document.activeElement), true);
    const clicked = phone.getByRole('button', {name:/酒馆小手机.*安装/});
    await clicked.tap();
    await settle(phone, 'expanded');
    assert.match(await phone.evaluate(() => document.activeElement.getAttribute('aria-label')), /酒馆小手机/);
    assert.equal(await run(phone, 'actions'), 0);
    await phone.keyboard.press('Escape');
    await settle(phone, 'progress');
    assert.equal(await clicked.evaluate(node => node === document.activeElement), true);

    for (const [height, rows, overflowVisible] of [[260, 1, true], [205, 0, true], [175, 0, false]]) {
        await phone.setViewportSize({width: 390, height});
        await phone.waitForFunction(([count, show]) => document.querySelectorAll('.mm-notice-progress-list button').length === count &&
            document.querySelector('.mm-notice-overflow').hidden !== show, [rows, overflowVisible]);
        if (overflowVisible) {
            assert.equal((await overflow.boundingBox()).height, 44);
            assert.match(await overflow.textContent(), new RegExp('另有 ' + (5 - rows) + ' 项进行中'));
        } else {
            await settle(phone, 'progress');
            const frame = await geometry(phone);
            assert.equal(frame.compactAnchor, true);
            assert.equal(frame.steadyVisibility, 'hidden');
            assert.equal(await phoneIdle.isVisible(), true);
            await screenshot(phone, 'short-mobile-idle-entry');
            await phoneIdle.tap();
            await assertExpandedShell(phone);
            await phone.keyboard.press('Escape');
            await settle(phone, 'progress');
            assert.equal((await geometry(phone)).compactAnchor, true);
            assert.equal(await phoneIdle.evaluate(node => node === document.activeElement), true);
        }
    }
    await phone.setViewportSize({width: 390, height: 844});
    await phone.waitForFunction(() => document.querySelectorAll('.mm-notice-progress-list button').length === 2);
    ok('390px and 320px show at most two full tasks, explicit overflow or anchor on short screens, independent app scrolling, exact target and focus return.');

    await run(phone, 'setTasks', 1);
    await settle(phone, 'progress');
    await phone.getByRole('button', {name:/酒馆小手机.*安装/}).tap();
    await assertExpandedShell(phone);
    await run(phone, 'complete', 0);
    await phone.locator('.mm-notice-entry[aria-label*="酒馆小手机"]').waitFor({state: 'detached'});
    await assertExpandedShell(phone);
    await screenshot(phone, 'expanded-after-last-task');
    await phone.keyboard.press('Escape');
    await settle(phone, 'idle');
    await run(phone, 'setTasks', 5);
    await settle(phone, 'progress');
    ok('The narrow idle expansion and the expanded shell after the final task retain their solid background.');

    await run(phone, 'preview');
    await settle(phone, 'preview');
    assert.equal(await phone.locator('.mm-notice-progress-list button').count(), 2);
    assert.equal(await phone.locator('.mm-notice-preview').isVisible(), true);
    await screenshot(phone, 'mobile-preview-and-progress');
    await phone.getByRole('button', {name: '预设库已同步', exact: true}).click();
    await settle(phone, 'expanded');
    assert.match(await phone.evaluate(() => document.activeElement.getAttribute('aria-label')), /预设库已同步/);
    await run(phone, 'native');
    await settle(phone, 'expanded');
    await phone.locator('.mm-notice-native-row').first().waitFor();
    const native = phone.locator('.mm-notice-native-row').first();
    const swipe = await native.boundingBox();
    await screenshot(phone, 'mobile-before-dismiss');
    await phone.evaluate(() => {
        window.swipeProbe = [];
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture']) {
            document.addEventListener(type, event => window.swipeProbe.push({type, target: event.target.className, x:event.clientX, y:event.clientY, primary:event.isPrimary, button:event.button}), true);
        }
    });
    if (browserName === 'chromium') {
        const input = await mobile.context.newCDPSession(phone);
        const x = Math.round(swipe.x + swipe.width * .65);
        const y = Math.round(swipe.y + swipe.height / 2);
        await input.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x, y}]});
        for (const shift of [8, 20, 44, 90]) {
            await input.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x - shift, y}]});
        }
        await input.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    } else {
        const x = swipe.x + swipe.width * .65;
        const y = swipe.y + swipe.height / 2;
        await phone.mouse.move(x, y);
        await phone.mouse.down();
        await phone.mouse.move(x - 90, y, {steps: 8});
        await phone.mouse.up();
    }
    try {
        await native.waitFor({state: 'detached', timeout: 3000});
    } catch (error) {
        console.error('Native swipe diagnostics', swipe, await phone.evaluate(() => window.swipeProbe));
        throw error;
    }
    assert.equal(await phone.getByRole('button', {name: '清除预设库已同步'}).count(), 1);
    await phone.getByRole('button', {name: '清除预设库已同步'}).click();
    await phone.getByRole('button', {name: '清除预设库已同步'}).waitFor({state: 'detached'});
    await phone.keyboard.press('Escape');
    await settle(phone, 'progress');
    assert.equal(await phone.locator('.mm-notice-progress-list button').count(), 2);
    ok('Preview retains live tasks, opens exact item, native swipe and explicit dismissal preserve tasks');

    await run(phone, 'preview');
    await settle(phone, 'preview');
    const withdrawnPreview = phone.getByRole('button', {name: '预设库已同步', exact: true});
    await withdrawnPreview.waitFor();
    assert.equal(await run(phone, 'withdrawPreview'), true);
    await withdrawnPreview.waitFor({state: 'detached'});
    await settle(phone, 'progress');
    ok('Source scope can synchronously withdraw a live preview while unrelated work stays visible.');

    const reduced = await load({viewport: {width: 390, height: 680}, reducedMotion: 'reduce'});
    const reducedPage = reduced.page;
    await run(reducedPage, 'panel');
    assert.equal(await reducedPage.locator(rootSelector).getAttribute('data-mode'), 'idle');
    await reducedPage.getByRole('button', {name: '打开通知中心', exact: true}).focus();
    await reducedPage.keyboard.press('Enter');
    assert.equal((await geometry(reducedPage)).active, false);
    assert.equal(await reducedPage.locator('.mm-notice-panel').isVisible(), true);
    assert.ok((await reducedPage.getByRole('region', {name: '应用通知'}).boundingBox()).height < 175);
    const action = reducedPage.getByRole('button', {name: '检测端点'});
    await action.focus();
    await reducedPage.keyboard.press('Enter');
    assert.equal(await run(reducedPage, 'actions'), 1);
    await screenshot(reducedPage, 'reduced-author-panel');
    await reducedPage.keyboard.press('Escape');
    assert.equal(await reducedPage.locator('.mm-notice-idle').evaluate(node => node === document.activeElement), true);
    assert.equal((await geometry(reducedPage)).active, false);
    await run(reducedPage, 'noise');
    assert.equal(await reducedPage.locator(rootSelector).getAttribute('data-mode'), 'idle');
    await run(reducedPage, 'preview');
    assert.equal(await reducedPage.locator(rootSelector).getAttribute('data-mode'), 'preview');
    assert.equal(await reducedPage.locator('.mm-notice-anchor-badge').isVisible(), false);
    await settle(reducedPage, 'idle');
    assert.equal(await reducedPage.locator('.mm-notice-anchor-badge').textContent(), '1');
    ok('Reduced motion, permanent author controls, natural height, keyboard, noise suppression and timed unread badge');

    const anchorTop = await reducedPage.locator(rootSelector).evaluate(node => node.getBoundingClientRect().top);
    await reducedPage.evaluate(() => {
        const toastStack = document.createElement('div');
        toastStack.id = 'toast-container';
        toastStack.className = 'toast-top-center';
        toastStack.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:3005;text-align:center';
        const toast = document.createElement('button');
        toast.className = 'toast';
        toast.style.cssText = 'width:300px;height:94px';
        toast.textContent = '原生错误提示';
        window.toastActions = 0;
        toast.onclick = () => ++window.toastActions;
        toastStack.append(toast);
        document.body.append(toastStack);
    });
    await run(reducedPage, 'preview');
    await settle(reducedPage, 'preview');
    await reducedPage.waitForFunction(() => {
        const hit = document.querySelector('.mm-notice-preview .mm-notice-hit');
        const bounds = hit.getBoundingClientRect();
        const point = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        return hit.contains(point) && bounds.top > document.querySelector('#toast-container > .toast').getBoundingClientRect().bottom;
    }, null, {timeout: 1500});
    await reducedPage.getByRole('button', {name: '原生错误提示'}).click();
    assert.equal(await reducedPage.evaluate(() => window.toastActions), 1);
    await screenshot(reducedPage, 'mobile-preview-below-toast');
    await reducedPage.getByRole('button', {name: '预设库已同步', exact: true}).click();
    await settle(reducedPage, 'expanded');
    assert.match(await reducedPage.evaluate(() => document.activeElement.getAttribute('aria-label')), /预设库已同步/);
    assert.equal(await reducedPage.locator(rootSelector).evaluate(node => node.getBoundingClientRect().top), anchorTop);
    await reducedPage.keyboard.press('Escape');
    await run(reducedPage, 'preview');
    await settle(reducedPage, 'preview');
    await reducedPage.locator('#toast-container').evaluate(node => node.remove());
    await reducedPage.waitForFunction(top => document.querySelector('.mm-notice-root').getBoundingClientRect().top === top, anchorTop, {timeout: 1500});
    assert.equal(await reducedPage.locator(rootSelector).getAttribute('data-mode'), 'preview');
    ok('Only the active preview moves below overlapping native toasts; both remain clickable and the origin returns');

    for (const {errors} of [desktop, layered, mobile, reduced]) assert.deepEqual(errors, []);
    await writeFile(resolve(output, 'frames.json'), JSON.stringify(result, null, 2) + '\n');
} finally {
    await browser.close();
}
