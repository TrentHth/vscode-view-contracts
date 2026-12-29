'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FIXTURE_ROOT = path.join(__dirname, 'fixtures', 'app');
const COMPANION_TOOL = path.resolve(__dirname, '..', 'companion', 'tools', 'view-contracts.php');

/** Copy the self-contained fixture to a temp dir and install the companion tool. */
function prepareFixture(options = {}) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-fixture-'));
    const app = path.join(base, 'app');
    fs.cpSync(FIXTURE_ROOT, app, { recursive: true });
    fs.mkdirSync(path.join(app, 'tools'), { recursive: true });
    fs.copyFileSync(COMPANION_TOOL, path.join(app, 'tools', 'view-contracts.php'));

    const phpPath = options.phpPath ?? process.env.VIEW_CONTRACTS_TEST_PHP ?? '';
    const outputFormat = options.outputFormat ?? process.env.VIEW_CONTRACTS_TEST_FORMAT ?? '';
    const settings = { 'viewContracts.debounceMs': 80 };
    if (phpPath) {
        settings['viewContracts.phpPath'] = phpPath;
    }
    if (outputFormat) {
        settings['viewContracts.outputFormat'] = outputFormat;
    }
    fs.mkdirSync(path.join(app, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(app, '.vscode', 'settings.json'), JSON.stringify(settings, null, 2));
    return { base, app, phpPath };
}

function cleanupFixture(base) {
    if (!base) {
        return;
    }
    const resolved = path.resolve(base);
    const tempRoot = path.resolve(os.tmpdir());
    if (!resolved.toLowerCase().startsWith(tempRoot.toLowerCase() + path.sep)) {
        throw new Error(`Refusing to remove non-temp directory: ${resolved}`);
    }
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** One temp workspace containing two independent contract apps. */
function prepareMultiFixture(options = {}) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-multi-fixture-'));
    const apps = [];
    for (const name of ['app-a', 'app-b']) {
        const app = path.join(base, name);
        fs.cpSync(FIXTURE_ROOT, app, { recursive: true });
        fs.mkdirSync(path.join(app, 'tools'), { recursive: true });
        fs.copyFileSync(COMPANION_TOOL, path.join(app, 'tools', 'view-contracts.php'));
        apps.push(app);
    }
    const phpPath = options.phpPath ?? process.env.VIEW_CONTRACTS_TEST_PHP ?? '';
    const outputFormat = options.outputFormat ?? process.env.VIEW_CONTRACTS_TEST_FORMAT ?? '';
    const settings = { 'viewContracts.debounceMs': 80 };
    if (phpPath) {
        settings['viewContracts.phpPath'] = phpPath;
    }
    if (outputFormat) {
        settings['viewContracts.outputFormat'] = outputFormat;
    }
    fs.mkdirSync(path.join(base, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(base, '.vscode', 'settings.json'), JSON.stringify(settings, null, 2));
    return { base, apps, phpPath };
}

module.exports = { FIXTURE_ROOT, COMPANION_TOOL, prepareFixture, prepareMultiFixture, cleanupFixture };
