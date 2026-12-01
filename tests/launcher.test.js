'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { resolveElectronBinary, buildElectronArgs } = require('../scripts/start-electron');

const rootDir = path.resolve(__dirname, '..');

test('resolveElectronBinary uses local electron on non-NixOS Linux', () => {
    const bin = resolveElectronBinary({
        nix: false,
        envPath: '',
        resolveLocal: () => '/app/node_modules/electron/dist/electron'
    });
    assert.equal(bin, '/app/node_modules/electron/dist/electron');
});

test('buildElectronArgs adds --no-sandbox and --disable-dev-shm-usage on Linux without SUID sandbox', () => {
    const args = buildElectronArgs({
        platform: 'linux',
        electronBin: '/app/node_modules/electron/dist/electron',
        userArgs: [],
        env: {},
        uid: 1000,
        suidSandboxOk: false
    });
    assert.deepEqual(args, [rootDir, '--no-sandbox', '--disable-dev-shm-usage']);
});

test('buildElectronArgs omits --no-sandbox on Linux when SUID sandbox is usable and non-root', () => {
    const args = buildElectronArgs({
        platform: 'linux',
        electronBin: '/usr/bin/electron',
        userArgs: [],
        env: {},
        uid: 1000,
        suidSandboxOk: true
    });
    assert.deepEqual(args, [rootDir, '--disable-dev-shm-usage']);
});

test('buildElectronArgs forces --no-sandbox for root even if SUID sandbox exists', () => {
    const args = buildElectronArgs({
        platform: 'linux',
        electronBin: '/usr/bin/electron',
        userArgs: [],
        env: {},
        uid: 0,
        suidSandboxOk: true
    });
    assert.deepEqual(args, [rootDir, '--no-sandbox', '--disable-dev-shm-usage']);
});

test('buildElectronArgs respects IDGEN_USE_SANDBOX=1 and IDGEN_NO_GPU=1 without duplicating user flags', () => {
    const args = buildElectronArgs({
        platform: 'linux',
        electronBin: '/app/electron',
        userArgs: ['--disable-dev-shm-usage', '--custom-flag'],
        env: { IDGEN_USE_SANDBOX: '1', IDGEN_NO_GPU: '1' },
        uid: 1000,
        suidSandboxOk: false
    });
    assert.deepEqual(args, [rootDir, '--disable-gpu', '--disable-dev-shm-usage', '--custom-flag']);
});

test('buildElectronArgs does not add Linux flags on win32 or darwin', () => {
    for (const platform of ['win32', 'darwin']) {
        const args = buildElectronArgs({
            platform,
            electronBin: 'electron',
            userArgs: ['--inspect'],
            env: {}
        });
        assert.deepEqual(args, [rootDir, '--inspect']);
    }
});
