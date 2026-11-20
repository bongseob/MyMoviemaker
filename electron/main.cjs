const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { loadEnvironment } = require('./lib/env.cjs');
const { installProcessSafety } = require('./lib/process-safety.cjs');
const { writeAppLog } = require('./lib/logger.cjs');
const { createWindow } = require('./window.cjs');
const { registerIpcHandlers } = require('./ipc/index.cjs');
const { closeManagedBrowsers } = require('./lib/shutdown.cjs');

let quitting = false;
let cleanupComplete = false;

app.on('before-quit', (event) => {
    if (cleanupComplete) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    writeAppLog(app, 'closing automation browsers');
    const timeout = setTimeout(() => app.exit(0), 10000);
    closeManagedBrowsers().finally(() => {
        clearTimeout(timeout);
        cleanupComplete = true;
        app.quit();
    });
});

app.disableHardwareAcceleration();
installProcessSafety(app);
loadEnvironment(app);
writeAppLog(app, 'main loaded', { isPackaged: app.isPackaged, appPath: app.getAppPath() });

const isDev = !app.isPackaged;

app.whenReady().then(() => {
    writeAppLog(app, 'app ready');
    createWindow({ app, isDev });
    writeAppLog(app, 'window creation requested');
    registerIpcHandlers({ ipcMain, dialog, app, isDev });
    writeAppLog(app, 'ipc registered');

    app.on('activate', function () {
        if (!quitting && BrowserWindow.getAllWindows().length === 0) createWindow({ app, isDev });
    });
});

app.on('window-all-closed', function () {
    app.quit();
});
