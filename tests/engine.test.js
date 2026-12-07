const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {
    renderSingleCard, generateAllPNGs, generateA4PDF, getElementsForParticipant,
    calculateA4Layout, getSupportedFonts, getFontAliases, layoutText
} = require('../engine');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idgen-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function config(width = 100, height = 80, elements = {}) {
    return { template: { width, height, elements }, participantOverrides: {} };
}

function png(dir, name, width, height, paint) {
    const canvas = createCanvas(width, height);
    paint(canvas.getContext('2d'));
    const filename = path.join(dir, name);
    fs.writeFileSync(filename, canvas.toBuffer('image/png'));
    return filename;
}

function pixel(canvas, x, y) {
    return [...canvas.getContext('2d').getImageData(x, y, 1, 1).data];
}

function inkBounds(canvas) {
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const points = [];
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        const offset = (y * canvas.width + x) * 4;
        if (data[offset] < 220 || data[offset + 1] < 220 || data[offset + 2] < 220) points.push({ x, y });
    }
    assert.ok(points.length > 0, 'text must produce actual ink');
    return {
        left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)),
        top: Math.min(...points.map(p => p.y)), bottom: Math.max(...points.map(p => p.y)), count: points.length
    };
}

function contentStreams(buffer) {
    const text = buffer.toString('latin1');
    const streams = [];
    const regex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    for (const match of text.matchAll(regex)) {
        try {
            const decoded = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
            if (decoded.includes(' cm')) streams.push(decoded);
        } catch (_) { /* Non-Flate streams need no decoding for geometry assertions. */ }
    }
    return streams;
}

function imageMatrices(buffer) {
    const number = '(-?\\d+(?:\\.\\d+)?)';
    const regex = new RegExp(`${number} 0 0 ${number} ${number} ${number} cm\\s*\\/I\\d+ Do`, 'g');
    return contentStreams(buffer).flatMap(stream => [...stream.matchAll(regex)].map(m => m.slice(1).map(Number)));
}

function near(actual, expected, tolerance = 0.00001) {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should equal ${expected}`);
}

test('zero image coordinates, contain geometry and zero border width are preserved', async t => {
    const dir = fixture(t);
    const image = png(dir, 'wide.png', 40, 20, ctx => { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 40, 20); });
    const cfg = config(80, 80, { image: { x: 0, y: 0, width: 40, height: 40, borderWidth: 0, objectFit: 'contain' } });
    const card = await renderSingleCard(cfg, { id: 0, cutie_mark_image_path: image });
    assert.deepEqual(pixel(card, 10, 5), [255, 255, 255, 255]);
    assert.deepEqual(pixel(card, 0, 15), [255, 0, 0, 255]);
    assert.deepEqual(pixel(card, 39, 29), [255, 0, 0, 255]);
    assert.deepEqual(pixel(card, 40, 20), [255, 255, 255, 255]);
});

test('cover crops symmetrically, clips to image box and respects rounded corners', async t => {
    const dir = fixture(t);
    const image = png(dir, 'strip.png', 60, 20, ctx => {
        ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 60, 20);
        ctx.fillStyle = '#0000ff'; ctx.fillRect(20, 0, 20, 20);
    });
    const cfg = config(50, 50, { image: { x: 10, y: 10, width: 20, height: 20, objectFit: 'cover', borderRadius: 7, showBorder: false } });
    const card = await renderSingleCard(cfg, { cutie_mark_image_path: image });
    assert.deepEqual(pixel(card, 20, 20), [0, 0, 255, 255]);
    assert.deepEqual(pixel(card, 10, 10), [255, 255, 255, 255]);
    assert.deepEqual(pixel(card, 9, 20), [255, 255, 255, 255]);
    assert.deepEqual(pixel(card, 30, 20), [255, 255, 255, 255]);
});

test('lock overrides merge individual properties and never mutate base or siblings', async t => {
    const dir = fixture(t);
    const image = png(dir, 'red.png', 1, 1, ctx => { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 1, 1); });
    const cfg = config(70, 40, { image: { x: 10, y: 0, width: 20, height: 20, showBorder: false }, multiplier: { enabled: false, opacity: 0.5 } });
    cfg.participantOverrides.a = { unlocked: true, image: { x: 0 } };
    cfg.participantOverrides.b = { unlocked: false, image: { x: 40 } };
    const before = JSON.stringify(cfg);
    const merged = getElementsForParticipant(cfg, { id: 'a' });
    assert.deepEqual(merged.image, { x: 0, y: 0, width: 20, height: 20, showBorder: false });
    merged.image.width = 999;
    assert.equal(cfg.template.elements.image.width, 20);
    const a = await renderSingleCard(cfg, { id: 'a', cutie_mark_image_path: image });
    const b = await renderSingleCard(cfg, { id: 'b', cutie_mark_image_path: image });
    assert.deepEqual(pixel(a, 2, 2), [255, 0, 0, 255]);
    assert.deepEqual(pixel(b, 2, 2), [255, 255, 255, 255]);
    assert.deepEqual(pixel(b, 12, 2), [255, 0, 0, 255]);
    assert.equal(JSON.stringify(cfg), before);
});

test('overlay uses its placement, opacity and multiply rather than full-card stretching', async t => {
    const dir = fixture(t);
    const image = png(dir, 'overlay.png', 2, 2, ctx => { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 2, 2); });
    const cfg = config(50, 40, { multiplier: { enabled: true, path: image, x: 0, y: 10, width: 20, height: 10, opacity: 0.5 } });
    const card = await renderSingleCard(cfg, {});
    const center = pixel(card, 5, 15);
    assert.ok(center[0] >= 127 && center[0] <= 128);
    assert.deepEqual(center.slice(0, 3), [center[0], center[0], center[0]]);
    assert.deepEqual(pixel(card, 5, 5), [255, 255, 255, 255]);
    assert.deepEqual(pixel(card, 21, 15), [255, 255, 255, 255]);
    cfg.template.elements.multiplier.opacity = 0;
    assert.deepEqual(pixel(await renderSingleCard(cfg, {}), 5, 15), [255, 255, 255, 255]);
});

test('referenced missing and corrupt assets reject instead of producing incomplete cards', async t => {
    const dir = fixture(t);
    const corrupt = path.join(dir, 'corrupt.png');
    fs.writeFileSync(corrupt, 'not an image');
    const cfg = config();
    cfg.template.background = path.join(dir, 'missing.png');
    await assert.rejects(renderSingleCard(cfg, {}), /Background:.*not found/);
    cfg.template.background = corrupt;
    await assert.rejects(renderSingleCard(cfg, {}), /Background:/);
    delete cfg.template.background;
    cfg.template.elements.image = { x: 0, y: 0, width: 20, height: 20 };
    await assert.rejects(renderSingleCard(cfg, { cutie_mark_image_path: corrupt }), /Participant image:/);
    cfg.template.elements = { multiplier: { enabled: true, path: path.join(dir, 'missing.png') } };
    await assert.rejects(renderSingleCard(cfg, {}), /Overlay:.*not found/);
    cfg.template.background = '../engine.js';
    await assert.rejects(renderSingleCard(cfg, {}), /Invalid asset path/);
});

test('bundled fonts accept quoted families, distinguish real fonts and reject unknown families', async () => {
    const fonts = Object.values(getSupportedFonts());
    assert.ok(fonts.some(font => font.name === 'celestia'));
    assert.ok(fonts.every(font => typeof font.file === 'string'));
    const aliases = getFontAliases();
    assert.equal(aliases.Arial, 'IMFePIrm29P');
    aliases.Arial = 'changed';
    assert.equal(getFontAliases().Arial, 'IMFePIrm29P');
    const make = family => config(280, 100, { text_test: { text: 'Magic 123', x: 0, y: 0, width: 280, height: 100, fontSize: 42, fontColor: '#000000', fontFamily: family } });
    const normal = await renderSingleCard(make('celestia'), {});
    const quoted = await renderSingleCard(make('"celestia", sans-serif'), {});
    assert.deepEqual(normal.toBuffer('image/png'), quoted.toBuffer('image/png'));
    const other = await renderSingleCard(make('IMFePIrm29P'), {});
    assert.notDeepEqual(normal.toBuffer('image/png'), other.toBuffer('image/png'));
    const legacy = await renderSingleCard(make('Arial'), {});
    assert.deepEqual(legacy.toBuffer('image/png'), other.toBuffer('image/png'));
    await assert.rejects(renderSingleCard(make('DefinitelyNotInstalled123'), {}), /Unsupported font family/);
});

test('text alignment and weight affect pixels and explicit blank nick stays blank', async () => {
    const base = { text: 'TEST', x: 20, y: 10, width: 240, height: 80, fontSize: 34, fontColor: '#000000', fontFamily: 'IMFePIrm29P' };
    const left = await renderSingleCard(config(300, 100, { text_a: { ...base, textAlign: 'left' } }), {});
    const center = await renderSingleCard(config(300, 100, { text_a: { ...base, textAlign: 'center' } }), {});
    const right = await renderSingleCard(config(300, 100, { text_a: { ...base, textAlign: 'right' } }), {});
    const lb = inkBounds(left), cb = inkBounds(center), rb = inkBounds(right);
    assert.ok(lb.left < cb.left && cb.left < rb.left);
    assert.ok(lb.left >= 18 && rb.right <= 262);
    const bold = await renderSingleCard(config(300, 100, { text_a: { ...base, fontWeight: 'bold' } }), {});
    assert.notDeepEqual(left.toBuffer('image/png'), bold.toBuffer('image/png'));
    const blank = await renderSingleCard(config(100, 80, { nick: { x: 0, y: 0, width: 100, height: 80, rotation: 0, showNickBorder: false } }), { nick: '' });
    assert.deepEqual(pixel(blank, 50, 40), [255, 255, 255, 255]);
    assert.ok(blank.getContext('2d').getImageData(0, 0, 100, 80).data.every(value => value === 255));
    const noBorder = await renderSingleCard(config(100, 80, { nick: { x: 10, y: 10, width: 80, height: 60, nickBorderWidth: 0, rotation: 0 } }), { nick: '' });
    assert.ok(noBorder.getContext('2d').getImageData(0, 0, 100, 80).data.every(value => value === 255));
});

test('autofit wraps, fits both dimensions and multiline rendering remains inside its box', async () => {
    const ctx = createCanvas(240, 160).getContext('2d');
    const settings = { fontFamily: 'IMFePIrm29P', autoFit: true, allowMultiline: true, maxFontSize: 70 };
    const layout = layoutText(ctx, 'A very long nickname with many words', settings, 100, 60);
    assert.ok(layout.lines.length > 1);
    assert.ok(layout.width <= 100.001 && layout.height <= 60.001);
    assert.ok(layout.fontSize > 1 && layout.fontSize < 70);
    const single = layoutText(ctx, 'Supercalifragilisticexpialidocious', { ...settings, allowMultiline: false }, 70, 40);
    assert.equal(single.lines.length, 1);
    assert.ok(single.width <= 70.001);
    const cfg = config(240, 160, { text_test: { ...settings, x: 20, y: 20, width: 180, height: 110, text: 'FIRST\nSECOND', fontColor: '#000000', textAlign: 'center' } });
    const bounds = inkBounds(await renderSingleCard(cfg, {}));
    assert.ok(bounds.left >= 19 && bounds.right <= 201 && bounds.top >= 19 && bounds.bottom <= 131);
    assert.ok(bounds.bottom - bounds.top > 40, 'both explicit lines are rendered');
});

test('PNG batch excludes hidden participants, sanitizes both ID and nick, and has deterministic bytes', async t => {
    const dir = fixture(t);
    const cfg = config(40, 30);
    const participants = [{ id: '../../escape', nick: '../bad/name' }, { id: 1, hidden: true }, { id: '../../escape', nick: '../bad/name' }];
    const first = await generateAllPNGs(cfg, participants, path.join(dir, 'first'));
    const second = await generateAllPNGs(cfg, participants, path.join(dir, 'second'));
    assert.equal(first.length, 2);
    assert.notEqual(first[0].file, first[1].file);
    for (let i = 0; i < first.length; i++) {
        assert.equal(path.dirname(first[i].path), path.join(dir, 'first'));
        assert.match(first[i].file, /^id_[a-zA-Z0-9_-]+\.png$/);
        assert.deepEqual(fs.readFileSync(first[i].path), fs.readFileSync(second[i].path));
        const decoded = await loadImage(first[i].path);
        assert.equal(decoded.width, 40);
        assert.equal(decoded.height, 30);
    }
    await assert.rejects(generateAllPNGs(cfg, participants, path.join(dir, 'first')), /EEXIST/);
    assert.equal(fs.readdirSync(path.join(dir, 'first')).length, 2, 'existing successful files are not deleted');
});

test('failed batch rolls back only its own files and concurrent output directories do not collide', async t => {
    const dir = fixture(t);
    const cfg = config(40, 30, { image: { x: 0, y: 0, width: 10, height: 10, showBorder: false } });
    const output = path.join(dir, 'failed');
    await assert.rejects(generateAllPNGs(cfg, [{ id: 1 }, { id: 2, cutie_mark_image_path: path.join(dir, 'missing.png') }], output), /Participant image/);
    assert.deepEqual(fs.readdirSync(output), []);
    const [a, b] = await Promise.all([
        generateAllPNGs(cfg, [{ id: 1 }], path.join(dir, 'a')),
        generateAllPNGs(cfg, [{ id: 1 }], path.join(dir, 'b'))
    ]);
    assert.notEqual(a[0].path, b[0].path);
    assert.deepEqual(fs.readFileSync(a[0].path), fs.readFileSync(b[0].path));
});

test('A4 layout uses actual 300 DPI dimensions, fits exact boundaries and rejects oversized cards', () => {
    const cfg = config(1134, 720);
    const layout = calculateA4Layout(cfg);
    near(layout.cardWidthMM, 96.012);
    near(layout.cardHeightMM, 60.96);
    assert.equal(layout.columns, 2);
    assert.equal(layout.rows, 4);
    assert.equal(layout.perPage, 8);
    const exact = config(1200, 1200);
    const cardMM = 1200 * 25.4 / 300;
    exact.printSettings = { margin: (210 - cardMM * 2) / 2, gap: 0 };
    assert.equal(calculateA4Layout(exact).columns, 2);
    exact.printSettings.margin += 0.001;
    assert.equal(calculateA4Layout(exact).columns, 1);
    assert.throws(() => calculateA4Layout(config(3000, 720)), /does not fit/);
    cfg.printSettings = { margin: 150 };
    assert.throws(() => calculateA4Layout(cfg), /does not fit/);
});

test('PDF is byte deterministic with fixed metadata, real A4 dimensions and unstretched card transforms', async t => {
    const dir = fixture(t);
    const cfg = config(600, 300);
    cfg.printSettings = { showCropMarks: false };
    const people = [{ id: 1 }, { id: 2, hidden: true }];
    const first = await generateA4PDF(cfg, people, path.join(dir, 'one.pdf'));
    const second = await generateA4PDF(cfg, people, path.join(dir, 'two.pdf'));
    const a = fs.readFileSync(first.path), b = fs.readFileSync(second.path);
    assert.deepEqual(a, b);
    assert.equal(first.size, a.length);
    assert.equal(first.pages, 1);
    const text = a.toString('latin1');
    assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 1);
    const media = text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(media);
    near(Number(media[1]), 210 * 72 / 25.4);
    near(Number(media[2]), 297 * 72 / 25.4);
    assert.match(text, /D:20000101000000Z/);
    const matrices = imageMatrices(a);
    assert.equal(matrices.length, 1);
    near(matrices[0][0], 600 * 72 / 300);
    near(Math.abs(matrices[0][1]), 300 * 72 / 300);
    near(matrices[0][0] / Math.abs(matrices[0][1]), 2);
    await assert.rejects(generateA4PDF(cfg, people, first.path), /already exists/);
    assert.deepEqual(fs.readFileSync(first.path), a);
});

test('multipage photo sheets remain byte deterministic with mixed image complexity and blanks', async t => {
    const dir = fixture(t);
    const complex = png(dir, 'complex.png', 1134, 720, ctx => {
        const pixels = ctx.createImageData(1134, 720);
        let seed = 12345;
        for (let i = 0; i < pixels.data.length; i += 4) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            pixels.data[i] = seed & 255;
            pixels.data[i + 1] = (seed >>> 8) & 255;
            pixels.data[i + 2] = (seed >>> 16) & 255;
            pixels.data[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
    });
    const cfg = config(1134, 720, {
        image: { x: 0, y: 0, width: 1134, height: 720, showBorder: false }
    });
    cfg.printSettings = { orientation: 'landscape', blanks: 1, showCropMarks: true };
    const people = Array.from({ length: 6 }, (_, id) => ({
        id, ...(id % 2 === 0 ? { photo_path: complex } : {})
    }));
    const first = await generateA4PDF(cfg, people, path.join(dir, 'photos-one.pdf'));
    const second = await generateA4PDF(cfg, people, path.join(dir, 'photos-two.pdf'));
    assert.equal(first.pages, 2);
    const a = fs.readFileSync(first.path);
    const b = fs.readFileSync(second.path);
    assert.ok(a.equals(b), 'same photo sheet input must produce identical PDF bytes');
});

test('PDF pagination is exact at capacity and one over, including landscape bleed and blanks', async t => {
    const dir = fixture(t);
    const cfg = config(1134, 720);
    cfg.printSettings = { orientation: 'landscape', margin: 5, bleed: 2, gap: 1, showCropMarks: false };
    const layout = calculateA4Layout(cfg);
    const people = Array.from({ length: layout.perPage }, (_, i) => ({ id: i }));
    const exact = await generateA4PDF(cfg, people, null, path.join(dir, 'exact'));
    assert.equal(exact.pages, 1);
    cfg.printSettings.blanks = 1;
    const over = await generateA4PDF(cfg, people, null, path.join(dir, 'over'));
    assert.equal(over.pages, 2);
    const pdf = fs.readFileSync(over.path);
    assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length, 2);
    const matrices = imageMatrices(pdf);
    assert.equal(matrices.length, layout.perPage + 1);
    for (const matrix of matrices) {
        near(matrix[0], 1134 * 72 / 300);
        near(Math.abs(matrix[1]), 720 * 72 / 300);
        assert.ok(matrix[2] >= 5 * 72 / 25.4);
        assert.ok(matrix[3] >= 5 * 72 / 25.4);
    }
    const media = pdf.toString('latin1').match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    near(Number(media[1]), 297 * 72 / 25.4);
    near(Number(media[2]), 210 * 72 / 25.4);
    const blankOnly = await generateA4PDF(cfg, [], path.join(dir, 'blank.pdf'));
    assert.equal(blankOnly.pages, 1);

    const refImg = png(dir, 'ref.png', 100, 100, ctx => {
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(0, 0, 100, 100);
    });
    const refCfg = config(1134, 720, { image: { x: 100, y: 100, width: 200, height: 200, showBorder: false } });
    refCfg.printSettings = { orientation: 'landscape', blanks: 1, blankImage: '' };
    const withoutRef = await generateA4PDF(refCfg, [], path.join(dir, 'blank-no-ref.pdf'));
    refCfg.printSettings.blankImage = refImg;
    const withRef = await generateA4PDF(refCfg, [], path.join(dir, 'blank-with-ref.pdf'));
    assert.equal(withRef.pages, 1);
    assert.equal(fs.readFileSync(withoutRef.path).equals(fs.readFileSync(withRef.path)), false);

    // Fallback image toggle for regular participants without own image
    const pCfg = config(1134, 720, { image: { x: 100, y: 100, width: 200, height: 200, showBorder: false } });
    pCfg.printSettings = { fallbackImage: refImg, fallbackForMissing: true };
    const cardWithFallback = (await renderSingleCard(pCfg, { id: 'p1', nick: 'Test' })).toBuffer('image/png');
    pCfg.printSettings.fallbackForMissing = false;
    const cardWithoutFallback = (await renderSingleCard(pCfg, { id: 'p1', nick: 'Test', cutie_mark_image_path: refImg })).toBuffer('image/png');
    assert.equal(cardWithFallback.equals(cardWithoutFallback), false);
});

test('invalid inputs fail explicitly and asset failures never leave a PDF', async t => {
    const dir = fixture(t);
    const cfg = config();
    await assert.rejects(renderSingleCard(null, {}), /template/i);
    await assert.rejects(renderSingleCard(config(0, 10), {}), /positive/);
    await assert.rejects(renderSingleCard(config(1.5, 10), {}), /integer/);
    await assert.rejects(renderSingleCard(cfg, null), /participant/i);
    for (const people of [[], [{ hidden: true }]]) {
        await assert.rejects(generateAllPNGs(cfg, people, path.join(dir, 'png')), /No visible participants/);
        await assert.rejects(generateA4PDF(cfg, people, path.join(dir, 'empty.pdf')), /No visible participants/);
    }
    await assert.rejects(generateAllPNGs(cfg, null, dir), /array/);
    await assert.rejects(generateAllPNGs(cfg, [null], dir), /object/);
    cfg.printSettings = { gap: -1 };
    assert.throws(() => calculateA4Layout(cfg), /gap/i);
    cfg.printSettings = { blanks: 0.5 };
    await assert.rejects(generateA4PDF(cfg, [], path.join(dir, 'bad.pdf')), /integer/);
    cfg.printSettings = {};
    cfg.template.background = path.join(dir, 'missing.png');
    const target = path.join(dir, 'failed.pdf');
    await assert.rejects(generateA4PDF(cfg, [{ id: 1 }], target), /Background/);
    assert.equal(fs.existsSync(target), false);
});
