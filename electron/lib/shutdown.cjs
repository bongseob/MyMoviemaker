const resources = new Set();
const pending = new Set();
let shuttingDown = false;
let cleanup;

async function launchManagedBrowser(launch) {
    if (shuttingDown) throw new Error('Application is shutting down.');
    const task = Promise.resolve().then(launch);
    pending.add(task);
    try {
        const browser = await task;
        resources.add(browser);
        browser.once('disconnected', () => resources.delete(browser));
        browser.once('close', () => resources.delete(browser));
        if (shuttingDown) {
            await browser.close();
            throw new Error('Application is shutting down.');
        }
        return browser;
    } finally {
        pending.delete(task);
    }
}

function closeManagedBrowsers() {
    shuttingDown = true;
    cleanup ||= (async () => {
        await Promise.allSettled([...pending]);
        await Promise.allSettled([...resources].map(browser => browser.close()));
        resources.clear();
    })();
    return cleanup;
}

module.exports = { launchManagedBrowser, closeManagedBrowsers };
