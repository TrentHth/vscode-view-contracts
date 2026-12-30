'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');
const core = require('../lib/core');
const { projectPaths } = require('./fixture');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeoutMs = 10000, label = 'condition') {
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

async function viewLenses(uri) {
    return waitFor(async () => {
        const lenses = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', uri) || [];
        const ours = lenses.filter((lens) => lens.command && String(lens.command.command || '').startsWith('viewContracts.'));
        return ours.length > 0 ? ours : null;
    }, 10000, 'View Contracts CodeLens');
}

async function run() {
    const root = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    assert.ok(root, 'test project path must be provided');
    const paths = projectPaths(root);
    const extension = vscode.extensions.getExtension('local.view-contracts');
    assert.ok(extension, 'development extension should be discoverable');
    const api = await extension.activate();
    assert.ok(api && typeof api.check === 'function', 'extension should expose a small test API');

    const snapshot = await waitFor(() => {
        const current = api.getSnapshot();
        return current.lastResult ? current : null;
    }, 15000, 'initial contract check');
    assert.equal(snapshot.apps.length, 1, 'single fixture/supplied project should yield one app');
    assert.equal(snapshot.appRoot.toLowerCase(), path.resolve(root).toLowerCase());
    assert.equal(snapshot.apps[0].project.kind, paths.kind);
    assert.ok(snapshot.preflight && snapshot.preflight.ok, JSON.stringify(snapshot.preflight));
    assert.ok(snapshot.preflight.versionId >= core.MIN_PHP_VERSION_ID);
    assert.ok(snapshot.php && snapshot.php.command);
    assert.equal(snapshot.lastResult.status, 'ok', snapshot.lastResult.summary);
    assert.match(snapshot.lastResult.summary, /\d+ templates up to date; \d+ View::render calls matched/);
    assert.match(snapshot.statusText, /View Contracts/);
    assert.equal(snapshot.lastResult.durationMs < sectionTimeout(), true, 'initial check should be quick');
    assert.equal(snapshot.structured, true, 'the extension should always use the bundled JSON checker');

    const ownDiagnostics = vscode.languages.getDiagnostics()
        .flatMap(([, list]) => list)
        .filter((item) => item.source === 'View Contracts');
    assert.equal(ownDiagnostics.length, 0, 'clean project should have no View Contracts diagnostics');

    const commands = await vscode.commands.getCommands(true);
    for (const name of ['viewContracts.check', 'viewContracts.syncAll', 'viewContracts.openContract']) {
        assert.ok(commands.includes(name), `command should be registered: ${name}`);
    }

    const beforeFingerprint = core.fingerprint(root);
    const checked = await vscode.commands.executeCommand('viewContracts.check');
    assert.equal(checked.status, 'ok');
    assert.equal(core.fingerprint(root), beforeFingerprint, 'check command must remain read-only');

    const controller = await vscode.workspace.openTextDocument(vscode.Uri.file(paths.controllerAbsolute));
    await vscode.window.showTextDocument(controller, { preview: true });
    const controllerLenses = await viewLenses(controller.uri);
    assert.ok(controllerLenses.some((lens) => String(lens.command.title).includes('dashboard')), 'controller CodeLens should show the view contract');
    assert.ok(controllerLenses.every((lens) => lens.command.command === 'viewContracts.openTemplate'), 'controller CodeLens should open the template');

    const template = await vscode.workspace.openTextDocument(vscode.Uri.file(paths.templateAbsolute));
    await vscode.window.showTextDocument(template, { preview: true });
    const templateLenses = await viewLenses(template.uri);
    assert.ok(templateLenses.some((lens) => lens.command.command === 'viewContracts.check' && String(lens.command.title).includes('@var')), 'clean template should show synced hint state');

    // Calling sync on the already-synced project should update zero files.
    const synced = await api.syncAll();
    assert.equal(synced.status, 'ok');
    assert.equal(core.fingerprint(root), beforeFingerprint, 'sync of an already-synced project must not rewrite templates');

    console.log('VSCODE_INTEGRATION_OK ' + JSON.stringify({
        appRoot: snapshot.appRoot,
        projectKind: paths.kind,
        php: snapshot.php.command,
        phpVersion: snapshot.preflight.version,
        outputProtocol: snapshot.structured ? 'json' : 'text',
        locale: snapshot.locale,
        initialCheckMs: snapshot.lastResult.durationMs,
        statusText: snapshot.statusText,
        controllerLenses: controllerLenses.map((lens) => String(lens.command.title)),
        templateLenses: templateLenses.map((lens) => String(lens.command.title)),
        projectFingerprintUnchanged: true,
    }));
}

function sectionTimeout() {
    return 4000;
}

module.exports = { run };
