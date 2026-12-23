// Uses the same built script and API 2 fixture as verify.mjs.
import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const engine = process.argv[2] ?? 'chromium';
const screenshots = process.argv[3];
if (screenshots) await mkdir(screenshots, {recursive: true});
const {[engine]: browserType} = await import(process.env.PLAYWRIGHT_MODULE
    ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await browserType.launch({headless: true});
const origin = 'http://notification-review.test';
const files = new Map([
    ['/', ['index.html', 'text/html']],
    ['/review.js', ['review.js', 'text/javascript']],
    ['/build/miemie-hub.js', [process.env.HUB_REVIEW_BUILD
        ? pathToFileURL(resolve(process.env.HUB_REVIEW_BUILD)) : '../../build/miemie-hub.js', 'text/javascript']],
]);
const invoke = (page, name, value) => page.evaluate(([command, argument]) => window.notificationReview[command](argument), [name, value]);
const liveRows = '.mm-notice-progress-list > .mm-notice-compact';
const ghost = '.mm-notice-task-departures > .mm-notice-compact';
const shell = '.mm-notice-steady';
const badge = '.mm-notice-anchor-badge';
const waitForMode = (page, mode) => page.waitForFunction(mode => {
    const node = document.querySelector('.mm-notice-root');
    return node?.dataset.mode === mode && !node.hasAttribute('data-moving');
}, mode);

async function screenshotFrame(page, time, name) {
    if (!screenshots) return;
    await page.evaluate(time => {
        for (const animation of document.getAnimations().filter(animation => animation.id.startsWith('hub-'))) {
            animation.pause();
            animation.currentTime = time;
        }
    }, time);
    await page.screenshot({path: resolve(screenshots, name + '.png')});
}

async function fixture(options, run) {
    const context = await browser.newContext({locale: 'zh-CN', ...options});
    try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', async route => {
            const url = new URL(route.request().url());
            const file = url.origin === origin && files.get(url.pathname);
            if (!file) return route.abort();
            const body = await readFile(new URL(file[0], import.meta.url));
            return route.fulfill({body, contentType: file[1] + '; charset=utf-8'});
        });
        await page.goto(origin);
        await page.waitForFunction(() => Boolean(window.notificationReview));
        await run(page);
        assert.deepEqual(errors, []);
    } finally {
        await context.close();
    }
}

const frames = (page, {id, time}) => page.evaluate(({id, time}) => {
    const animation = document.getAnimations().find(animation => animation.id === id);
    if (!animation) return null;
    const {delay, duration, easing} = animation.effect.getTiming();
    if (time !== undefined) {
        animation.pause();
        animation.currentTime = time;
    }
    const node = animation.effect.target;
    const rect = node.getBoundingClientRect();
    return {delay, duration, easing, rect: rect.toJSON(), opacity: Number(getComputedStyle(node).opacity),
        keyframes: animation.effect.getKeyframes(), inert: !!node.closest('[inert]')};
}, {id, time});

try {
    await fixture({viewport: {width: 1440, height: 900}}, async page => {
        await invoke(page, 'setTasks', 3);
        await waitForMode(page, 'progress');
        const active = page.locator(liveRows);
        assert.equal(await active.count(), 2);
        const before = await active.nth(1).boundingBox();
        const original = await active.nth(1).elementHandle();
        assert.equal(await invoke(page, 'removeTask', 0), true);
        assert.equal(await invoke(page, 'removeTask', 0), false);
        assert.equal(await page.locator(ghost).count(), 1, 'the withdrawn visible task has a visual departure');
        assert.equal(await original.evaluate((node, selector) => node === document.querySelector(selector), liveRows), true);
        const first = await frames(page, {id: 'hub-row-exit', time: 100});
        assert.equal(first.duration, 220);
        assert.equal(first.easing, 'cubic-bezier(0.4, 0, 1, 1)');
        assert.equal(first.inert, true);
        assert.equal(first.keyframes.at(-1).opacity, '0');
        assert.ok(first.opacity > 0 && first.opacity < 1);
        assert.ok(Math.abs((await frames(page, {id: 'hub-row-shift', time: 200})).rect.top - before.y) < 1);
        assert.equal(await active.nth(0).evaluate(node => getComputedStyle(node, '::before').content), 'none');
        assert.ok((await frames(page, {id: 'hub-row-shift', time: 320})).rect.top < before.y - 15);
        assert.equal((await frames(page, {id: 'hub-row-enter', time: 200})).opacity, 0);
        assert.equal((await frames(page, {id: 'hub-row-enter', time: 340})).delay, 300);
        const clip = await frames(page, {id: 'hub-progress-clip', time: 340});
        assert.ok(clip?.keyframes.every(frame => frame.clipPath.startsWith('inset(')), 'newly entering content stays clipped to the moving shell');
        assert.equal(await page.locator('.mm-notice-progress-viewport > .mm-notice-overflow').isVisible(), false);
        assert.equal(await active.nth(0).getByRole('button', {name: /同步云端预设库/}).count(), 1);
        await screenshotFrame(page, 145, 'multi-row-145');
        await screenshotFrame(page, 340, 'multi-row-340');
    });
    console.log('Visible row exits in place, survivors retain DOM and shift only after 220 ms');

    await fixture({viewport: {width: 320, height: 620}, hasTouch: true}, async page => {
        await invoke(page, 'setTasks', 1);
        await waitForMode(page, 'progress');
        const notice = page.locator('.mm-notice-mascot');
        const center = (await page.locator(shell).boundingBox()).x + (await page.locator(shell).boundingBox()).width / 2;
        await page.locator(liveRows + ' button').focus();
        assert.equal(await invoke(page, 'removeTask', 0), true);
        const row = await frames(page, {id: 'hub-last-row-exit', time: 70});
        assert.equal(row.duration, 175);
        assert.equal(row.opacity, 1);
        assert.ok(row.keyframes.every(frame => !Object.hasOwn(frame, 'opacity')));
        assert.ok(Math.abs(row.rect.x + row.rect.width / 2 - center) < 1);
        const collapse = await frames(page, {id: 'hub-shell-collapse', time: 235});
        assert.equal(collapse.delay, 30);
        assert.equal(collapse.duration, 290);
        assert.ok(collapse.rect.width < 100);
        assert.ok(Math.abs(collapse.rect.x + collapse.rect.width / 2 - center) < 1);
        const tuck = await frames(page, {id: 'hub-morph-body-tuck'});
        const reveal = await frames(page, {id: 'hub-idle-enter', time: 325});
        assert.equal(reveal.delay, 200);
        assert.equal(reveal.duration, 280);
        for (const part of [collapse, tuck, reveal]) {
            assert.equal(part.opacity, 1);
            assert.ok(part.keyframes.every(frame => !Object.hasOwn(frame, 'opacity')));
        }
        assert.match(await notice.getAttribute('src'), /^data:image\/png/);
        assert.equal(await page.locator('.mm-notice-idle').isVisible(), false);
        for (const time of [70, 235, 325, 420]) await screenshotFrame(page, time, 'last-row-' + time);
        await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
        await waitForMode(page, 'idle');
        assert.equal(await page.locator('.mm-notice-idle:focus').count(), 1);
        assert.equal(await page.locator(ghost).count(), 0);
        assert.ok(Math.abs((await notice.boundingBox()).x + 21 - center) < 1);
        if (screenshots) await page.screenshot({path: resolve(screenshots, 'idle.png')});
        await page.locator('.mm-notice-idle').tap();
        await waitForMode(page, 'expanded');
    });
    console.log('320 px touch: the last row and solid shell contract at their original center and reveal the real mascot');

    await fixture({viewport: {width: 390, height: 620}, hasTouch: true}, async page => {
        await invoke(page, 'setTasks', 1);
        await waitForMode(page, 'progress');
        assert.equal(await invoke(page, 'finishResult', 0), true);
        assert.equal(await page.locator(ghost).count(), 1);
        assert.equal(await frames(page, {id: 'hub-shell-collapse'}), null);
        const preview = page.getByRole('button', {name: '酒馆小手机 2.2.0 安装', exact: true});
        assert.equal(await preview.getAttribute('aria-description'), '已完成');
        await preview.tap();
        await waitForMode(page, 'expanded');
        assert.equal(await page.locator(ghost).count(), 0);
        assert.equal(await page.locator('[data-located]').count(), 1);
        await page.getByRole('button', {name: '收起通知中心'}).tap();
        await waitForMode(page, 'idle');
        assert.equal(await page.locator(badge).isVisible(), false);
    });
    console.log('A normal API 2 completion reaches the authored result preview and can be tapped');

    await fixture({viewport: {width: 390, height: 620}, hasTouch: true}, async page => {
        await invoke(page, 'setTasks', 1);
        await invoke(page, 'preview');
        await waitForMode(page, 'preview');
        const preview = page.locator('.mm-notice-preview-row').first();
        const original = await preview.elementHandle();
        const y = (await preview.boundingBox()).y;
        await invoke(page, 'removeTask', 0);
        assert.equal(await original.evaluate(node => node === document.querySelector('.mm-notice-preview-row')), true);
        assert.equal(await frames(page, {id: 'hub-shell-collapse'}), null);
        const held = await frames(page, {id: 'hub-row-shift', time: 200});
        assert.equal(held.rect.y, y);
        assert.equal(held.opacity, 1);
        await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
        await preview.getByRole('button', {name: '预设库已同步'}).tap();
        await waitForMode(page, 'expanded');
        assert.equal(await page.locator('[data-located]').count(), 1);
    });
    console.log('An existing authored preview keeps its node and moves into the vacated slot');

    for (const width of [1280, 320]) {
        await fixture({viewport: {width, height: 620}, hasTouch: width === 320}, async page => {
            await invoke(page, 'publishPresetReading');
            await waitForMode(page, 'progress');
            const dock = page.locator('.mm-notice-root');
            const originalY = (await dock.boundingBox()).y;
            await invoke(page, 'mountHostToast');
            const toast = page.locator('#toast-container.toast-top-center .toast');
            const before = await toast.boundingBox();
            assert.equal((await dock.boundingBox()).y, originalY, 'ordinary progress keeps its original position');
            await invoke(page, 'setPresetFailed', true);
            await page.waitForFunction(minimum => document.querySelector('.mm-notice-root').getBoundingClientRect().y >= minimum,
                before.y + before.height + 8, {timeout: 1500});
            assert.deepEqual(await toast.boundingBox(), before);
            await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
            assert.equal(await invoke(page, 'actions'), 1, 'the native toast still receives clicks');
            if (width === 1280) {
                await invoke(page, 'setPresetFailed', false);
                await page.waitForFunction(y => document.querySelector('.mm-notice-root').getBoundingClientRect().y === y, originalY);
                await invoke(page, 'setPresetFailed', true);
                await page.waitForFunction(y => document.querySelector('.mm-notice-root').getBoundingClientRect().y > y, originalY);
                await invoke(page, 'finishResult', 1);
                await waitForMode(page, 'preview');
                assert.ok((await dock.boundingBox()).y >= before.y + before.height + 8);
                assert.equal(await page.locator('.mm-notice-preview-row button').getAttribute('aria-description'), '已完成');
                await page.locator('.mm-notice-preview-row button').click();
                await page.getByRole('button', {name: '收起通知中心'}).click();
            } else {
                await invoke(page, 'removeTask', 1);
                assert.ok((await dock.boundingBox()).y >= before.y + before.height + 8, 'the departure stays with the displaced terminal');
            }
            await waitForMode(page, 'idle');
            assert.equal((await dock.boundingBox()).y, originalY);
            assert.deepEqual(await toast.boundingBox(), before);
        });
    }
    console.log('Only the Preset failure hold and its departure avoid the native toast at 1280 and 320 px');

    await fixture({viewport: {width: 320, height: 620}, hasTouch: true}, async page => {
        await invoke(page, 'publishPresetReading');
        await invoke(page, 'preview');
        await invoke(page, 'mountHostToast', 430);
        const preview = page.locator('.mm-notice-preview-row');
        const native = await page.locator('#toast-container .toast').boundingBox();
        const toastBottom = native.y + native.height;
        await waitForMode(page, 'preview');
        await page.waitForFunction(bottom => document.querySelector('.mm-notice-preview-row').getBoundingClientRect().top >= bottom, toastBottom);
        await invoke(page, 'setPresetFailed', true);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.ok((await preview.boundingBox()).y >= toastBottom, 'if both rows cannot fit, the existing preview still clears the toast');
    });
    console.log('A tall native toast preserves the pre-existing preview placement when the failure row cannot also fit');

    await fixture({viewport: {width: 320, height: 620}, hasTouch: true}, async page => {
        await invoke(page, 'setTasks', 3);
        await waitForMode(page, 'progress');
        await page.evaluate(() => {
            const api = window.notificationReview;
            api.removeTask(0);
            api.removeTask(1);
            api.removeTask(2);
            api.setTasks(1);
        });
        await waitForMode(page, 'progress');
        assert.equal(await page.locator(ghost).count(), 0);
        assert.equal(await page.locator(liveRows).count(), 1);
        assert.equal(await invoke(page, 'removeTask', 0), true);
        assert.equal(await page.locator(ghost).count(), 1);
        await invoke(page, 'retireTaskSource', 0);
        assert.equal(await page.locator(ghost).count(), 0, 'source retirement removes its departing DOM immediately');
        await waitForMode(page, 'idle');
    });
    console.log('Rapid removal, reusing an ID and immediate source retirement release all departing DOM');

    await fixture({viewport: {width: 320, height: 620}, reducedMotion: 'reduce', hasTouch: true}, async page => {
        await invoke(page, 'setTasks', 3);
        await waitForMode(page, 'progress');
        await invoke(page, 'removeTask', 0);
        assert.equal(await page.locator(liveRows).count(), 2);
        assert.equal(await page.locator(ghost).count(), 0);
        assert.equal(await frames(page, {id: 'hub-row-shift'}), null);
        await invoke(page, 'removeTask', 1);
        await invoke(page, 'removeTask', 2);
        assert.equal(await page.locator('.mm-notice-idle').isVisible(), true);
        assert.equal(await frames(page, {id: 'hub-shell-collapse'}), null);
    });
    console.log('Reduced motion swaps visible rows and shows idle immediately');
} finally {
    await browser.close();
}
