import assert from 'node:assert/strict';
import test from 'node:test';
import * as motionModule from '../src/notification-motion.js';

const idle = {form: 0, width: 42, height: 34};
const open = {form: 1, width: 400, height: 495};

function makeClock(reduced = false) {
    let frame;
    let current;
    let moving;
    let time = 0;
    const motion = motionModule.createNotificationMotion({
        requestFrame(callback) { frame = callback; return 1; },
        cancelFrame() { frame = null; },
        paint(value, active) { current = {...value}; moving = active; },
        initial: idle,
        reduced,
    });

    return {
        motion,
        get current() { return current; },
        get moving() { return moving; },
        tick() {
            const callback = frame;
            frame = null;
            time += 1000 / 60;
            callback?.(time);
        },
    };
}

test('the same closed 32-segment outline scales in place toward the rounded shell', () => {
    let previousWidth = 0;
    for (const form of [0, .25, .5, .75, 1]) {
        const width = 42 + 358 * form;
        const height = 34 + 461 * form;
        const outline = motionModule.notificationOutline(form, width, height, 200);
        assert.equal(outline.match(/C/g)?.length, 32);
        assert.match(outline, /^M200 /);
        assert.match(outline, /Z$/);
        const coordinates = outline.match(/-?\d+(?:\.\d+)?/g).map(Number);
        const xs = coordinates.filter((_, index) => index % 2 === 0);
        const extent = Math.max(...xs) - Math.min(...xs);
        assert.ok(extent > previousWidth);
        previousWidth = extent;
    }
    assert.equal(previousWidth, 400);
});

test('a mid-flight reversal carries its current frame and returns to the original shell', () => {
    const clock = makeClock();
    clock.motion.setTarget(open);
    for (let i = 0; i < 8; i++) clock.tick();
    assert.ok(clock.current.form > 0 && clock.current.form < 1);
    const before = clock.current;
    clock.motion.setTarget(idle);
    assert.deepEqual(clock.current, before);
    for (let i = 0; i < 28; i++) clock.tick();
    assert.deepEqual(clock.current, idle);
    assert.equal(clock.moving, false);
});

test('reduced motion updates shape immediately and cancels any scheduled movement', () => {
    const clock = makeClock(true);
    clock.motion.setTarget(open);
    assert.deepEqual(clock.current, open);
    assert.equal(clock.moving, false);
    clock.motion.setReduced(false);
    clock.motion.setTarget(idle);
    clock.tick();
    clock.tick();
    clock.motion.setReduced(true);
    assert.deepEqual(clock.current, idle);
    assert.equal(clock.moving, false);
});
