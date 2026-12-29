'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const core = require('../lib/core');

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

function ownDiagnostics(uri) {
    return vscode.languages.getDiagnostics(uri).filter((item) => item.source === 'View Contracts');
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
    const extension = vscode.extensions.getExtension('local.view-contracts');
    assert.ok(extension, 'development extension should be discoverable');
    const api = await extension.activate();
    const initial = await waitFor(() => {
        const current = api.getSnapshot();
        return current.lastResult ? current : null;
    }, 15000, 'initial contract check on temp copy');
    assert.equal(initial.lastResult.status, 'ok', initial.lastResult.summary);
    assert.ok(initial.php && initial.php.command);
    assert.ok(initial.preflight && initial.preflight.ok, JSON.stringify(initial.preflight));
    const protocol = initial.structured ? 'json' : 'text';

    const templatePath = path.join(root, 'templates', 'dashboard.php');
    const controllerPath = path.join(root, 'src', 'Controllers', 'DashboardController.php');
    const originalTemplate = fs.readFileSync(templatePath, 'utf8');
    const originalController = fs.readFileSync(controllerPath, 'utf8');
    const templateUri = vscode.Uri.file(templatePath);
    const controllerUri = vscode.Uri.file(controllerPath);
    try {
        // Scenario A: template hint is stale on disk. The watcher should notice without saving in the editor.
        const brokenTemplate = originalTemplate.replace('@var string $greeting', '@var int $greeting');
        assert.notEqual(brokenTemplate, originalTemplate);
        fs.writeFileSync(templatePath, brokenTemplate);
        const stale = await waitFor(() => {
            const current = api.getSnapshot();
            return current.lastResult && current.lastResult.status === 'issues' ? current : null;
        }, 8000, 'watcher to report stale @var hint');
        console.log('STEP stale detected', protocol, stale.lastResult.status, stale.statusText);
        assert.deepEqual(stale.lastResult.staleTemplates, ['templates/dashboard.php']);
        assert.equal(stale.lastResult.issues.length, 1);
        assert.match(stale.statusText, /View Contracts: 1/);

        const staleDiagnostics = ownDiagnostics(templateUri);
        assert.equal(staleDiagnostics.length, 1);
        assert.equal(String(staleDiagnostics[0].code), 'VC201');
        assert.equal(staleDiagnostics[0].severity, vscode.DiagnosticSeverity.Warning);
        assert.equal(staleDiagnostics[0].range.start.line, core.findMarkerLine(brokenTemplate));
        assert.match(staleDiagnostics[0].message, /stale|过期/i);

        const templateDoc = await vscode.workspace.openTextDocument(templateUri);
        await vscode.window.showTextDocument(templateDoc, { preview: true });
        const staleLens = await viewLenses(templateUri);
        console.log('STEP stale lenses', staleLens.map((lens) => lens.command.command + ':' + lens.command.title));
        assert.ok(staleLens.some((lens) => lens.command.command === 'viewContracts.syncAll' && String(lens.command.title).includes('@var')));

        const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', templateUri, staleDiagnostics[0].range) || [];
        console.log('STEP got actions', actions.map((action) => action.title));
        assert.ok(actions.some((action) => /sync|同步/i.test(String(action.title)) && String(action.title).includes('@var')), 'quick fix should offer hint sync');

        const synced = await vscode.commands.executeCommand('viewContracts.syncAll');
        console.log('STEP sync returned', synced && synced.status);
        assert.equal(synced.status, 'ok');
        assert.equal(fs.readFileSync(templatePath, 'utf8'), originalTemplate, 'sync should regenerate only the marked hint block');
        await waitFor(() => ownDiagnostics(templateUri).length === 0 ? true : null, 5000, 'stale diagnostic to clear after sync');
        const healthy = await waitFor(() => {
            const current = api.getSnapshot();
            return current.lastResult && current.lastResult.status === 'ok' ? current : null;
        }, 5000, 'healthy status after sync');
        assert.match(healthy.statusText, /View Contracts/);

        // Scenario B: controller key drift. Expect real error diagnostics on the render call line.
        const brokenController = originalController.replace("'greeting' => $greeting,", "'greetingTypo' => $greeting,");
        assert.notEqual(brokenController, originalController);
        fs.writeFileSync(controllerPath, brokenController);
        const drift = await vscode.commands.executeCommand('viewContracts.check');
        console.log('STEP drift returned', protocol, drift && drift.status);
        assert.equal(drift.status, 'error');
        assert.deepEqual(drift.issues.map((item) => item.code).sort(), ['VC101', 'VC102']);
        const driftDiagnostics = ownDiagnostics(controllerUri);
        assert.equal(driftDiagnostics.length, 2);
        assert.deepEqual(driftDiagnostics.map((item) => String(item.code)).sort(), ['VC101', 'VC102']);
        const expectedLine = core.findRenderCallLine(brokenController, 'dashboard');
        assert.ok(driftDiagnostics.every((item) => item.range.start.line === expectedLine));
        assert.ok(driftDiagnostics.every((item) => item.severity === vscode.DiagnosticSeverity.Error));
        assert.ok(driftDiagnostics.some((item) => item.message.includes('greetingTypo')));
        assert.match(api.getSnapshot().statusText, /View Contracts: 2/);

        const controllerDoc = await vscode.workspace.openTextDocument(controllerUri);
        console.log('STEP drift range', JSON.stringify({
            start: driftDiagnostics[0].range.start,
            end: driftDiagnostics[0].range.end,
            docLineLength: controllerDoc.lineAt(driftDiagnostics[0].range.start.line).text.length,
            diagnosticCount: driftDiagnostics.length,
        }));
        const driftActions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', controllerUri, new vscode.Range(driftDiagnostics[0].range.start, driftDiagnostics[0].range.end)) || [];
        console.log('STEP drift actions', driftActions.map((action) => action.title));
        assert.ok(driftActions.some((action) => /contract|契约/i.test(String(action.title))), 'controller drift should offer opening the contract');

        fs.writeFileSync(controllerPath, originalController);
        const recovered = await vscode.commands.executeCommand('viewContracts.check');
        assert.equal(recovered.status, 'ok');
        assert.equal(ownDiagnostics(controllerUri).length, 0);

        console.log('VSCODE_ERROR_CASE_OK ' + JSON.stringify({
            outputProtocol: protocol,
            staleCode: String(staleDiagnostics[0].code),
            staleAcceptedByWatcher: true,
            quickFixOffered: true,
            syncRestoredOnlyHintBlock: true,
            driftCodes: driftDiagnostics.map((item) => String(item.code)),
            driftLine: expectedLine,
            statusOnDrift: 'View Contracts: 2',
            recoveredAfterFix: true,
        }));
    } finally {
        // Restore even if an assertion fails; the whole temp directory is deleted by the runner.
        fs.writeFileSync(templatePath, originalTemplate);
        fs.writeFileSync(controllerPath, originalController);
    }
}

module.exports = { run };
