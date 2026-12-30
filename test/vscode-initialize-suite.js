'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const core = require('../lib/core');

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

async function run() {
    const root = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    assert.ok(root, 'test project path must be provided');
    const extension = vscode.extensions.getExtension('local.view-contracts');
    assert.ok(extension, 'development extension should be discoverable');
    const api = await extension.activate();
    const initial = await waitFor(() => {
        const current = api.getSnapshot();
        return current.apps.length === 1 && current.lastResult ? current : null;
    }, 15000, 'initial check');
    assert.equal(initial.lastResult.status, 'ok', initial.lastResult.summary);
    const beforeKind = initial.apps[0].project.kind;
    const manifestPath = path.join(root, '.view-contracts.json');

    if (beforeKind === 'legacy') {
        const target = await vscode.commands.executeCommand('viewContracts.initialize', root);
        assert.equal(target.toLowerCase(), path.resolve(root).toLowerCase());
    }
    assert.equal(fs.existsSync(manifestPath), true, 'initialize should create .view-contracts.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.schemaVersion, 1);
    assert.ok(manifest.contracts && typeof manifest.contracts === 'object');
    assert.ok(Object.keys(manifest.contracts.views || {}).length > 0, 'legacy contracts should be exported');
    assert.ok(manifest.sources.length > 0, 'sources should be discovered/exported');
    assert.ok(manifest.templates.length > 0, 'template roots should be discovered/exported');

    let after;
    try {
        after = await waitFor(() => {
            const current = api.getSnapshot();
            return current.apps.length === 1
                && current.apps[0].project
                && current.apps[0].project.kind === 'manifest'
                && current.apps[0].project.error === null
                && current.lastResult
                && current.lastResult.status === 'ok'
                ? current
                : null;
        }, 15000, 'manifest project to be reloaded and its hints synced');
    } catch (error) {
        console.log('SNAPSHOT_ON_INIT_FAILURE ' + JSON.stringify(api.getSnapshot(), null, 2));
        throw error;
    }
    assert.equal(after.lastResult.status, 'ok', after.lastResult.summary);
    assert.ok(after.lastResult.templates >= 4);
    assert.equal(core.readProject(root).kind, 'manifest');
    assert.equal(core.readProject(root).error, null);

    const checked = await vscode.commands.executeCommand('viewContracts.check', root);
    assert.equal(checked.status, 'ok', checked.summary);

    console.log('VSCODE_INITIALIZE_OK ' + JSON.stringify({
        root,
        beforeKind,
        afterKind: after.apps[0].project.kind,
        templates: after.lastResult.templates,
        calls: after.lastResult.calls,
        sources: manifest.sources,
        templateRoots: manifest.templates,
        contractGroups: Object.keys(manifest.contracts.views || {}),
    }));
}

module.exports = { run };
