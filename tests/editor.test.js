'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EditorState, mergeElements, geometryForElement, containsPoint, hitElement, cornerPoint,
    hitResizeHandle, resizeFromCorner, MIN_ELEMENT_SIZE, DragSelection, PreviewRevision } = require('../js/editor-model');

function fixture() {
    return new EditorState({
        template: { width: 1134, height: 720, elements: {
            nick: { x: 0, y: 0, width: 100, height: 40, rotation: 0, fontFamily: 'actual-font', fontSize: 52, showNickBorder: false },
            image: { x: 200, y: 0, width: 100, height: 100, borderWidth: 0, objectFit: 'cover' },
            text_uczestnik: { x: 0, y: 200, width: 100, height: 30, text: 'UCZESTNIK' },
            text_event: { text: 'Event', fontSize: 34, rotation: 7 },
            multiplier: { enabled: false, opacity: 0, nested: { mode: 'multiply' } },
            custom: { x: 0, flags: [1, 2] }
        } }
    }, [
        { id: 'a', nick: 'Alpha', vip: 'Nie', fullname: 'First', extra: { preserve: true } },
        { id: 'b', nick: 'Beta', vip: 'Tak' }
    ]);
}

test('unlock freezes every element, including multiplier, other texts and custom settings', () => {
    const state = fixture();
    const snapshot = structuredClone(state.config.template.elements);
    state.toggleLock('a');
    assert.deepEqual(state.elements, { ...snapshot, unlocked: true });
    state.select(1);
    state.setElementProperty('multiplier', 'enabled', true);
    state.setElementProperty('text_event', 'text', 'Changed');
    state.elements.custom.flags.push(3);
    state.select(0);
    assert.deepEqual(state.elements, { ...snapshot, unlocked: true });
    state.elements.multiplier.nested.mode = 'screen';
    assert.equal(state.config.template.elements.multiplier.nested.mode, 'multiply');
});

test('partial saved overrides inherit missing nested properties and preserve zero/false values', () => {
    const original = fixture();
    original.config.participantOverrides = {
        a: { unlocked: true, nick: { x: 0, fontSize: 0 }, multiplier: { opacity: 0 } },
        b: { unlocked: false, nick: { x: 999 } }
    };
    const state = new EditorState(original.config, original.participants);
    assert.equal(state.elements.nick.fontFamily, 'actual-font');
    assert.equal(state.elements.nick.fontSize, 0);
    assert.equal(state.elements.nick.x, 0);
    assert.equal(state.elements.nick.showNickBorder, false);
    assert.equal(state.elements.multiplier.opacity, 0);
    assert.equal(state.elements.image.objectFit, 'cover');
    state.select(1);
    state.setElementProperty('nick', 'fontFamily', 'new-template-font');
    state.select(0);
    assert.equal(state.elements.nick.fontFamily, 'actual-font');
});

test('editing one property never writes unrelated form defaults or participant fields', () => {
    const state = fixture();
    const before = structuredClone(state.config.template.elements);
    state.setElementProperty('nick', 'x', 12);
    before.nick.x = 12;
    assert.deepEqual(state.config.template.elements, before);
    assert.equal(state.participant.nick, 'Alpha');
    state.setParticipantProperty('nick', '');
    state.setParticipantProperty('vip', 'Tak');
    assert.deepEqual(state.config.template.elements, before);
    assert.equal(state.participants[1].nick, 'Beta');
});

test('per-card edits, relocking and template edits have isolated ownership', () => {
    const state = fixture();
    state.toggleLock('a');
    state.setElementProperty('image', 'x', 0);
    state.setElementProperty('text_event', 'text', 'Only A');
    assert.equal(state.config.template.elements.image.x, 200);
    state.select(1);
    assert.equal(state.elements.image.x, 200);
    assert.equal(state.elements.text_event.text, 'Event');
    state.setElementProperty('image', 'x', 444);
    state.select(0);
    assert.equal(state.elements.image.x, 0);
    state.toggleLock('a');
    assert.equal(state.elements.image.x, 444);
    assert.equal(state.isUnlocked(), false);
    state.toggleLock('a');
    assert.equal(state.elements.image.x, 444);
    assert.equal(state.elements.text_event.text, 'Event');
});

test('save payload round-trip retains participants, custom fields, locks and zero positions', () => {
    const state = fixture();
    state.toggleLock('a');
    state.setElementProperty('image', 'x', 0);
    state.setParticipantProperty('nick', '<img src=x onerror=alert(1)>');
    state.setParticipantProperty('vip', 'Tak');
    const payload = state.payload();
    const restored = new EditorState(...[payload.config, payload.participants]);
    assert.equal(restored.participant.nick, '<img src=x onerror=alert(1)>');
    assert.equal(restored.participant.vip, 'Tak');
    assert.equal(restored.participant.extra.preserve, true);
    assert.equal(restored.elements.image.x, 0);
    assert.equal(restored.isUnlocked(), true);
    payload.participants[0].nick = 'Changed snapshot';
    assert.notEqual(state.participant.nick, payload.participants[0].nick);
    assert.deepEqual(state.payload(true).participants, [state.participant]);
    state.select(1);
    assert.deepEqual(state.payload(true).participants, [state.participant]);
});

test('invalid selection and an empty list never mutate an unrelated record', () => {
    const state = fixture();
    assert.equal(state.select(-1), false);
    assert.equal(state.select(20), false);
    assert.equal(state.participant.id, 'a');
    const empty = new EditorState({ template: { elements: {} } }, []);
    empty.setParticipantProperty('nick', 'Ignored');
    empty.setElementProperty('nick', 'x', 1);
    assert.deepEqual(empty.payload().participants, []);
    assert.deepEqual(empty.elements, {});
});

test('deep merge retains nested settings without sharing references or accepting prototype keys', () => {
    const base = { image: { x: 1, options: { fit: 'cover', alpha: 1 } }, flags: [1] };
    const override = JSON.parse('{"image":{"x":0,"options":{"alpha":0}},"__proto__":{"polluted":true}}');
    const merged = mergeElements(base, override);
    assert.deepEqual(merged.image, { x: 0, options: { fit: 'cover', alpha: 0 } });
    merged.flags.push(2);
    assert.deepEqual(base.flags, [1]);
    assert.equal({}.polluted, undefined);
});

test('hit testing inverse-rotates points around the element centre and handles zero coordinates', () => {
    const box = { x: 0, y: 0, width: 100, height: 20, rotation: 90 };
    assert.equal(containsPoint(box, { x: 50, y: 55 }), true);
    assert.equal(containsPoint(box, { x: 95, y: 10 }), false);
    assert.equal(containsPoint({ ...box, rotation: 0 }, { x: 0, y: 0 }), true);
    assert.equal(containsPoint(undefined, { x: 0, y: 0 }), false);
    const overlap = { image: box, nick: box, text_uczestnik: box };
    assert.equal(hitElement(overlap, { x: 50, y: 10 }), 'text_uczestnik');
});

test('first click selects, second click deselects, but dragging the selected element retains selection', () => {
    const selection = new DragSelection();
    const elements = { image: { x: 0, y: 0, width: 100, height: 100 } };
    selection.begin(elements, { x: 10, y: 10 });
    assert.equal(selection.end(), 'image');
    selection.begin(elements, { x: 10, y: 10 });
    assert.equal(selection.end(), null);
    selection.begin(elements, { x: 10, y: 10 });
    selection.end();
    selection.begin(elements, { x: 10, y: 10 });
    assert.deepEqual(selection.move({ x: 20, y: 30 }), { element: 'image', x: 10, y: 20 });
    assert.equal(selection.end(), 'image');
    selection.begin(elements, { x: 500, y: 500 });
    assert.equal(selection.end(), null);
});

test('dragging uses initial geometry without jumps, permits zero, and cancellation does not toggle selection', () => {
    const selection = new DragSelection();
    const elements = { nick: { x: 30, y: 50, width: 100, height: 30, rotation: 45 } };
    selection.begin(elements, { x: 80, y: 65 });
    assert.equal(selection.move({ x: 81, y: 65 }), null);
    assert.deepEqual(selection.move({ x: 0, y: 0 }), { element: 'nick', x: 0, y: 0 });
    assert.equal(selection.end(), 'nick');
    selection.begin(elements, { x: 80, y: 65 });
    assert.equal(selection.end(true), 'nick');
});

test('out-of-order preview fetch and decode completion cannot publish an earlier revision', () => {
    const preview = new PreviewRevision();
    const first = preview.next();
    const second = preview.next();
    assert.equal(preview.current(first), false);
    assert.equal(preview.current(second), true);
    const third = preview.next();
    assert.equal(preview.current(second), false);
    assert.equal(preview.current(third), true);
});

test('font size control edits the active sizing mode without overwriting hidden settings', () => {
    const state = fixture();
    state.elements.nick.autoFit = true;
    state.elements.nick.maxFontSize = 72;
    assert.equal(state.getFontSize(), 72);
    state.setFontSize(60);
    assert.equal(state.elements.nick.maxFontSize, 60);
    assert.equal(state.elements.nick.fontSize, 52);
    assert.equal(state.elements.nick.autoFit, true);
    state.elements.nick.autoFit = false;
    state.elements.nick.fontSizeEm = 0.1;
    assert.equal(state.getFontSize(), 72);
    state.setFontSize(36);
    assert.equal(state.elements.nick.fontSizeEm, 0.05);
    assert.equal(state.elements.nick.fontSize, 52);
    delete state.elements.nick.fontSizeEm;
    state.setFontSize(40);
    assert.equal(state.elements.nick.fontSize, 40);
});

test('guide geometry and dragging use engine defaults while preserving explicit zero coordinates', () => {
    assert.deepEqual(geometryForElement('nick', {}), { x: 122, y: 424, width: 590, height: 170, rotation: -5 });
    assert.deepEqual(geometryForElement('image', { x: 0, y: 0, rotation: 90 }), {
        x: 0, y: 0, width: 300, height: 441, rotation: 0
    });
    const selection = new DragSelection();
    selection.begin({ image: {} }, { x: 800, y: 200 });
    assert.deepEqual(selection.move({ x: 821, y: 229 }), { element: 'image', x: 800, y: 200 });
});

const corners = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] };
const oppositeCorner = { nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`);

function worldDelta(x, y, rotation) {
    const angle = rotation * Math.PI / 180;
    return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
}

for (const key of ['image', 'nick']) {
    for (const rotation of key === 'nick' ? [0, 37, 90, -120] : [0]) {
        for (const [corner, [sx, sy]] of Object.entries(corners)) {
            test(`${key} ${rotation}° ${corner} resizing changes both dimensions and anchors the opposite corner`, () => {
                const original = { x: 100, y: 90, width: 160, height: 80, rotation };
                const selection = new DragSelection();
                selection.selected = key;
                const start = cornerPoint(original, corner);
                assert.equal(hitResizeHandle(key, original, start), corner);
                selection.begin({ [key]: original }, start);
                assert.equal(selection.gesture.corner, corner);
                const delta = worldDelta(sx * 30, sy * 20, rotation);
                const move = selection.move({ x: start.x + delta.x, y: start.y + delta.y });
                close(move.width, 190);
                close(move.height, 100);
                const anchor = cornerPoint(original, oppositeCorner[corner]);
                const resizedAnchor = cornerPoint({ ...original, ...move }, oppositeCorner[corner]);
                close(resizedAnchor.x, anchor.x);
                close(resizedAnchor.y, anchor.y);
                assert.equal(selection.end(), key);
            });

            test(`${key} ${rotation}° ${corner} cannot invert when the pointer crosses the anchor`, () => {
                const original = { x: 10, y: 15, width: 160, height: 80, rotation };
                const delta = worldDelta(-sx * 500, -sy * 500, rotation);
                const resized = resizeFromCorner(original, corner, delta);
                assert.equal(resized.width, MIN_ELEMENT_SIZE);
                assert.equal(resized.height, MIN_ELEMENT_SIZE);
                const anchor = cornerPoint(original, oppositeCorner[corner]);
                const resizedAnchor = cornerPoint({ ...original, ...resized }, oppositeCorner[corner]);
                close(resizedAnchor.x, anchor.x);
                close(resizedAnchor.y, anchor.y);
            });
        }
    }
}

test('resize uses pointer displacement, not the offset inside the hit handle, and a handle click keeps selection', () => {
    const selection = new DragSelection();
    const image = { x: 100, y: 100, width: 100, height: 100 };
    selection.selected = 'image';
    selection.begin({ image }, { x: 204, y: 203 });
    assert.equal(selection.gesture.corner, 'se');
    assert.equal(selection.move({ x: 205, y: 203 }), null);
    assert.equal(selection.end(), 'image');
    selection.begin({ image }, { x: 204, y: 203 });
    assert.deepEqual(selection.move({ x: 224, y: 233 }), {
        element: 'image', x: 100, y: 100, width: 120, height: 130
    });
    assert.equal(selection.end(), 'image');
});

test('scaled handles hit outside the box, prefer the nearest corner and do not resize role text', () => {
    const box = { x: 100, y: 100, width: 100, height: 50, rotation: 45 };
    const start = cornerPoint(box, 'ne');
    const offset = worldDelta(15, -15, box.rotation);
    const point = { x: start.x + offset.x, y: start.y + offset.y };
    assert.equal(containsPoint(box, point), false);
    assert.equal(hitResizeHandle('nick', box, point, 20), 'ne');
    assert.equal(hitResizeHandle('nick', box, point, 7), null);
    assert.equal(hitResizeHandle('text_uczestnik', box, start, 20), null);
    const tiny = { x: 0, y: 0, width: MIN_ELEMENT_SIZE, height: MIN_ELEMENT_SIZE, rotation: 0 };
    for (const corner of Object.keys(corners)) {
        assert.equal(hitResizeHandle('image', tiny, cornerPoint(tiny, corner), 30), corner);
    }
});

test('corner resizing persists geometry only in the active lock scope and survives payload reload', () => {
    const state = fixture();
    state.toggleLock('b');
    const frozen = JSON.parse(JSON.stringify(state.config.participantOverrides.b));
    function resize(key, corner, delta) {
        const geometry = geometryForElement(key, state.elements[key]);
        const selection = new DragSelection();
        selection.selected = key;
        const start = cornerPoint(geometry, corner);
        selection.begin(state.elements, start);
        const move = selection.move({ x: start.x + delta.x, y: start.y + delta.y });
        for (const property of ['x', 'y', 'width', 'height']) state.setElementProperty(key, property, move[property]);
    }
    resize('nick', 'se', { x: 25, y: 35 });
    resize('image', 'nw', { x: -20, y: -30 });
    assert.equal(state.config.template.elements.nick.width, 125);
    assert.equal(state.config.template.elements.nick.height, 75);
    assert.equal(state.config.template.elements.image.width, 120);
    assert.equal(state.config.template.elements.image.height, 130);
    assert.deepEqual(state.config.participantOverrides.b, frozen);
    const template = JSON.parse(JSON.stringify(state.config.template.elements));
    state.select(1);
    resize('nick', 'nw', { x: -10, y: -20 });
    resize('image', 'se', { x: 40, y: 50 });
    assert.equal(state.elements.nick.width, 110);
    assert.equal(state.elements.nick.height, 60);
    assert.equal(state.elements.image.width, 140);
    assert.equal(state.elements.image.height, 150);
    assert.deepEqual(state.config.template.elements, template);
    const payload = state.payload();
    const reloaded = new EditorState(payload.config, payload.participants);
    reloaded.select(1);
    assert.deepEqual(reloaded.elements, state.elements);
    assert.equal(reloaded.isUnlocked(), true);
    reloaded.toggleLock('b');
    assert.deepEqual(reloaded.elements, template);
});
