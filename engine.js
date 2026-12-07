#!/usr/bin/env node

/** Shared, deterministic renderer. Template pixels represent 300 DPI in print. */
const fs = require('fs');
const path = require('path');
// Set before loading canvas: missing glyphs must not consult host-installed fonts.
process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
const { createCanvas, loadImage, GlobalFonts, clearAllCache } = require('@napi-rs/canvas');
const PDFDocument = require('pdfkit');
const { PNG } = require('pngjs');

const BASE_DIR = __dirname;
const EXPORTS_DIR = path.join(BASE_DIR, 'data', 'exports');
const DEFAULT_FONT = 'zai Olivetti-Underwood Studio 21 Typewriter';
const FIXED_DATE = new Date('2000-01-01T00:00:00.000Z');
const MM_TO_PT = 72 / 25.4;
const fontAliases = new Map();
const supportedFonts = {};
const legacyFontAliases = {};
let fontSignature = null;
let fontKeys = [];
let fontGeneration = 0;
const imageCache = new Map();
const IMAGE_CACHE_ENTRIES = 32;
const IMAGE_CACHE_BYTES = 128 * 1024 * 1024;
let imageCacheBytes = 0;

function fileSignature(file) {
    const stat = fs.statSync(file, { bigint: true });
    if (!stat.isFile()) throw new Error(`Asset is not a file: ${file}`);
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function number(value, fallback, label, minimum = -Infinity) {
    const result = value ?? fallback;
    if (typeof result !== 'number' || !Number.isFinite(result) || result < minimum) {
        throw new Error(`${label} must be a finite number >= ${minimum}`);
    }
    return result;
}

function positive(value, fallback, label) {
    const result = number(value, fallback, label, 0);
    if (result === 0) throw new Error(`${label} must be positive`);
    return result;
}

function templateOf(config) {
    if (!config || typeof config !== 'object' || !config.template || typeof config.template !== 'object') {
        throw new Error('A template configuration is required');
    }
    const width = positive(config.template.width, 1134, 'Template width');
    const height = positive(config.template.height, 720, 'Template height');
    if (!Number.isInteger(width) || !Number.isInteger(height)) throw new Error('Template dimensions must be integer pixels');
    return { ...config.template, width, height };
}

function resolvePath(raw) {
    if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) throw new Error('Asset path is empty or invalid');
    let clean = raw;
    if (/^\/(?:idgen\/|fonts\/|uploads\/|data\/)/.test(clean)) clean = clean.replace(/^\/(?:idgen\/)?/, '');
    if (path.isAbsolute(clean)) {
        if (!fs.existsSync(clean) || !fs.statSync(clean).isFile()) throw new Error(`Asset not found: ${raw}`);
        return clean;
    }
    if (clean.startsWith('idgen/')) clean = clean.slice(6);
    if (clean.includes('\\') || clean.split('/').includes('..') || /^[a-z]+:/i.test(clean)) {
        throw new Error(`Invalid asset path: ${raw}`);
    }
    const candidates = [path.resolve(BASE_DIR, clean), path.resolve(BASE_DIR, 'data', clean.replace(/^data\//, ''))];
    for (const candidate of candidates) {
        if (candidate.startsWith(BASE_DIR + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`Asset not found: ${raw}`);
}

function initFonts() {
    const fontDir = path.join(BASE_DIR, 'fonts');
    const files = fs.readdirSync(fontDir).filter(file => /\.(ttf|otf|woff2?)$/i.test(file)).sort();
    const registryPath = path.join(BASE_DIR, 'data', 'fonts.json');
    const signature = JSON.stringify([
        files.map(file => [file, fileSignature(path.join(fontDir, file))]),
        fs.existsSync(registryPath) ? fileSignature(registryPath) : null
    ]);
    if (signature === fontSignature) return;
    // Remove old native faces before registering replacements: duplicate family
    // registrations can otherwise retain the old face despite a new alias.
    GlobalFonts.removeBatch(fontKeys);
    fontKeys = [];
    clearAllCache();
    const registered = new Map();
    const nextKeys = [];
    const nextAliases = new Map();
    const nextFonts = {};
    const nextLegacyAliases = {};
    try {
        for (const file of files) {
            const fullPath = path.join(fontDir, file);
            const alias = `IdgenFont${fontGeneration}_${registered.size}`;
            const key = GlobalFonts.register(fs.readFileSync(fullPath), alias);
            if (!key) throw new Error(`Cannot register font: ${fullPath}`);
            nextKeys.push(key);
            registered.set(file, alias);
            nextAliases.set(path.basename(file, path.extname(file)).toLowerCase(), alias);
        }
        const bundled = {
            olivetti_typewriter: { name: DEFAULT_FONT, file: 'zai_Olivetti-Underwood_Studio_21_Typewriter.ttf' },
            celestia: { name: 'celestia', file: 'celestia.ttf' },
            imfe_rm: { name: 'IMFePIrm29P', file: 'IMFePIrm29P.ttf' }
        };
        const registry = fs.existsSync(registryPath) ? JSON.parse(fs.readFileSync(registryPath, 'utf8')) : {};
        for (const [id, entry] of Object.entries({ ...bundled, ...registry })) {
            if (!entry || typeof entry.name !== 'string' || !registered.has(entry.file)) throw new Error(`Invalid font registry entry: ${id}`);
            nextAliases.set(entry.name.toLowerCase(), registered.get(entry.file));
            nextFonts[id] = { name: entry.name, file: entry.file };
        }
        const alias = (names, canonical) => {
            for (const name of names) {
                nextAliases.set(name.toLowerCase(), nextAliases.get(canonical.toLowerCase()));
                nextLegacyAliases[name] = canonical;
            }
        };
        alias(['Olivetti', 'Courier New', 'monospace'], DEFAULT_FONT);
        alias(['Celestia Redux', 'Comic Sans MS'], 'celestia');
        // Explicit legacy mappings, never a host-installed font or implicit CSS fallback.
        alias(['IMFellEnglish', 'Arial', 'Verdana', 'sans-serif', 'Georgia', 'Times New Roman', 'serif'], 'IMFePIrm29P');
    } catch (error) {
        GlobalFonts.removeBatch(nextKeys);
        fontGeneration++;
        throw error;
    }
    clearAllCache();
    fontKeys = nextKeys;
    fontGeneration++;
    fontAliases.clear();
    for (const [name, alias] of nextAliases) fontAliases.set(name, alias);
    for (const key of Object.keys(supportedFonts)) delete supportedFonts[key];
    Object.assign(supportedFonts, nextFonts);
    for (const key of Object.keys(legacyFontAliases)) delete legacyFontAliases[key];
    Object.assign(legacyFontAliases, nextLegacyAliases);
    fontSignature = signature;
}
initFonts();

function getSupportedFonts() {
    initFonts();
    return Object.fromEntries(Object.entries(supportedFonts).map(([id, font]) => [id, { ...font }]));
}

function getFontAliases() {
    initFonts();
    return { ...legacyFontAliases };
}

function fontFor(family = DEFAULT_FONT) {
    if (typeof family !== 'string') throw new Error('Font family must be a string');
    // Accept persisted CSS family lists without embedding quotes in another quoted family.
    const names = family.match(/"[^"]*"|'[^']*'|[^,]+/g) || [];
    for (const name of names) {
        const normalized = name.trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase();
        if (fontAliases.has(normalized)) return fontAliases.get(normalized);
    }
    throw new Error(`Unsupported font family: ${family}`);
}

function cloneMerge(base, override) {
    if (override === null || typeof override !== 'object' || Array.isArray(override)) return override;
    const result = {};
    for (const [key, value] of Object.entries(base && typeof base === 'object' ? base : {})) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
        result[key] = value && typeof value === 'object' ? cloneMerge({}, value) : value;
    }
    for (const [key, value] of Object.entries(override)) {
        if (['__proto__', 'constructor', 'prototype', 'unlocked'].includes(key)) continue;
        if (value === null || value?.deleted === true) {
            delete result[key];
        } else {
            result[key] = value && typeof value === 'object' && !Array.isArray(value) ? cloneMerge(result[key], value) : value;
        }
    }
    return result;
}

function getElementsForParticipant(config, participant) {
    const base = config.template?.elements || {};
    const override = (participant && participant.elements && participant.unlocked === true)
        ? participant.elements
        : Object.prototype.hasOwnProperty.call(config.participantOverrides || {}, participant?.id)
            ? config.participantOverrides[participant.id] : null;

    if (override && (override.unlocked === true || participant?.unlocked === true)) {
        const result = {};
        for (const [key, value] of Object.entries(override)) {
            if (['__proto__', 'constructor', 'prototype', 'unlocked', '_isolated'].includes(key)) continue;
            if (value === null || value?.deleted === true) continue;
            if (base[key] && typeof base[key] === 'object' && typeof value === 'object' && !Array.isArray(value)) {
                result[key] = cloneMerge(base[key], value);
            } else {
                result[key] = cloneMerge({}, value);
            }
        }
        return result;
    }
    return cloneMerge(base, {});
}

async function imageFrom(raw, label) {
    try {
        const file = resolvePath(raw);
        const signature = fileSignature(file);
        const cached = imageCache.get(file);
        if (cached?.signature === signature) {
            imageCache.delete(file);
            imageCache.set(file, cached);
            return cached.image;
        }
        if (cached) {
            imageCache.delete(file);
            imageCacheBytes -= cached.bytes;
        }
        // Decode fresh file bytes, not a native path cache, when metadata changes.
        const image = await loadImage(fs.readFileSync(file));
        const bytes = image.width * image.height * 4;
        if (bytes <= IMAGE_CACHE_BYTES) {
            // Another caller may have decoded this path while we awaited loadImage.
            const previous = imageCache.get(file);
            if (previous) {
                imageCache.delete(file);
                imageCacheBytes -= previous.bytes;
            }
            while (imageCache.size >= IMAGE_CACHE_ENTRIES || imageCacheBytes + bytes > IMAGE_CACHE_BYTES) {
                const oldest = imageCache.keys().next().value;
                imageCacheBytes -= imageCache.get(oldest).bytes;
                imageCache.delete(oldest);
            }
            imageCache.set(file, { signature, image, bytes });
            imageCacheBytes += bytes;
        }
        return image;
    } catch (error) {
        throw new Error(`${label}: ${error.message}`);
    }
}

function roundedRect(ctx, x, y, w, h, radius) {
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function box(cfg, defaults, label) {
    return {
        x: number(cfg.x, defaults.x, `${label} x`), y: number(cfg.y, defaults.y, `${label} y`),
        width: positive(cfg.width, defaults.width, `${label} width`), height: positive(cfg.height, defaults.height, `${label} height`)
    };
}
function createAngledGradient(ctx, x, y, width, height, angleDeg, color1, color2) {
    const angle = (number(angleDeg, 0, 'Gradient angle') * Math.PI) / 180;
    const hw = width / 2;
    const hh = height / 2;
    const cx = x + hw;
    const cy = y + hh;
    const dx = Math.cos(angle) * hw;
    const dy = Math.sin(angle) * hh;
    const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    grad.addColorStop(0, color1);
    grad.addColorStop(1, color2);
    return grad;
}


function wrappedLines(ctx, text, width, wrap) {
    const lines = [];
    for (const paragraph of text.split(/\r?\n/)) {
        if (!wrap || ctx.measureText(paragraph).width <= width) {
            lines.push(paragraph);
            continue;
        }
        let line = '';
        for (const word of paragraph.split(/\s+/)) {
            const candidate = line ? `${line} ${word}` : word;
            if (ctx.measureText(candidate).width <= width) {
                line = candidate;
                continue;
            }
            if (line) lines.push(line);
            line = '';
            for (const character of word) {
                if (line && ctx.measureText(line + character).width > width) {
                    lines.push(line);
                    line = '';
                }
                line += character;
            }
        }
        lines.push(line);
    }
    return lines;
}

function layoutText(ctx, text, cfg, width, height, cardHeight = 720) {
    const family = fontFor(cfg.fontFamily);
    const weight = String(cfg.fontWeight ?? 'normal');
    if (!/^(normal|bold|[1-9]00)$/.test(weight)) throw new Error(`Invalid font weight: ${weight}`);
    const fontSize = cfg.fontSizeEm != null
        ? positive(cfg.fontSizeEm, 0, 'Relative font size') * (cfg.fontSizeEm < 1 ? cardHeight : 1)
        : positive(cfg.fontSize, 52, 'Font size');
    const maximum = cfg.autoFit ? positive(cfg.maxFontSize, 200, 'Maximum font size') : fontSize;
    const lineSpacing = positive(cfg.lineHeight, 1.2, 'Line height');
    function measure(size) {
        ctx.font = `${weight} ${size}px ${family}`;
        const lines = wrappedLines(ctx, text, width, cfg.allowMultiline === true);
        const metrics = lines.map(line => ctx.measureText(line));
        const ascent = Math.max(size * 0.7, ...metrics.map(m => m.actualBoundingBoxAscent || 0));
        const descent = Math.max(size * 0.2, ...metrics.map(m => m.actualBoundingBoxDescent || 0));
        const lineHeight = Math.max(size * lineSpacing, ascent + descent);
        const actualWidth = Math.max(0, ...metrics.map(m => Math.max(m.width, (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || 0))));
        return { lines, fontSize: size, lineHeight, ascent, descent, height: (lines.length - 1) * lineHeight + ascent + descent, width: actualWidth, font: ctx.font };
    }
    let result = measure(maximum);
    if (result.width > width || result.height > height) {
        let low = 0;
        let high = maximum;
        for (let i = 0; i < 20; i++) {
            const middle = (low + high) / 2;
            const candidate = measure(middle);
            if (candidate.width <= width && candidate.height <= height) low = middle;
            else high = middle;
        }
        result = measure(low);
    }
    ctx.font = result.font;
    return result;
}

function drawText(ctx, text, cfg, defaults, cardHeight, isNick = false) {
    const area = box(cfg, defaults, 'Text');
    const padding = number(cfg.padding, isNick ? 5 : 0, 'Text padding', 0);
    if (padding * 2 >= area.width || padding * 2 >= area.height) throw new Error('Text padding leaves no space');
    const align = cfg.textAlign ?? (isNick ? 'center' : 'left');
    if (!['left', 'center', 'right'].includes(align)) throw new Error(`Invalid text alignment: ${align}`);
    const rotation = number(cfg.rotation, isNick ? -5 : 0, 'Text rotation');
    ctx.save();
    const cx = area.x + area.width / 2;
    const cy = area.y + area.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.translate(-cx, -cy);
    const layout = layoutText(ctx, String(text), cfg, area.width - padding * 2, area.height - padding * 2, cardHeight);
    if (cfg.gradientEnabled === true && (cfg.gradientColor1 || cfg.gradientColor2)) {
        ctx.fillStyle = createAngledGradient(ctx, area.x, area.y, area.width, layout.height, cfg.gradientAngle, cfg.gradientColor1 || cfg.fontColor || '#ff2f2f', cfg.gradientColor2 || '#f59e0b');
    } else {
        ctx.fillStyle = cfg.fontColor ?? (isNick ? '#ff2f2f' : '#2fa0ff');
    }
    if (cfg.shadowEnabled === true) {
        ctx.shadowColor = cfg.shadowColor || 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = number(cfg.shadowBlur, 4, 'Shadow blur', 0);
        ctx.shadowOffsetX = number(cfg.shadowOffsetX, 2, 'Shadow offset X');
        ctx.shadowOffsetY = number(cfg.shadowOffsetY, 2, 'Shadow offset Y');
    } else {
        ctx.shadowColor = 'transparent';
    }
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    const x = align === 'left' ? area.x + padding : align === 'right' ? area.x + area.width - padding : cx;
    const firstBaseline = cy - layout.height / 2 + layout.ascent;
    layout.lines.forEach((line, i) => ctx.fillText(line, x, firstBaseline + i * layout.lineHeight));
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    const showBorder = isNick
        ? (cfg.showNickBorder !== false && cfg.showBorder !== false)
        : (cfg.showBorder === true || cfg.showNickBorder === true);
    const borderWidth = number(cfg.borderWidth ?? (isNick ? cfg.nickBorderWidth : null) ?? (showBorder ? (isNick ? 3 : 2) : 0), 0, 'Border width', 0);
    const radius = number(cfg.borderRadius, 0, 'Text border radius', 0);
    if (showBorder && borderWidth > 0) {
        if (cfg.borderShadowEnabled === true) {
            ctx.shadowColor = cfg.borderShadowColor || 'rgba(0, 0, 0, 0.6)';
            ctx.shadowBlur = number(cfg.borderShadowBlur, 4, 'Border shadow blur', 0);
            ctx.shadowOffsetX = number(cfg.borderShadowOffsetX, 2, 'Border shadow offset X');
            ctx.shadowOffsetY = number(cfg.borderShadowOffsetY, 2, 'Border shadow offset Y');
        }
        if (cfg.borderGradientEnabled === true && (cfg.borderGradientColor1 || cfg.borderGradientColor2)) {
            ctx.strokeStyle = createAngledGradient(ctx, area.x, area.y, area.width, area.height, cfg.borderGradientAngle, cfg.borderGradientColor1 || cfg.borderColor || '#ff2c27', cfg.borderGradientColor2 || '#ec4899');
        } else {
            ctx.strokeStyle = cfg.borderColor ?? (isNick ? cfg.nickBorderColor : null) ?? '#ff2c27';
        }
        ctx.lineWidth = borderWidth;
        if (radius > 0) {
            roundedRect(ctx, area.x, area.y, area.width, area.height, radius);
            ctx.stroke();
        } else {
            ctx.strokeRect(area.x, area.y, area.width, area.height);
        }
    }
    ctx.restore();
}

async function renderSingleCard(config, participant) {
    initFonts();
    const tmpl = templateOf(config);
    if (!participant || typeof participant !== 'object' || Array.isArray(participant)) throw new Error('A participant object is required');
    const elem = getElementsForParticipant(config, participant);
    const canvas = createCanvas(tmpl.width, tmpl.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tmpl.width, tmpl.height);
    if (tmpl.background) ctx.drawImage(await imageFrom(tmpl.background, 'Background'), 0, 0, tmpl.width, tmpl.height);

    if (elem.image) {
        const cfg = elem.image;
        const area = box(cfg, { x: 779, y: 171, width: 300, height: 441 }, 'Image');
        const radius = number(cfg.borderRadius, 0, 'Image border radius', 0);
        const fit = cfg.objectFit ?? 'contain';
        if (!['contain', 'cover'].includes(fit)) throw new Error(`Invalid image fit: ${fit}`);
        const isBlankCard = participant.id === '_blank' || String(participant.id || '').startsWith('blank-');
        const fallbackImg = typeof config.printSettings?.fallbackImage === 'string' && config.printSettings.fallbackImage.trim()
            ? config.printSettings.fallbackImage.trim()
            : 'data/templates/blank_pony.png';
        let rawImage = participant.cutie_mark_image_path ?? participant.photo_path ?? participant.new_photo_name;
        if (!isBlankCard) {
            const isDefaultPony = rawImage === 'data/templates/blank_pony.png' || rawImage === '/data/templates/blank_pony.png' || rawImage === fallbackImg;
            if (config.printSettings?.fallbackForMissing === false && isDefaultPony) {
                rawImage = '';
            } else if (!rawImage && config.printSettings?.fallbackForMissing === true) {
                rawImage = fallbackImg;
            } else if (isDefaultPony && fallbackImg) {
                rawImage = fallbackImg;
            }
        }
        if (rawImage) {
            const img = await imageFrom(rawImage, 'Participant image');
            const scale = (fit === 'contain' ? Math.min : Math.max)(area.width / img.width, area.height / img.height);
            const width = img.width * scale;
            const height = img.height * scale;
            ctx.save();
            roundedRect(ctx, area.x, area.y, area.width, area.height, radius);
            ctx.clip();
            ctx.drawImage(img, area.x + (area.width - width) / 2, area.y + (area.height - height) / 2, width, height);
            ctx.restore();
        }
        const borderWidth = number(cfg.borderWidth, 3, 'Image border width', 0);
        if (cfg.showBorder !== false && borderWidth > 0) {
            ctx.save();
            if (cfg.borderShadowEnabled === true) {
                ctx.shadowColor = cfg.borderShadowColor || 'rgba(0, 0, 0, 0.6)';
                ctx.shadowBlur = number(cfg.borderShadowBlur, 6, 'Image border shadow blur', 0);
                ctx.shadowOffsetX = number(cfg.borderShadowOffsetX, 2, 'Image border shadow offset X');
                ctx.shadowOffsetY = number(cfg.borderShadowOffsetY, 2, 'Image border shadow offset Y');
            }
            if (cfg.borderGradientEnabled === true && cfg.borderGradientColor1 && cfg.borderGradientColor2) {
                ctx.strokeStyle = createAngledGradient(ctx, area.x, area.y, area.width, area.height, cfg.borderGradientAngle, cfg.borderGradientColor1, cfg.borderGradientColor2);
            } else {
                ctx.strokeStyle = cfg.borderColor ?? '#ffffff';
            }
            ctx.lineWidth = borderWidth;
            roundedRect(ctx, area.x, area.y, area.width, area.height, radius);
            ctx.stroke();
            ctx.restore();
        }
    }
    if (elem.nick) drawText(ctx, participant.nick ?? 'UCZESTNIK', elem.nick, { x: 122, y: 424, width: 590, height: 170 }, tmpl.height, true);
    for (const [key, cfg] of Object.entries(elem)) {
        if (key === 'nick' || key === 'image' || key === 'multiplier') continue;
        if (!cfg || typeof cfg !== 'object') continue;
        let textValue = cfg.text;
        const fieldKey = cfg.field || (key.startsWith('text_') ? key.slice(5) : key);
        if (fieldKey && participant[fieldKey] !== undefined) {
            textValue = participant[fieldKey];
        } else if (participant[key] !== undefined) {
            textValue = participant[key];
        } else if (key === 'role' && participant.text_uczestnik !== undefined) {
            textValue = participant.text_uczestnik;
        } else if (key === 'role' && participant.vip !== undefined) {
            textValue = participant.vip === 'Tak' ? 'VIP' : (cfg.text || 'UCZESTNIK');
        }
        if (textValue == null || textValue === '') continue;
        drawText(ctx, textValue, { fontSize: 32, ...cfg }, { x: 0, y: 0, width: 200, height: 50 }, tmpl.height);
    }
    const mult = elem.multiplier;
    if (mult?.enabled === true) {
        const area = box(mult, { x: 0, y: 0, width: tmpl.width, height: tmpl.height }, 'Overlay');
        const opacity = number(mult.opacity, 1, 'Overlay opacity', 0);
        if (opacity > 1) throw new Error('Overlay opacity must be <= 1');
        const img = await imageFrom(mult.path ?? mult.imagePath ?? 'data/templates/multiplier.png', 'Overlay');
        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(img, area.x, area.y, area.width, area.height);
        ctx.restore();
    }
    return canvas;
}

function visibleParticipants(participants, allowEmpty = false) {
    if (!Array.isArray(participants)) throw new Error('Participants must be an array');
    for (const participant of participants) {
        if (!participant || typeof participant !== 'object' || Array.isArray(participant)) throw new Error('Every participant must be an object');
    }
    const visible = participants.filter(participant => !participant.hidden);
    if (!allowEmpty && !visible.length) throw new Error('No visible participants to render');
    return visible;
}

function outputDirectory(outputDir) {
    if (outputDir != null) {
        if (typeof outputDir !== 'string' || !outputDir) throw new Error('Output directory must be a path');
        const resolved = path.resolve(outputDir);
        fs.mkdirSync(resolved, { recursive: true });
        return resolved;
    }
    fs.mkdirSync(EXPORTS_DIR, { recursive: true });
    return fs.mkdtempSync(path.join(EXPORTS_DIR, 'job-'));
}

function filenamePart(value) {
    return String(value ?? 'id').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'id';
}

async function generateAllPNGs(config, participants, outputDir = null) {
    templateOf(config);
    const visible = visibleParticipants(participants);
    const directory = outputDirectory(outputDir);
    const results = [];
    try {
        for (let i = 0; i < visible.length; i++) {
            const participant = visible[i];
            const canvas = await renderSingleCard(config, participant);
            const filename = `id_${String(i + 1).padStart(4, '0')}_${filenamePart(participant.nick)}_${filenamePart(participant.id)}.png`;
            const outPath = path.join(directory, filename);
            fs.writeFileSync(outPath, canvas.toBuffer('image/png'), { flag: 'wx' });
            results.push({ id: participant.id, nick: participant.nick, file: filename, path: outPath });
        }
        return results;
    } catch (error) {
        for (const result of results) fs.unlinkSync(result.path);
        throw error;
    }
}

function calculateA4Layout(config) {
    const tmpl = templateOf(config);
    const settings = config.printSettings || {};
    const orientation = settings.orientation ?? 'portrait';
    if (!['portrait', 'landscape'].includes(orientation)) throw new Error('Invalid page orientation');
    const pageWidthMM = orientation === 'landscape' ? 297 : 210;
    const pageHeightMM = orientation === 'landscape' ? 210 : 297;
    const margin = number(settings.margin, 5, 'Page margin', 0);
    const gap = number(settings.gap, 2, 'Card gap', 0);
    const bleed = number(settings.bleed, 0, 'Bleed', 0);
    const dpi = number(settings.dpi, 300, 'DPI', 1);
    const cardWidthMM = tmpl.width * 25.4 / dpi;
    const cardHeightMM = tmpl.height * 25.4 / dpi;
    const cellWidthMM = cardWidthMM + bleed * 2;
    const cellHeightMM = cardHeightMM + bleed * 2;
    const columns = Math.floor((pageWidthMM - margin * 2 + gap + 1e-9) / (cellWidthMM + gap));
    const rows = Math.floor((pageHeightMM - margin * 2 + gap + 1e-9) / (cellHeightMM + gap));
    if (columns < 1 || rows < 1) throw new Error('Template does not fit on A4 at ' + dpi + ' DPI with these print settings');
    const usedWidth = columns * cellWidthMM + (columns - 1) * gap;
    const usedHeight = rows * cellHeightMM + (rows - 1) * gap;
    return {
        orientation, pageWidthMM, pageHeightMM, cardWidthMM, cardHeightMM, cellWidthMM, cellHeightMM,
        columns, rows, perPage: columns * rows, gap, bleed,
        startXMM: (pageWidthMM - usedWidth) / 2, startYMM: (pageHeightMM - usedHeight) / 2
    };
}

async function generateA4PDF(config, participants, outputPath = null, outputDir = null) {
    const layout = calculateA4Layout(config);
    const blanks = number(config.printSettings?.blanks, 0, 'Blank count', 0);
    if (!Number.isInteger(blanks)) throw new Error('Blank count must be an integer');
    const blankImage = typeof config.printSettings?.blankImage === 'string'
        ? config.printSettings.blankImage.trim()
        : '';
    const visible = visibleParticipants(participants, blanks > 0);
    const cards = visible.concat(Array.from({ length: blanks }, () => ({
        id: '_blank',
        nick: '',
        ...(blankImage ? { cutie_mark_image_path: blankImage } : {})
    })));
    const directory = outputPath ? path.dirname(path.resolve(outputPath)) : outputDirectory(outputDir);
    fs.mkdirSync(directory, { recursive: true });
    const targetPath = outputPath ? path.resolve(outputPath) : path.join(directory, 'identyfikatory_A4.pdf');
    if (fs.existsSync(targetPath)) throw new Error(`Output already exists: ${targetPath}`);
    const doc = new PDFDocument({
        size: [layout.pageWidthMM * MM_TO_PT, layout.pageHeightMM * MM_TO_PT], margin: 0, autoFirstPage: false,
        info: { Title: 'IDGen A4', Creator: 'IDGen', Producer: 'IDGen', CreationDate: FIXED_DATE, ModDate: FIXED_DATE }
    });
    // PDFKit derives its file ID from info; fixing every date also fixes that ID.
    const chunks = [];
    const completed = new Promise((resolve, reject) => {
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', resolve);
        doc.on('error', reject);
    });
    completed.catch(() => {});
    try {
        for (let i = 0; i < cards.length; i++) {
            const slot = i % layout.perPage;
            if (slot === 0) doc.addPage();
            const col = slot % layout.columns;
            const row = Math.floor(slot / layout.columns);
            const x = (layout.startXMM + col * (layout.cellWidthMM + layout.gap) + layout.bleed) * MM_TO_PT;
            const y = (layout.startYMM + row * (layout.cellHeightMM + layout.gap) + layout.bleed) * MM_TO_PT;
            const width = layout.cardWidthMM * MM_TO_PT;
            const height = layout.cardHeightMM * MM_TO_PT;
            const canvas = await renderSingleCard(config, cards[i]);
            // Cards are opaque (painted white first). RGB avoids PDFKit's asynchronous
            // alpha decoding, whose completion order otherwise changes PDF object bytes.
            const raster = PNG.sync.write({
                width: canvas.width, height: canvas.height, data: canvas.data()
            }, { colorType: 2 });
            doc.image(raster, x, y, { width, height });
            if (config.printSettings?.showCropMarks !== false) {
                const markLen = (layout.bleed > 0 ? layout.bleed : 3) * MM_TO_PT;
                doc.save().lineWidth(0.4).strokeColor('#999999');
                doc.moveTo(x, y).lineTo(x, y - markLen).stroke();
                doc.moveTo(x, y).lineTo(x - markLen, y).stroke();
                doc.moveTo(x + width, y).lineTo(x + width, y - markLen).stroke();
                doc.moveTo(x + width, y).lineTo(x + width + markLen, y).stroke();
                doc.moveTo(x, y + height).lineTo(x, y + height + markLen).stroke();
                doc.moveTo(x, y + height).lineTo(x - markLen, y + height).stroke();
                doc.moveTo(x + width, y + height).lineTo(x + width + markLen, y + height).stroke();
                doc.moveTo(x + width, y + height).lineTo(x + width, y + height + markLen).stroke();
                doc.restore();
            }
        }
        doc.end();
        await completed;
        const buffer = Buffer.concat(chunks);
        fs.writeFileSync(targetPath, buffer, { flag: 'wx' });
        return { success: true, pages: Math.ceil(cards.length / layout.perPage), path: targetPath, size: buffer.length, layout };
    } catch (error) {
        doc.destroy();
        throw error;
    }
}

async function main() {
    const args = process.argv.slice(2);
    const config = JSON.parse(fs.readFileSync(path.join(BASE_DIR, 'data', 'config.json'), 'utf8'));
    const participants = JSON.parse(fs.readFileSync(path.join(BASE_DIR, 'data', 'database.json'), 'utf8'));
    const directory = outputDirectory(null);
    const result = {};
    if (!args.includes('--pdf-only')) result.files = await generateAllPNGs(config, participants, directory);
    if (!args.includes('--png-only')) result.pdf = await generateA4PDF(config, participants, null, directory);
    process.stdout.write(JSON.stringify(result) + '\n');
}

if (require.main === module) {
    main().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}

module.exports = { renderSingleCard, generateAllPNGs, generateA4PDF, getElementsForParticipant, calculateA4Layout, getSupportedFonts, getFontAliases, layoutText };
