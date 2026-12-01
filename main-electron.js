'use strict';

const { app, BrowserWindow, dialog, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { startServer } = require('./server');

if (process.platform === 'linux') {
    if (process.env.IDGEN_USE_SANDBOX !== '1') {
        app.commandLine.appendSwitch('no-sandbox');
    }
    app.commandLine.appendSwitch('disable-dev-shm-usage');
    if (process.env.IDGEN_NO_GPU === '1') {
        app.disableHardwareAcceleration();
    }
}

let serviceOrigin;
let mainWindow;
let embeddedServer = null;
const partition = 'idgen-desktop';

const webPreferences = {
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    webviewTag: false,
    partition
};

function isLocalURL(value) {
    try {
        return new URL(value).origin === serviceOrigin;
    } catch {
        return false;
    }
}

app.on('web-contents-created', (_event, contents) => {
    const restrictNavigation = (event, url) => {
        if (!isLocalURL(url)) event.preventDefault();
    };
    contents.on('will-navigate', restrictNavigation);
    contents.on('will-redirect', restrictNavigation);
    contents.on('will-frame-navigate', event => {
        if (!isLocalURL(event.url)) event.preventDefault();
    });
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
        const inheritedBlank = url === 'about:blank' && isLocalURL(contents.getURL());
        if (!isLocalURL(url) && !inheritedBlank) return { action: 'deny' };
        return {
            action: 'allow',
            overrideBrowserWindowOptions: { webPreferences: { ...webPreferences } }
        };
    });
});

async function createWindow() {
    const iconPath = path.join(__dirname, 'img', 'icon.png');
    mainWindow = new BrowserWindow({
        width: 1440,
        height: 900,
        minWidth: 1100,
        minHeight: 700,
        title: 'IDGen Studio v0.3.0',
        ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
        backgroundColor: '#08090d',
        webPreferences: { ...webPreferences }
    });
    mainWindow.on('closed', () => { mainWindow = null; });
    await mainWindow.loadURL(serviceOrigin + '/');
}

app.whenReady().then(async () => {
    if (process.env.IDGEN_APP_ORIGIN) {
        const service = new URL(process.env.IDGEN_APP_ORIGIN);
        serviceOrigin = service.origin;
    } else {
        // Wbudowany lekki serwer Node.js (działa w 100% natywnie na Windows / Linux / macOS)
        const port = parseInt(process.env.PORT || process.env.IDGEN_PORT || '0', 10);
        const started = await startServer(port, '127.0.0.1');
        embeddedServer = started.server;
        serviceOrigin = `http://127.0.0.1:${started.port}`;
    }

    const browserSession = session.fromPartition(partition);
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    browserSession.setPermissionCheckHandler(() => false);
    browserSession.on('will-download', (event, item) => {
        if (!isLocalURL(item.getURL()) && !/^data:(image\/png|application\/pdf)[;,]/i.test(item.getURL()) && !item.getURL().startsWith('blob:')) {
            event.preventDefault();
            return;
        }
        item.setSaveDialogOptions({
            defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename()))
        });
    });

    await createWindow();
}).catch(error => {
    dialog.showErrorBox('IDGen could not start', error.message);
    app.exit(1);
});

app.on('window-all-closed', () => {
    if (embeddedServer) {
        try { embeddedServer.close(); } catch (e) {}
    }
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
        if (embeddedServer) {
            try { embeddedServer.close(); } catch (e) {}
        }
        app.quit();
    });
}
