'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../server');

const root = path.resolve(__dirname, '..');
let dir, server, origin, config, participants;

const json = async (route, body) => fetch(origin + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
});

before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idgen-node-api-'));
    config = JSON.parse(fs.readFileSync(path.join(root, 'data/config.json')));
    participants = JSON.parse(fs.readFileSync(path.join(root, 'data/database.json'))).slice(0, 2);
    participants[0].custom_registration_field = 'preserve-me';
    participants.push({ id: 'hidden-fixture', nick: 'Private', vip: 'Nie', hidden: true, custom: 'keep' });
    
    fs.mkdirSync(path.join(dir, 'templates'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'exports'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
    fs.writeFileSync(path.join(dir, 'database.json'), JSON.stringify(participants));

    process.env.IDGEN_DATA_DIR = dir;
    const started = await startServer(0, '127.0.0.1');
    server = started.server;
    origin = `http://127.0.0.1:${started.port}`;
});

after(async () => {
    if (server) {
        await new Promise(r => server.close(r));
    }
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('public HTTP server responds immediately without password or authentication', async () => {
    for (const route of ['/api/config.php', '/api/participants.php', '/api/fonts.php', '/']) {
        const res = await fetch(origin + route);
        assert.equal(res.status, 200, route);
    }
});

test('router returns 404 for missing files and traversal attempts', async () => {
    for (const route of ['/missing.png', '/%2e%2e/server.js', '/.git/config', '/data/config.json']) {
        const res = await json(route);
        assert.equal(res.status, 404, route);
    }
});

test('participant listing excludes hidden entries and retains arbitrary fields', async () => {
    const res = await json('/api/participants.php?action=load');
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.participants.length, 2);
    assert.equal(data.participants[0].custom_registration_field, 'preserve-me');
    assert.ok(!data.participants.some(p => p.hidden));
});

test('saving nick and VIP updates database and survives reload', async () => {
    const edits = participants.slice(0, 2).map(p => ({ ...p }));
    edits[0].nick = 'Zaktualizowany Nick';
    edits[0].vip = 'Tak';
    const res = await json('/api/config.php', { action: 'save', config, participants: edits });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).success, true);

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'database.json')));
    assert.equal(saved[0].nick, 'Zaktualizowany Nick');
    assert.equal(saved[0].vip, 'Tak');
    assert.equal(saved[0].custom_registration_field, 'preserve-me');

    const loaded = await (await json('/api/participants.php')).json();
    assert.equal(loaded.participants[0].nick, 'Zaktualizowany Nick');
});

test('preview returns image/png bytes with same-engine rendering', async () => {
    const p = { ...participants[0], nick: 'Live preview test' };
    const preview = await json('/api/preview.php', { config, participant: p });
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await preview.arrayBuffer());
    assert.ok(bytes.length > 1000);
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('render-js action single and action pdf work deterministically', async () => {
    const p = { ...participants[0], nick: 'Single render test' };
    const singleRes = await json('/api/render-js.php?action=single', { config, participants: [p] });
    assert.equal(singleRes.status, 200);
    const singleData = await singleRes.json();
    assert.equal(singleData.success, true);
    assert.equal(singleData.files.length, 1);

    const pdfRes = await json('/api/render-js.php?action=pdf', { config, participants: [p] });
    assert.equal(pdfRes.status, 200);
    const pdfData = await pdfRes.json();
    assert.equal(pdfData.success, true);
    assert.ok(pdfData.pdfUrl);

    const blanksConfig = structuredClone(config);
    blanksConfig.printSettings = { ...(blanksConfig.printSettings || {}), blanks: 2 };
    const blanksRes = await json('/api/render-js.php?action=all', { config: blanksConfig, participants: [] });
    assert.equal(blanksRes.status, 200);
    const blanksData = await blanksRes.json();
    assert.equal(blanksData.success, true);
    assert.equal(blanksData.files.length, 0);
    assert.ok(blanksData.pdfUrl);
});

test('download a4pdf returns binary application/pdf', async () => {
    const res = await fetch(origin + '/api/download.php?action=a4pdf');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-');
});

test('download zip returns valid ZIP archive with generated cards', async () => {
    const res = await fetch(origin + '/api/download.php?action=zip');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/zip');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 4).toString('hex'), '504b0304'); // PK\x03\x04 signature
});

test('font list returns engine supported fonts and aliases', async () => {
    const res = await json('/api/fonts.php');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(Object.keys(data.fonts).length >= 3);
    assert.ok(data.aliases);
});
