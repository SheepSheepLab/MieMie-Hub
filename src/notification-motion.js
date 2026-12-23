// Clockwise anchors traced around the supplied 180 × 133 sprite, beginning at
// the forehead. The same sequence walks the top, shoulders, sides and jaw of
// the rounded shell. The anchors represent the outer edge of the pixel art.
const notificationHeadAnchors = [
    [90, 4], [102, 0], [115, 9], [116, 20], [149, 28], [161, 29],
    [169, 37], [177, 49], [180, 60], [179, 72], [177, 83], [166, 93],
    [174, 103], [170, 112], [151, 116], [142, 128], [114, 133], [91, 133],
    [68, 133], [59, 126], [51, 121], [41, 115], [26, 114], [19, 106],
    [23, 96], [12, 86], [8, 75], [7, 59], [13, 48], [25, 34],
    [57, 27], [67, 8],
];
const notificationMotionFields = ['form', 'width', 'height'];

function interpolateNoticeNumber(from, to, amount) {
    return from + (to - from) * amount;
}

function noticeLine(segments, from, to, subdivisions) {
    for (let index = 0; index < subdivisions; index++) {
        const position = step => from.map((value, axis) =>
            interpolateNoticeNumber(value, to[axis], (index + step) / subdivisions));
        segments.push([position(1 / 3), position(2 / 3), position(1)]);
    }
}

function noticeArc(segments, x, y, radius, degrees, subdivisions) {
    const interval = Math.PI / 2 / subdivisions;
    const tangent = radius * 4 / 3 * Math.tan(interval / 4);
    for (let index = 0; index < subdivisions; index++) {
        const start = degrees * Math.PI / 180 + index * interval;
        const end = start + interval;
        const from = [x + radius * Math.cos(start), y + radius * Math.sin(start)];
        const to = [x + radius * Math.cos(end), y + radius * Math.sin(end)];
        segments.push([
            [from[0] - tangent * Math.sin(start), from[1] + tangent * Math.cos(start)],
            [to[0] + tangent * Math.sin(end), to[1] - tangent * Math.cos(end)],
            to,
        ]);
    }
}

export function notificationOutline(form, width, height, center) {
    const left = center - width / 2;
    const right = center + width / 2;
    const radius = Math.min(18, width / 2, height / 2);
    const rounded = [];
    noticeLine(rounded, [center, 0], [right - radius, 0], 2);
    noticeArc(rounded, right - radius, radius, radius, -90, 4);
    noticeLine(rounded, [right, radius], [right, height - radius], 4);
    noticeArc(rounded, right - radius, height - radius, radius, 0, 5);
    noticeLine(rounded, [right - radius, height], [left + radius, height], 4);
    noticeArc(rounded, left + radius, height - radius, radius, 90, 5);
    noticeLine(rounded, [left, height - radius], [left, radius], 3);
    noticeArc(rounded, left + radius, radius, radius, 180, 3);
    noticeLine(rounded, [left + radius, 0], [center, 0], 2);

    // Keep the outline organic while it first grows, then relax the wool and
    // horn anchors into the corner arcs before revealing the panel's contents.
    const shape = Math.min(1, Math.max(0, (form - .04) / .74));
    const blend = shape * shape * (3 - 2 * shape);
    const headPoint = ([x, y]) => [left + x / 180 * width, height * (.025 + y / 133 * .93)];
    const head = notificationHeadAnchors.map(headPoint);
    const fmt = number => String(Math.round(number * 100) / 100);
    const start = `M${fmt(center)} ${fmt(head[0][1] * (1 - blend))}`;
    const curves = rounded.map((segment, index) => {
        const from = head[index];
        const to = head[(index + 1) % head.length];
        const points = segment.map((point, handle) => point.map((value, axis) => {
            const source = interpolateNoticeNumber(from[axis], to[axis], (handle + 1) / 3);
            return fmt(interpolateNoticeNumber(source, value, blend));
        }).join(' '));
        return `C${points.join(' ')}`;
    });
    return `${start}${curves.join('')}Z`;
}

export function createNotificationMotion({requestFrame, cancelFrame, paint, initial, reduced = false}) {
    let destination = {...initial};
    let current = {...initial};
    const velocity = {form: 0, width: 0, height: 0};
    let frame = null;
    let previousTime;

    function settle() {
        if (frame !== null) cancelFrame(frame);
        frame = null;
        previousTime = undefined;
        current = {...destination};
        for (const field of notificationMotionFields) velocity[field] = 0;
        paint(current, false);
    }

    function update(time) {
        frame = null;
        const seconds = Math.min(.064, Math.max(0, (time - (previousTime ?? time - 1000 / 60)) / 1000));
        previousTime = time;
        const rate = destination.form === 0 ? 25 : 22;
        const decay = Math.exp(-rate * seconds);
        let inFlight = false;
        for (const field of notificationMotionFields) {
            // Closed form of the critically damped spring. Retargeting keeps
            // both current displacement and velocity, including on reversal.
            const offset = current[field] - destination[field];
            const slope = velocity[field] + rate * offset;
            const distance = (offset + slope * seconds) * decay;
            current[field] = destination[field] + distance;
            velocity[field] = (velocity[field] - rate * slope * seconds) * decay;
            const limit = field === 'form' ? .004 : .75;
            inFlight ||= Math.abs(distance) > limit || Math.abs(velocity[field]) > rate * limit;
        }
        if (!inFlight) {
            settle();
            return;
        }
        paint(current, true);
        frame = requestFrame(update);
    }

    function setTarget(value) {
        destination = {...value};
        if (reduced || (frame === null && notificationMotionFields.every(field => current[field] === value[field]))) {
            settle();
            return;
        }
        if (frame === null) {
            paint(current, true);
            frame = requestFrame(update);
        }
    }

    function setReduced(value) {
        reduced = value;
        if (reduced) settle();
    }

    function jumpTo(value) {
        destination = {...value};
        settle();
    }

    function destroy() {
        if (frame !== null) cancelFrame(frame);
        frame = null;
    }

    return {setTarget, setReduced, jumpTo, destroy};
}
