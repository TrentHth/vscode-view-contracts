'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const core = require('../lib/core');
const { projectPaths } = require('./fixture');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeoutMs = 15000, label = 'condition') {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
        last = await fn();
        if (last) {
            return last;
        }
        await sleep(80);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

function diagnosticsFor(uri) {
    return vscode.languages.getDiagnostics(uri).filter((item) => item.source === 'View Contracts');
}

async function run() {
    const workspaceRoot = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    assert.ok(workspaceRoot, 'multi-app workspace path must be provided');
    const extension = vscode.extensions.getExtension('local.view-contracts');
    const api = await extension.activate();

    const expected = ['app-a', 'app-b'].map((name) => path.join(workspaceRoot, name).toLowerCase()).sort();
    const initial = await waitFor(() => {
        const current = api.getSnapshot();
        return current.apps.length === 2 && current.apps.every((app) => app.lastResult) ? current : null;
    }, 15000, 'both contract apps to finish their initial checks');
    assert.deepEqual(initial.apps.map((app) => app.appRoot.toLowerCase()).sort(), expected);
    assert.ok(initial.apps.every((app) => app.lastResult.status === 'ok'), JSON.stringify(initial.apps.map((app) => app.lastResult && app.lastResult.status)));
    assert.ok(initial.apps.every((app) => app.preflight && app.preflight.ok));
    assert.ok(initial.apps.every((app) => app.lastResult.templates === 4 && app.lastResult.calls === 2));
    assert.match(initial.statusText, /View Contracts \(2\)/);

    const roots = initial.apps.map((app) => app.appRoot);
    const before = new Map(roots.map((root) => [root, core.fingerprint(root)]));
    const checked = await vscode.commands.executeCommand('viewContracts.check');
    assert.ok(Array.isArray(checked) && checked.length === 2, 'check command should return one result per app');
    assert.ok(checked.every((result) => result.status === 'ok'));
    for (const root of roots) {
        assert.equal(core.fingerprint(root), before.get(root), 'check must stay read-only for every app');
    }

    const appA = roots.find((root) => root.toLowerCase().endsWith('app-a'));
    const appB = roots.find((root) => root.toLowerCase().endsWith('app-b'));
    const templateA = projectPaths(appA).templateAbsolute;
    const original = fs.readFileSync(templateA, 'utf8');
    const uriA = vscode.Uri.file(templateA);
    try {
        fs.writeFileSync(templateA, original.replace('@var string $greeting', '@var int $greeting'));
        const stale = await waitFor(() => {
            const current = api.getSnapshot();
            const a = current.apps.find((app) => app.appRoot === appA);
            const b = current.apps.find((app) => app.appRoot === appB);
            return a && b && a.lastResult && a.lastResult.status === 'issues' && b.lastResult && b.lastResult.status === 'ok' ? current : null;
        }, 8000, 'watcher to report a stale hint in app-a only');
        assert.match(stale.statusText, /View Contracts: 1/);
        assert.equal(diagnosticsFor(uriA).length, 1);
        assert.equal(String(diagnosticsFor(uriA)[0].code), 'VC201');
        assert.equal(core.fingerprint(appB), before.get(appB), 'app-b must not be touched');

        const synced = await api.syncAll(appA);
        assert.equal(synced.status, 'ok');
        const recovered = await waitFor(() => {
            const current = api.getSnapshot();
            const a = current.apps.find((app) => app.appRoot === appA);
            return a && a.lastResult && a.lastResult.status === 'ok' ? current : null;
        }, 5000, 'app-a to recover after targeted sync');
        assert.match(recovered.statusText, /View Contracts \(2\)/);
        assert.equal(diagnosticsFor(uriA).length, 0);
        assert.equal(fs.readFileSync(templateA, 'utf8'), original);
        assert.equal(core.fingerprint(appB), before.get(appB));
        const appAFingerprintAfterSync = core.fingerprint(appA);

        const syncedAll = await api.syncAll();
        assert.ok(Array.isArray(syncedAll) && syncedAll.length === 2);
        assert.ok(syncedAll.every((result) => result.status === 'ok'));
        for (const root of roots) {
            const expectedFingerprint = root === appA ? appAFingerprintAfterSync : before.get(root);
            assert.equal(core.fingerprint(root), expectedFingerprint, 'sync of current apps must not rewrite templates');
        }

        console.log('VSCODE_MULTI_OK ' + JSON.stringify({
            apps: roots,
            outputProtocol: initial.apps.map((app) => app.outputFormat),
            status: initial.statusText,
            targetedSyncRestored: true,
            fingerprintsUnchanged: true,
        }));
    } finally {
        fs.writeFileSync(templateA, original);
    }
}

module.exports = { run };
