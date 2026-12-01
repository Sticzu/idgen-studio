'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');

function isNixOS() {
    if (process.platform !== 'linux') return false;
    if (process.env.IN_NIX_SHELL) return true;
    return fs.existsSync('/etc/NIXOS');
}

function findInPath(cmd, envPath = process.env.PATH || '') {
    const dirs = envPath.split(path.delimiter).filter(Boolean);
    for (const dir of dirs) {
        const full = path.join(dir, cmd);
        try {
            fs.accessSync(full, fs.constants.X_OK);
            if (fs.statSync(full).isFile()) return full;
        } catch {
            // continue searching PATH
        }
    }
    return null;
}

function resolveElectronBinary({ nix = isNixOS(), envPath = process.env.PATH || '', resolveLocal = () => require('electron') } = {}) {
    if (nix) {
        const systemElectron = findInPath('electron', envPath);
        if (systemElectron) return systemElectron;
    }

    try {
        const localElectron = resolveLocal();
        if (typeof localElectron === 'string' && localElectron.length > 0) {
            return localElectron;
        }
    } catch {
        // Fallback to PATH if local electron package is not installed
    }

    const fallback = findInPath(process.platform === 'win32' ? 'electron.exe' : 'electron', envPath);
    if (fallback) return fallback;

    return null;
}

function hasUsableSuidSandbox(electronBin) {
    if (!electronBin) return false;
    const sandboxPath = path.join(path.dirname(electronBin), 'chrome-sandbox');
    try {
        const stat = fs.statSync(sandboxPath);
        return stat.uid === 0 && (stat.mode & 0o4000) !== 0;
    } catch {
        return false;
    }
}

function buildElectronArgs({
    platform = process.platform,
    electronBin = null,
    userArgs = [],
    env = process.env,
    uid = typeof process.getuid === 'function' ? process.getuid() : null,
    suidSandboxOk = null
} = {}) {
    const args = [ROOT_DIR];
    const hasFlag = flag => userArgs.includes(flag);

    if (platform === 'linux') {
        const useSandbox = env.IDGEN_USE_SANDBOX === '1';
        const sandboxReady = suidSandboxOk !== null ? suidSandboxOk : hasUsableSuidSandbox(electronBin);
        if (!useSandbox && (uid === 0 || !sandboxReady) && !hasFlag('--no-sandbox')) {
            args.push('--no-sandbox');
        }
        if (!hasFlag('--disable-dev-shm-usage')) {
            args.push('--disable-dev-shm-usage');
        }
        if (env.IDGEN_NO_GPU === '1' && !hasFlag('--disable-gpu')) {
            args.push('--disable-gpu');
        }
    }

    args.push(...userArgs);
    return args;
}

function main() {
    const userArgs = process.argv.slice(2);
    const infoOnly = userArgs.some(a => a === '--version' || a === '-v' || a === '--help' || a === '-h');

    if (process.platform === 'linux' && !infoOnly && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
        console.error(
            'Błąd: Brak serwera graficznego (DISPLAY ani WAYLAND_DISPLAY nie są ustawione).\n' +
            'Aby uruchomić sam serwer WWW bez okna Electrona, użyj: npm run serve'
        );
        process.exit(1);
    }

    const electronBin = resolveElectronBinary();
    if (!electronBin) {
        console.error(
            'Błąd: Nie znaleziono binarnego pliku Electron.\n' +
            'Uruchom "npm install" w katalogu projektu, aby zainstalować zależności.'
        );
        process.exit(1);
    }

    const args = buildElectronArgs({ electronBin, userArgs });
    const child = spawn(electronBin, args, {
        cwd: ROOT_DIR,
        stdio: 'inherit',
        env: process.env
    });

    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.on(signal, () => {
            if (!child.killed) {
                try { child.kill(signal); } catch {}
            }
        });
    }

    child.on('error', err => {
        console.error('Nie udało się uruchomić Electrona:', err.message);
        process.exit(1);
    });

    child.on('exit', (code, signal) => {
        if (signal) {
            process.kill(process.pid, signal);
            return;
        }
        process.exit(code ?? 0);
    });
}

if (require.main === module) {
    main();
}

module.exports = {
    isNixOS,
    findInPath,
    resolveElectronBinary,
    hasUsableSuidSandbox,
    buildElectronArgs
};
