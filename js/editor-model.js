(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.IDGenEditor = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const clone = value => JSON.parse(JSON.stringify(value));
    const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

    function mergeElements(base, override) {
        const result = clone(base || {});
        for (const [key, value] of Object.entries(override || {})) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype' || value === undefined) continue;
            if (value === null || value?.deleted === true) {
                delete result[key];
            } else {
                result[key] = isRecord(value) && isRecord(result[key])
                    ? mergeElements(result[key], value) : clone(value);
            }
        }
        return result;
    }

    class EditorState {
        constructor(config, participants) {
            this.config = config;
            this.participants = participants;
            this.selectedIndex = participants.length ? 0 : -1;
            config.template = config.template || {};
            config.template.elements = config.template.elements || {};
            if (!isRecord(config.participantOverrides)) config.participantOverrides = {};
            for (const p of participants) {
                if (p && p.unlocked === true && p.elements && !config.participantOverrides[p.id]) {
                    config.participantOverrides[p.id] = clone(p.elements);
                }
            }
            // Older saves can contain partial overrides. Freeze their effective settings now.
            for (const [id, override] of Object.entries(config.participantOverrides)) {
                if (override && override.unlocked === true) {
                    config.participantOverrides[id] = mergeElements(config.template.elements, override);
                }
            }
        }

        get participant() { return this.participants[this.selectedIndex]; }
        isUnlocked(id = this.participant?.id) { return this.config.participantOverrides[id]?.unlocked === true; }
        get elements() {
            return this.isUnlocked()
                ? this.config.participantOverrides[this.participant.id]
                : this.config.template.elements;
        }

        select(index) {
            if (!Number.isInteger(index) || !this.participants[index]) return false;
            this.selectedIndex = index;
            return true;
        }

        toggleLock(id) {
            if (this.isUnlocked(id)) {
                delete this.config.participantOverrides[id];
                const p = this.participants.find(p => p.id === id);
                if (p) {
                    delete p.unlocked;
                    delete p.elements;
                }
            } else {
                this.config.participantOverrides[id] = { ...clone(this.config.template.elements), unlocked: true };
                const p = this.participants.find(p => p.id === id);
                if (p) {
                    p.unlocked = true;
                    p.elements = this.config.participantOverrides[id];
                }
            }
        }

        setElementProperty(element, property, value) {
            if (!this.participant) return;
            if (!isRecord(this.elements[element])) this.elements[element] = {};
            this.elements[element][property] = value;
            if (this.isUnlocked() && this.participant) {
                this.participant.unlocked = true;
                this.participant.elements = this.config.participantOverrides[this.participant.id];
            }
        }
        getFontSize() {
            const nick = this.elements.nick || {};
            if (nick.autoFit) return nick.maxFontSize ?? 200;
            if (nick.fontSizeEm != null) return nick.fontSizeEm * (this.config.template.height ?? 720);
            return nick.fontSize ?? 52;
        }

        setFontSize(value) {
            const nick = this.elements.nick || {};
            const property = nick.autoFit ? 'maxFontSize' : nick.fontSizeEm != null ? 'fontSizeEm' : 'fontSize';
            this.setElementProperty('nick', property, property === 'fontSizeEm' ? value / (this.config.template.height ?? 720) : value);
        }

        setParticipantProperty(property, value) {
            if (this.participant) this.participant[property] = value;
        }

        payload(single = false) {
            for (const p of this.participants) {
                if (this.isUnlocked(p.id)) {
                    p.unlocked = true;
                    p.elements = clone(this.config.participantOverrides[p.id]);
                } else {
                    delete p.unlocked;
                    delete p.elements;
                }
            }
            const exportParticipants = single && this.participant
                ? [this.participant]
                : this.participants.filter(p => !p?.isBlankTemplate);
            return clone({
                config: this.config,
                participants: exportParticipants
            });
        }
    }

    function geometryForElement(key, element) {
        if (!element || element.deleted === true || element === false) return null;
        const defaults = key === 'nick'
            ? { x: 122, y: 424, width: 590, height: 170, rotation: -5 }
            : key === 'image'
                ? { x: 779, y: 171, width: 300, height: 441, rotation: 0 }
                : (key === 'role' || key === 'text_uczestnik')
                    ? { x: 122, y: 70, width: 450, height: 60, rotation: 0 }
                    : { x: 50, y: 250, width: 300, height: 60, rotation: 0 };
        const geometry = {};
        for (const [property, defaultValue] of Object.entries(defaults)) {
            const raw = element[property] ?? defaultValue;
            geometry[property] = Number(raw) || 0;
        }
        if (key === 'image') geometry.rotation = 0;
        return geometry;
    }
    const MIN_ELEMENT_SIZE = 12;
    const CORNERS = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] };

    function localPoint(element, point) {
        const w = Number(element.width) || 0;
        const h = Number(element.height) || 0;
        const ex = Number(element.x) || 0;
        const ey = Number(element.y) || 0;
        const rot = Number(element.rotation) || 0;
        const angle = -rot * Math.PI / 180;
        const dx = point.x - ex - w / 2;
        const dy = point.y - ey - h / 2;
        return { x: dx * Math.cos(angle) - dy * Math.sin(angle), y: dx * Math.sin(angle) + dy * Math.cos(angle) };
    }

    function cornerPoint(element, corner) {
        const [sx, sy] = CORNERS[corner];
        const w = Number(element.width) || 0;
        const h = Number(element.height) || 0;
        const ex = Number(element.x) || 0;
        const ey = Number(element.y) || 0;
        const rot = Number(element.rotation) || 0;
        const angle = rot * Math.PI / 180;
        const x = sx * w / 2, y = sy * h / 2;
        return {
            x: ex + w / 2 + x * Math.cos(angle) - y * Math.sin(angle),
            y: ey + h / 2 + x * Math.sin(angle) + y * Math.cos(angle)
        };
    }

    function hitResizeHandle(key, element, point, radius = 7) {
        if (!element) return null;
        if (key === 'multiplier' || key === 'text_uczestnik') return null;
        const local = localPoint(element, point);
        let nearest = null, distance = Infinity;
        for (const [corner, [sx, sy]] of Object.entries(CORNERS)) {
            const dx = local.x - sx * element.width / 2;
            const dy = local.y - sy * element.height / 2;
            if (Math.abs(dx) <= radius && Math.abs(dy) <= radius && dx * dx + dy * dy < distance) {
                nearest = corner;
                distance = dx * dx + dy * dy;
            }
        }
        return nearest;
    }

    function resizeFromCorner(element, corner, delta, minimum = MIN_ELEMENT_SIZE) {
        const [sx, sy] = CORNERS[corner];
        const angle = (element.rotation ?? 0) * Math.PI / 180;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const dx = delta.x * cos + delta.y * sin;
        const dy = -delta.x * sin + delta.y * cos;
        const width = Math.max(minimum, element.width + sx * dx);
        const height = Math.max(minimum, element.height + sy * dy);
        const shiftX = sx * (width - element.width) / 2;
        const shiftY = sy * (height - element.height) / 2;
        return {
            x: element.x + element.width / 2 + shiftX * cos - shiftY * sin - width / 2,
            y: element.y + element.height / 2 + shiftX * sin + shiftY * cos - height / 2,
            width, height
        };
    }

    function containsPoint(element, point) {
        if (!element) return false;
        const local = localPoint(element, point);
        return Math.abs(local.x) <= (element.width ?? 0) / 2 && Math.abs(local.y) <= (element.height ?? 0) / 2;
    }

    function hitElement(elements, point) {
        if (!elements) return null;
        const keys = Object.keys(elements).filter(k => {
            const e = elements[k];
            return e && typeof e === 'object' && e.deleted !== true && k !== 'multiplier';
        });
        // Odwrócona kolejność: najpóźniej dodane pola tekstowe są na wierzchu, potem rola, nick, image
        const customKeys = keys.filter(k => k !== 'image' && k !== 'nick' && k !== 'role' && k !== 'text_uczestnik').reverse();
        const roleKey = keys.find(k => k === 'role' || k === 'text_uczestnik');
        const order = [...customKeys, ...(roleKey ? [roleKey] : []), 'nick', 'image'].filter(k => keys.includes(k));
        for (const key of order) {
            const geo = geometryForElement(key, elements[key]);
            if (geo && containsPoint(geo, point)) return key;
        }
        return null;
    }

    class DragSelection {
        constructor() { this.selected = null; this.gesture = null; }
        begin(elements, point, handleRadius = 7) {
            const selectedGeometry = geometryForElement(this.selected, elements[this.selected]);
            const corner = hitResizeHandle(this.selected, selectedGeometry, point, handleRadius);
            let hit = corner ? this.selected : null;
            if (!hit && this.selected && selectedGeometry && containsPoint(selectedGeometry, point)) {
                hit = this.selected;
            }
            if (!hit) {
                hit = hitElement(elements, point);
            }
            const previouslySelected = this.selected === hit;
            this.selected = hit;
            const geometry = geometryForElement(hit, elements[hit]);
            this.gesture = hit ? {
                hit, previouslySelected, start: { ...point }, moved: false,
                corner, geometry, x: geometry.x, y: geometry.y
            } : null;
            return hit;
        }
        move(point) {
            const gesture = this.gesture;
            if (!gesture) return null;
            const dx = point.x - gesture.start.x, dy = point.y - gesture.start.y;
            if (Math.hypot(dx, dy) >= 3) gesture.moved = true;
            if (!gesture.moved) return null;
            if (gesture.corner) return {
                element: gesture.hit,
                ...resizeFromCorner(gesture.geometry, gesture.corner, { x: dx, y: dy })
            };
            return { element: gesture.hit, x: Math.max(0, Math.round(gesture.x + dx)), y: Math.max(0, Math.round(gesture.y + dy)) };
        }
        end(cancelled = false) {
            if (!cancelled && this.gesture?.previouslySelected && !this.gesture.moved && !this.gesture.corner) this.selected = null;
            this.gesture = null;
            return this.selected;
        }
    }

    // Both fetch and image decoding may finish out of order. Invalidate before starting either.
    class PreviewRevision {
        constructor() { this.value = 0; }
        next() { return ++this.value; }
        current(revision) { return revision === this.value; }
    }

    class TextFieldModel {
        constructor(key, config = {}, options = {}) {
            this.key = key;
            this.isNick = key === 'nick';
            this.isRole = key === 'role' || key === 'text_uczestnik';
            this.isSpecial = this.isNick || this.isRole;
            this.label = options.label || (this.isNick ? 'Pseudonim (Nick)' : this.isRole ? 'Status / Rola' : key.replace(/^text_/, ''));
            this.defaultField = options.field || (this.isNick ? 'nick' : this.isRole ? 'role' : key.replace(/^text_/, ''));
            this.config = config;
        }

        static isTextFieldKey(key) {
            return key === 'nick' || key === 'role' || key === 'text_uczestnik' || key.startsWith('text_');
        }

        static normalizeKey(rawName) {
            const slug = String(rawName).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
            return slug === 'nick' ? 'nick' : (slug === 'role' || slug === 'uczestnik' || slug === 'status') ? 'role' : `text_${slug}`;
        }

        static defaultsFor(key, overrides = {}) {
            const isNick = key === 'nick';
            const isRole = key === 'role' || key === 'text_uczestnik';
            return {
                text: isNick ? 'UCZESTNIK' : isRole ? 'UCZESTNIK' : (overrides.text ?? 'TEKST'),
                field: isNick ? 'nick' : isRole ? 'role' : (overrides.field ?? key.replace(/^text_/, '')),
                x: isNick ? 122 : isRole ? 122 : 50,
                y: isNick ? 424 : isRole ? 70 : 250,
                width: isNick ? 590 : isRole ? 450 : 300,
                height: isNick ? 170 : isRole ? 60 : 60,
                fontSize: isNick ? 52 : isRole ? 40 : 28,
                fontFamily: isNick ? 'Arial' : 'zai Olivetti-Underwood Studio 21 Typewriter',
                fontColor: overrides.fontColor ?? (isNick ? '#ff2f2f' : isRole ? '#2fa0ff' : '#0284c7'),
                textAlign: isNick ? 'center' : 'center',
                rotation: isNick ? -5 : 0,
                autoFit: isNick ? true : false,
                maxFontSize: isNick ? 80 : 60,
                allowMultiline: true,
                padding: isNick ? 5 : 0,
                showBorder: false,
                borderWidth: 2,
                borderColor: isNick ? '#ff2c27' : '#2fa0ff',
                borderRadius: 0,
                borderGradientEnabled: false,
                borderGradientColor1: isNick ? '#ff2c27' : '#2fa0ff',
                borderGradientColor2: '#ec4899',
                borderGradientAngle: 0,
                borderShadowEnabled: false,
                borderShadowColor: '#000000',
                borderShadowBlur: 4,
                borderShadowOffsetX: 2,
                borderShadowOffsetY: 2,
                gradientEnabled: false,
                gradientColor1: isNick ? '#ff2f2f' : '#2fa0ff',
                gradientColor2: '#f59e0b',
                gradientAngle: 0,
                shadowEnabled: false,
                shadowColor: '#000000',
                shadowBlur: 4,
                shadowOffsetX: 2,
                shadowOffsetY: 2,
                ...overrides
            };
        }

        getEffectiveValue(participant) {
            if (!participant) return this.config.text ?? '';
            const fieldKey = this.config.field || this.defaultField;
            if (fieldKey && participant[fieldKey] !== undefined && participant[fieldKey] !== '') {
                return String(participant[fieldKey]);
            }
            if (this.isRole) {
                if (participant.text_uczestnik !== undefined && participant.text_uczestnik !== '') return String(participant.text_uczestnik);
                if (participant.vip !== undefined) return participant.vip === 'Tak' ? 'VIP' : 'UCZESTNIK';
            }
            return this.config.text ?? (this.isNick ? participant.nick ?? 'UCZESTNIK' : 'UCZESTNIK');
        }
    }

    return { EditorState, mergeElements, geometryForElement, containsPoint, hitElement, localPoint, cornerPoint,
        hitResizeHandle, resizeFromCorner, MIN_ELEMENT_SIZE, DragSelection, PreviewRevision, TextFieldModel };
}));
