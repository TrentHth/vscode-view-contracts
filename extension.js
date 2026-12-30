'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const core = require('./lib/core');
const { createTranslator } = require('./lib/i18n');

const SOURCE = 'View Contracts';

function activate(context) {
    const t = createTranslator(vscode.env.language);
    const checkerPath = path.join(context.extensionUri.fsPath, 'companion', 'tools', 'view-contracts.php');
    const output = vscode.window.createOutputChannel('View Contracts');
    const diagnostics = vscode.languages.createDiagnosticCollection('viewContracts');
    const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 80);
    status.name = 'View Contracts';
    status.command = 'viewContracts.check';
    status.hide();

    const lensChanged = new vscode.EventEmitter();
    let apps = new Map();
    let initToken = 0;
    let cliQueue = Promise.resolve();

    // One PHP process at a time across all apps/syncs; each app still coalesces its own events.
    function runSerial(task) {
        const next = cliQueue.then(task, task);
        cliQueue = next.then(() => undefined, () => undefined);
        return next;
    }

    function settings() {
        return vscode.workspace.getConfiguration('viewContracts');
    }

    function readSettings() {
        const config = settings();
        return {
            appRoot: config.get('appRoot', []),
            phpPath: String(config.get('phpPath', '') || '').trim(),
            checkOnSave: config.get('checkOnSave', true),
            debounceMs: Math.max(0, Number(config.get('debounceMs', 180)) || 0),
            timeoutMs: Math.max(1000, Number(config.get('timeoutMs', 8000)) || 8000),
            maxOutputBytes: Math.max(16384, Number(config.get('maxOutputBytes', 1024 * 1024)) || 1024 * 1024),
        };
    }

    function cliOptions() {
        const current = readSettings();
        return { timeoutMs: current.timeoutMs, maxBufferBytes: current.maxOutputBytes, cliPath: checkerPath };
    }

    function checkerArgs(root, mode) {
        const project = core.readProject(root);
        if (project && project.kind === 'manifest') {
            return ['--project', path.join(root, core.MANIFEST_FILE), mode];
        }
        return ['--root', root, mode];
    }

    function mainFileFor(root) {
        const project = core.readProject(root);
        return project && project.kind === 'manifest' ? core.MANIFEST_FILE : core.CONTRACT_FILE;
    }

    function unexpectedResult(app) {
        return {
            status: 'error',
            summary: 'The View Contracts checker returned unexpected output.',
            staleTemplates: [],
            missingTemplates: [],
            issues: [{
                code: 'VC001',
                severity: 'error',
                file: mainFileFor(app.root),
                detail: t('detail.unexpectedOutput'),
                message: 'The View Contracts checker returned unexpected output.',
            }],
        };
    }

    function allApps() {
        return [...apps.values()];
    }

    function showChecking(label) {
        status.text = '$(sync~spin) View Contracts';
        status.backgroundColor = undefined;
        status.tooltip = label || t('status.checking');
        status.show();
    }

    function summaryFor(result) {
        if (!result) {
            return '';
        }
        if (result.environment) {
            return result.summary || '';
        }
        if (result.status === 'ok') {
            if (Number.isFinite(result.templates) && Number.isFinite(result.calls)) {
                return t('summary.ok', { templates: result.templates, calls: result.calls });
            }
            return t('summary.okUnknown');
        }
        if (result.status === 'issues') {
            return t('summary.issues', { count: result.issues.length });
        }
        if (result.status === 'error') {
            return t('summary.error', { count: result.issues.length });
        }
        return result.summary || '';
    }

    function keysOf(issue) {
        if (Array.isArray(issue.missing) && issue.missing.length > 0) {
            return issue.missing.join(', ');
        }
        if (Array.isArray(issue.extra) && issue.extra.length > 0) {
            return issue.extra.join(', ');
        }
        return issue.detail || '';
    }

    function diagnosticMessage(issue) {
        switch (issue.code) {
            case 'VC101':
                return t('diag.vc101', { keys: keysOf(issue) });
            case 'VC102':
                return t('diag.vc102', { keys: keysOf(issue) });
            case 'VC103':
                return t('diag.vc103', { template: issue.template || '' });
            case 'VC104':
                return t('diag.vc104', { template: issue.template || '' });
            case 'VC105':
                return t('diag.vc105', { template: issue.template || '' });
            case 'VC201':
                return t('diag.vc201');
            case 'VC202':
                return t('diag.vc202');
            case 'VC001':
                return t('diag.vc001', { message: issue.detail || issue.message || '' });
            default:
                return issue.message || '';
        }
    }

    function attemptsText(attempts) {
        return (attempts || []).map((attempt) => {
            let detail;
            if (attempt.ok) {
                detail = attempt.tooOld
                    ? t('env.attemptOld', { version: attempt.version, min: core.MIN_PHP_VERSION })
                    : t('env.attemptOk', { version: attempt.version });
            } else {
                detail = t('env.attemptFailed', { error: attempt.errorText || 'spawn failed' });
            }
            const sourceKey = 'source.' + (attempt.source || 'PATH');
            return t('env.attempt', { command: attempt.command, source: t(sourceKey), detail });
        }).join('; ');
    }

    function environmentFailure(app, selectResult) {
        const attempts = selectResult.attempts || [];
        const message = t('env.noPhp', { min: core.MIN_PHP_VERSION, attempts: attemptsText(attempts) });
        return {
            status: 'error',
            environment: true,
            summary: message,
            staleTemplates: [],
            missingTemplates: [],
            issues: [{
                code: 'VC000',
                severity: 'error',
                file: mainFileFor(app.root),
                message,
            }],
            durationMs: attempts.reduce((total, attempt) => total + (attempt.durationMs || 0), 0),
            exitCode: 1,
            checkedAt: Date.now(),
            reason: 'preflight',
        };
    }

    function findAppForFile(fileName) {
        let best = null;
        for (const app of apps.values()) {
            if (core.isRelevantFile(app.root, fileName) && (!best || app.root.length > best.root.length)) {
                best = app;
            }
        }
        return best;
    }

    function findAppByRoot(root) {
        if (!root) {
            return null;
        }
        if (apps.has(root)) {
            return apps.get(root);
        }
        const resolved = path.resolve(root).toLowerCase();
        for (const app of apps.values()) {
            if (app.root.toLowerCase() === resolved) {
                return app;
            }
        }
        return null;
    }

    function appForCommand(appRoot) {
        const requested = findAppByRoot(appRoot);
        if (requested) {
            return requested;
        }
        const active = vscode.window.activeTextEditor;
        if (active) {
            const owner = findAppForFile(active.document.fileName);
            if (owner) {
                return owner;
            }
        }
        return allApps()[0] || null;
    }

    function updateStatus() {
        const list = allApps();
        if (list.length === 0) {
            status.hide();
            return;
        }
        const results = list.map((app) => app.lastResult).filter(Boolean);
        if (results.length < list.length) {
            showChecking();
            return;
        }
        let total = 0;
        let errors = 0;
        let warnings = 0;
        for (const result of results) {
            total += result.issues.length;
            if (result.status === 'error') {
                errors += 1;
            } else if (result.status === 'issues') {
                warnings += 1;
            }
        }
        if (errors > 0) {
            status.text = `$(error) View Contracts: ${total}`;
            status.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
        } else if (warnings > 0) {
            status.text = `$(warning) View Contracts: ${total}`;
            status.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        } else {
            status.text = list.length > 1 ? `$(check) View Contracts (${list.length})` : '$(check) View Contracts';
            status.backgroundColor = undefined;
        }
        const tooltip = new vscode.MarkdownString();
        tooltip.appendMarkdown(`${t('status.tooltipTitle')}\n\n`);
        list.forEach((app, index) => {
            if (index > 0) {
                tooltip.appendMarkdown('\n\n');
            }
            if (list.length > 1) {
                tooltip.appendText(path.basename(app.root));
                tooltip.appendMarkdown('\n\n');
            }
            if (app.lastResult) {
                tooltip.appendText(summaryFor(app.lastResult));
                tooltip.appendMarkdown(`\n\n${t('status.lastCheck', { ms: app.lastResult.durationMs })}`);
            } else {
                tooltip.appendText(t('status.checking'));
            }
        });
        tooltip.appendMarkdown(`\n\n${t('status.hint')}`);
        status.tooltip = tooltip;
        status.show();
    }

    function refreshDiagnostics() {
        diagnostics.clear();
        for (const app of apps.values()) {
            const result = app.lastResult;
            if (!result) {
                continue;
            }
            const grouped = new Map();
            for (const issue of result.issues) {
                const relative = issue.file || core.CONTRACT_FILE;
                const absolute = path.resolve(app.root, relative);
                let text = '';
                try {
                    text = fs.readFileSync(absolute, 'utf8');
                } catch {
                    text = '';
                }
                const lines = text.split(/\r?\n/);
                let line = Number.isInteger(issue.line) && issue.line >= 0 ? issue.line : null;
                if (line === null) {
                    if (issue.code === 'VC201' || issue.code === 'VC202') {
                        line = core.findMarkerLine(text);
                    } else if (/^VC10[1-4]$/.test(issue.code) && issue.template) {
                        line = core.findRenderCallLine(text, issue.template);
                    } else {
                        line = 0;
                    }
                }
                if (line >= lines.length) {
                    line = 0;
                }
                const lineText = (lines[line] || '').trimEnd();
                const range = new vscode.Range(line, 0, line, Math.max(1, lineText.length));
                const severity = issue.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
                const diagnostic = new vscode.Diagnostic(range, diagnosticMessage(issue), severity);
                diagnostic.source = SOURCE;
                diagnostic.code = issue.code;
                if (!grouped.has(absolute)) {
                    grouped.set(absolute, []);
                }
                grouped.get(absolute).push(diagnostic);
            }
            for (const [absolute, items] of grouped) {
                diagnostics.set(vscode.Uri.file(absolute), items);
            }
        }
    }

    function disposeWatchers(app) {
        while (app.watchers.length > 0) {
            app.watchers.pop().dispose();
        }
    }

    function setupWatchers(app) {
        for (const pattern of core.watchPatterns(app.root)) {
            const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(app.root, pattern));
            const changed = () => scheduleTrigger(app, 'watcher');
            watcher.onDidChange(changed);
            watcher.onDidCreate(changed);
            watcher.onDidDelete(changed);
            app.watchers.push(watcher);
        }
    }

    function scheduleTrigger(app, reason, fixedDelay) {
        if (!app || app.disposed) {
            return;
        }
        const delay = fixedDelay === undefined ? readSettings().debounceMs : fixedDelay;
        if (app.timer) {
            clearTimeout(app.timer);
        }
        app.timer = setTimeout(() => {
            app.timer = null;
            void queueCheck(app, reason, false);
        }, delay);
    }

    function queueCheck(app, reason, force) {
        if (!app || app.disposed) {
            return Promise.resolve(null);
        }
        if (!app.php) {
            return Promise.resolve(app.lastResult);
        }
        if (app.syncing) {
            scheduleTrigger(app, 'after-sync');
            return Promise.resolve(app.lastResult);
        }
        if (app.running) {
            app.pending = { reason, force: Boolean(force) || Boolean(app.pending && app.pending.force) };
            return app.running;
        }
        app.running = (async () => {
            let request = { reason, force: Boolean(force) };
            while (request) {
                await executeCheck(app, request.reason, request.force);
                if (app.disposed) {
                    break;
                }
                request = app.pending;
                app.pending = null;
            }
            return app.lastResult;
        })().finally(() => {
            app.running = null;
        });
        return app.running;
    }

    async function executeCheck(app, reason, force) {
        if (!app || app.disposed || !app.php) {
            return null;
        }
        const fp = core.fingerprint(app.root);
        if (!force && app.lastResult && fp === app.fingerprint) {
            return app.lastResult;
        }
        showChecking();
        app.outputFormat = 'json';
        app.structured = true;
        const mode = [...checkerArgs(app.root, '--check'), '--format=json'];
        const raw = await runSerial(() => core.runCli(app.root, app.php, mode, cliOptions()));
        if (app.disposed || apps.get(app.root) !== app) {
            return null;
        }
        let parsed = null;
        if (raw.errorText) {
            parsed = core.parseCheckOutput('', raw.errorText);
        } else {
            parsed = core.parseJsonCheckOutput(raw.stdout);
        }
        if (!parsed) {
            parsed = unexpectedResult(app);
        } else if (!raw.errorText && raw.exitCode !== 0 && parsed.status === 'ok') {
            parsed = core.parseCheckOutput('', 'check failed');
        } else if (!raw.errorText && raw.exitCode === 0 && parsed.status !== 'ok') {
            parsed = unexpectedResult(app);
        }
        app.fingerprint = fp;
        app.lastResult = { ...parsed, exitCode: raw.exitCode, durationMs: raw.durationMs, checkedAt: Date.now(), reason };
        output.appendLine(`[check:${reason}] ${app.root} · ${app.lastResult.status} · ${raw.durationMs} ms · ${app.lastResult.summary}`);
        if (raw.errorText) {
            output.appendLine(`[tool] ${raw.errorText}`);
        }
        refreshDiagnostics();
        updateStatus();
        lensChanged.fire();
        return app.lastResult;
    }

    async function initProject() {
        const token = ++initToken;
        for (const app of apps.values()) {
            disposeWatchers(app);
            if (app.timer) {
                clearTimeout(app.timer);
            }
            app.timer = null;
            app.disposed = true;
        }
        apps = new Map();
        diagnostics.clear();
        lensChanged.fire();

        const current = readSettings();
        const folders = (vscode.workspace.workspaceFolders || []).map((folder) => folder.uri.fsPath);
        const roots = core.findAppRoots(folders, current.appRoot);
        if (roots.length === 0) {
            output.appendLine('[init] no View Contracts project found');
            updateStatus();
            return;
        }
        for (const root of roots) {
            apps.set(root, {
                root,
                php: null,
                preflight: null,
                lastResult: null,
                fingerprint: null,
                timer: null,
                running: null,
                pending: null,
                syncing: false,
                disposed: false,
                watchers: [],
                structured: true,
                outputFormat: 'json',
            });
        }
        updateStatus();

        for (const root of roots) {
            if (token !== initToken) {
                return;
            }
            const app = apps.get(root);
            if (!app) {
                continue;
            }
            const selected = await core.selectPhp(root, current.phpPath, {
                probe: (candidate, options) => runSerial(() => core.probePhp(candidate, options)),
            });
            if (token !== initToken || apps.get(root) !== app) {
                return;
            }
            output.appendLine(`[init] root=${root}`);
            if (!selected.ok) {
                app.preflight = { ok: false, minVersion: core.MIN_PHP_VERSION, attempts: selected.attempts };
                app.lastResult = environmentFailure(app, selected);
                output.appendLine(`[init] no usable PHP: ${attemptsText(selected.attempts)}`);
                refreshDiagnostics();
                updateStatus();
                lensChanged.fire();
                continue;
            }
            app.php = selected.php;
            app.preflight = {
                ok: true,
                versionId: selected.versionId,
                version: selected.version,
                source: selected.source,
                attempts: selected.attempts,
            };
            output.appendLine(`[init] php=${selected.php.command}${selected.php.args.length ? ' ' + selected.php.args.join(' ') : ''} (${selected.source}; PHP ${selected.version})`);
            setupWatchers(app);
            void queueCheck(app, 'startup', true);
        }
    }

    function issueCountForTemplate(result, template) {
        if (!result) {
            return { errors: 0, hints: 0 };
        }
        let errors = 0;
        let hints = 0;
        for (const issue of result.issues) {
            if (issue.template !== template) {
                continue;
            }
            if (issue.code === 'VC201' || issue.code === 'VC202') {
                hints += 1;
            } else {
                errors += 1;
            }
        }
        return { errors, hints };
    }

    async function checkAll(targetRoot) {
        let targets = targetRoot ? [findAppByRoot(targetRoot)].filter(Boolean) : allApps();
        if (targets.length === 0) {
            void vscode.window.showWarningMessage(t('msg.noProject'));
            return null;
        }
        if (targets.some((app) => !app.php)) {
            await initProject();
            targets = targetRoot ? [findAppByRoot(targetRoot)].filter(Boolean) : allApps();
            if (targets.length === 0) {
                return null;
            }
            const results = [];
            for (const app of targets) {
                results.push(app.running ? await app.running : app.lastResult);
            }
            return targets.length === 1 ? results[0] : results;
        }
        const results = [];
        for (const app of targets) {
            results.push(await queueCheck(app, 'command', true));
        }
        return targets.length === 1 ? results[0] : results;
    }

    async function syncAll(targetRoot) {
        const targets = targetRoot ? [findAppByRoot(targetRoot)].filter(Boolean) : allApps();
        if (targets.length === 0) {
            void vscode.window.showWarningMessage(t('msg.noProject'));
            return null;
        }
        const options = cliOptions();
        const results = [];
        let succeeded = 0;
        let failed = 0;
        for (const app of targets) {
            if (app.disposed) {
                results.push(null);
                continue;
            }
            if (!app.php) {
                failed += 1;
                results.push(app.lastResult);
                continue;
            }
            app.syncing = true;
            if (app.timer) {
                clearTimeout(app.timer);
                app.timer = null;
            }
            app.pending = null;
            if (app.running) {
                try {
                    await app.running;
                } catch {
                    // A previous check failure should not block an explicit sync attempt.
                }
            }
            if (app.disposed || apps.get(app.root) !== app) {
                app.syncing = false;
                results.push(null);
                continue;
            }
            showChecking(t('msg.syncing'));
            let raw;
            try {
                raw = await runSerial(() => core.runCli(app.root, app.php, checkerArgs(app.root, '--sync'), options));
            } finally {
                app.syncing = false;
            }
            if (app.disposed || apps.get(app.root) !== app) {
                results.push(null);
                continue;
            }
            output.appendLine(`[sync] ${app.root} · exit=${raw.exitCode} · ${raw.durationMs} ms`);
            for (const line of `${raw.stdout}\n${raw.stderr}`.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
                output.appendLine(`[sync] ${line}`);
            }
            app.fingerprint = null;
            if (raw.exitCode === 0) {
                succeeded += 1;
                results.push(await queueCheck(app, 'after-sync', true));
            } else {
                failed += 1;
                results.push(await queueCheck(app, 'sync-failed', true));
            }
        }
        if (targets.length === 1) {
            if (succeeded === 1) {
                void vscode.window.showInformationMessage(t('msg.synced'));
            } else {
                void vscode.window.showErrorMessage(t('msg.syncFailed'));
            }
        } else if (failed === 0) {
            void vscode.window.showInformationMessage(t('msg.syncedMany', { count: succeeded }));
        } else {
            void vscode.window.showErrorMessage(t('msg.syncFailedMany', { count: failed }));
        }
        return targets.length === 1 ? results[0] : results;
    }

    const lensProvider = vscode.languages.registerCodeLensProvider({ pattern: '**/*.php' }, {
        onDidChangeCodeLenses: lensChanged.event,
        provideCodeLenses(document) {
            const app = findAppForFile(document.fileName);
            if (!app) {
                return [];
            }
            const relative = path.relative(app.root, document.fileName).replaceAll('\\', '/');
            const result = app.lastResult;
            const viewName = t('lens.viewContract');
            const project = core.readProject(app.root);
            const template = project ? core.templateForFile(project, document.fileName) : null;
            if (template) {
                let title = `$(check) ${viewName} · ${t('lens.hintsSynced')}`;
                let command = 'viewContracts.check';
                if (result && result.environment) {
                    title = `$(error) ${viewName} · ${t('lens.environment')}`;
                } else if (!result) {
                    title = `$(sync~spin) ${viewName} · ${t('lens.waiting')}`;
                } else if (result.staleTemplates.includes(relative) || result.missingTemplates.includes(relative)) {
                    title = `$(sync) ${t('lens.syncHints')}`;
                    command = 'viewContracts.syncAll';
                } else if (issueCountForTemplate(result, template).errors > 0) {
                    title = `$(warning) ${viewName} · ${t('lens.hintsNeedCheck')}`;
                }
                return [new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), { title, command, arguments: [app.root] })];
            }
            if (project && core.isSourceFile(project, document.fileName)) {
                return core.findRenderCallsInText(document.getText()).map((call) => {
                    const counts = issueCountForTemplate(result, call.template);
                    let title;
                    if (result && result.environment) {
                        title = `$(error) ${viewName} · ${call.template} · ${t('lens.environment')}`;
                    } else if (!result) {
                        title = `$(sync~spin) ${viewName} · ${call.template}`;
                    } else if (counts.errors > 0) {
                        title = `$(error) ${viewName} · ${call.template} · ${t('lens.problems', { count: counts.errors })}`;
                    } else if (counts.hints > 0) {
                        title = `$(warning) ${viewName} · ${call.template} · ${t('lens.hintsPending')}`;
                    } else {
                        title = `$(check) ${viewName} · ${call.template}`;
                    }
                    return new vscode.CodeLens(
                        new vscode.Range(call.line, 0, call.line, 0),
                        { title, command: 'viewContracts.openTemplate', arguments: [call.template, app.root] }
                    );
                });
            }
            return [];
        },
    });

    const actionProvider = vscode.languages.registerCodeActionsProvider({ pattern: '**/*.php' }, {
        provideCodeActions(document, range, actionContext) {
            const app = findAppForFile(document.fileName);
            const actions = [];
            let contractActionAdded = false;
            for (const diagnostic of actionContext.diagnostics) {
                if (diagnostic.source !== SOURCE) {
                    continue;
                }
                const code = String(diagnostic.code || '');
                if (code === 'VC201' || code === 'VC202') {
                    const action = new vscode.CodeAction(t('lens.syncHints'), vscode.CodeActionKind.QuickFix);
                    action.command = { title: t('lens.syncHints'), command: 'viewContracts.syncAll', arguments: app ? [app.root] : [] };
                    action.diagnostics = [diagnostic];
                    action.isPreferred = true;
                    actions.push(action);
                } else if (/^VC10[1-5]$/.test(code) && !contractActionAdded) {
                    const action = new vscode.CodeAction(t('quickfix.openContract'), vscode.CodeActionKind.QuickFix);
                    action.command = { title: t('quickfix.openContract'), command: 'viewContracts.openContract', arguments: app ? [app.root] : [] };
                    actions.push(action);
                    contractActionAdded = true;
                }
            }
            return actions;
        },
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] });

    async function openContract(appRoot) {
        const app = appForCommand(appRoot);
        if (!app) {
            return;
        }
        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(app.root, mainFileFor(app.root))));
        await vscode.window.showTextDocument(document, { preview: false });
    }

    async function openManifest(root) {
        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, core.MANIFEST_FILE)));
        await vscode.window.showTextDocument(document, { preview: false });
    }

    async function initializeProject(targetRoot) {
        const current = readSettings();
        const folders = (vscode.workspace.workspaceFolders || []).map((folder) => folder.uri.fsPath);
        const knownRoots = core.findAppRoots(folders, current.appRoot);
        let target = typeof targetRoot === 'string' && targetRoot ? path.resolve(targetRoot) : null;
        if (!target) {
            const active = vscode.window.activeTextEditor;
            if (active) {
                target = knownRoots.find((root) => {
                    const relative = path.relative(root, active.document.fileName);
                    return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
                }) || null;
                if (!target) {
                    const folder = vscode.workspace.getWorkspaceFolder(active.document.uri);
                    if (folder) {
                        target = folder.uri.fsPath;
                    }
                }
            }
        }
        if (!target && knownRoots.length === 1) {
            target = knownRoots[0];
        }
        if (!target) {
            const unique = [...new Set([...knownRoots, ...folders])];
            if (unique.length === 0) {
                void vscode.window.showWarningMessage(t('msg.noProject'));
                return null;
            }
            if (unique.length === 1) {
                target = unique[0];
            } else {
                const picked = await vscode.window.showQuickPick(unique.map((root) => ({
                    label: path.basename(root) || root,
                    description: root,
                    root,
                })), { placeHolder: t('init.pickTarget') });
                if (!picked) {
                    return null;
                }
                target = picked.root;
            }
        }

        target = path.resolve(target);
        const manifestPath = path.join(target, core.MANIFEST_FILE);
        if (fs.existsSync(manifestPath)) {
            void vscode.window.showInformationMessage(t('init.alreadyExists'));
            await openManifest(target);
            return target;
        }

        let contracts = { views: {}, layouts: {}, partials: {} };
        const legacyContracts = fs.existsSync(path.join(target, core.CONTRACT_FILE));
        if (legacyContracts) {
            const selected = await core.selectPhp(target, current.phpPath, {
                probe: (candidate, options) => runSerial(() => core.probePhp(candidate, options)),
            });
            if (!selected.ok) {
                void vscode.window.showErrorMessage(t('env.noPhp', {
                    min: core.MIN_PHP_VERSION,
                    attempts: attemptsText(selected.attempts),
                }));
                return null;
            }
            const raw = await runSerial(() => core.runCli(
                target,
                selected.php,
                ['--root', target, '--dump-contracts'],
                cliOptions()
            ));
            if (raw.exitCode !== 0 || raw.errorText) {
                void vscode.window.showErrorMessage(t('init.exportFailed', {
                    message: raw.errorText || raw.stderr.trim() || raw.stdout.trim() || 'checker failed',
                }));
                return null;
            }
            try {
                const dumped = JSON.parse(raw.stdout);
                if (!dumped || typeof dumped !== 'object' || !dumped.contracts || typeof dumped.contracts !== 'object') {
                    throw new Error('unexpected contract dump');
                }
                contracts = dumped.contracts;
            } catch (error) {
                void vscode.window.showErrorMessage(t('init.exportFailed', { message: String(error.message || error) }));
                return null;
            }
        }

        try {
            core.writeManifest(target, core.createStarterManifest(target, contracts));
        } catch (error) {
            void vscode.window.showErrorMessage(t('init.writeFailed', { message: String(error.message || error) }));
            return null;
        }
        output.appendLine(`[init] created ${manifestPath}`);
        void vscode.window.showInformationMessage(t('init.created'));
        await openManifest(target);
        await initProject();
        if (legacyContracts) {
            // Migrated templates still use the legacy marker; sync the generated blocks once.
            const migrated = findAppByRoot(target);
            if (migrated) {
                await syncAll(migrated.root);
            }
        }
        return target;
    }

    async function openTemplate(template, appRoot) {
        const app = appForCommand(appRoot);
        if (!app || typeof template !== 'string' || !/^[a-z0-9][a-z0-9_/-]*$/.test(template)) {
            return;
        }
        const project = core.readProject(app.root);
        const templatePath = project ? core.resolveTemplateFile(project, template) : null;
        if (!templatePath) {
            void vscode.window.showWarningMessage(t('msg.templateNotFound', { template }));
            return;
        }
        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(templatePath));
        await vscode.window.showTextDocument(document, { preview: false });
    }

    const disposables = [
        output,
        diagnostics,
        status,
        lensChanged,
        lensProvider,
        actionProvider,
        vscode.commands.registerCommand('viewContracts.check', (appRoot) => checkAll(typeof appRoot === 'string' ? appRoot : undefined)),
        vscode.commands.registerCommand('viewContracts.syncAll', (appRoot) => syncAll(typeof appRoot === 'string' ? appRoot : undefined)),
        vscode.commands.registerCommand('viewContracts.openContract', (appRoot) => openContract(typeof appRoot === 'string' ? appRoot : undefined)),
        vscode.commands.registerCommand('viewContracts.openTemplate', (template, appRoot) => openTemplate(template, typeof appRoot === 'string' ? appRoot : undefined)),
        vscode.commands.registerCommand('viewContracts.initialize', (appRoot) => initializeProject(typeof appRoot === 'string' ? appRoot : undefined)),
        vscode.workspace.onDidSaveTextDocument((document) => {
            if (!readSettings().checkOnSave) {
                return;
            }
            const app = findAppForFile(document.fileName);
            if (app) {
                scheduleTrigger(app, 'save', 120);
            }
        }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('viewContracts')) {
                void initProject();
            }
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => {
            void initProject();
        }),
    ];
    disposables.push({
        dispose: () => {
            for (const app of apps.values()) {
                disposeWatchers(app);
                if (app.timer) {
                    clearTimeout(app.timer);
                }
                app.disposed = true;
            }
        },
    });
    context.subscriptions.push(...disposables);

    void initProject();

    return {
        check: (appRoot) => checkAll(appRoot),
        syncAll: (appRoot) => syncAll(appRoot),
        initializeProject: (appRoot) => initializeProject(appRoot),
        getSnapshot: () => {
            const list = allApps();
            const first = list[0] || null;
            const diagnosticFiles = new Set();
            for (const app of list) {
                for (const issue of (app.lastResult ? app.lastResult.issues : [])) {
                    diagnosticFiles.add(`${app.root}|${issue.file || core.CONTRACT_FILE}`);
                }
            }
            return {
                appRoot: first ? first.root : null,
                php: first ? first.php : null,
                preflight: first ? first.preflight : null,
                structured: first ? first.structured : false,
                lastResult: first ? first.lastResult : null,
                statusText: status.text,
                locale: t.locale,
                diagnosticFileCount: diagnosticFiles.size,
                apps: list.map((app) => ({
                    appRoot: app.root,
                    php: app.php,
                    preflight: app.preflight,
                    structured: app.structured,
                    outputFormat: app.outputFormat,
                    project: (() => {
                        const project = core.readProject(app.root);
                        return project ? {
                            kind: project.kind,
                            file: project.kind === 'manifest' ? core.MANIFEST_FILE : core.CONTRACT_FILE,
                            error: project.error,
                            sources: project.sources,
                            templates: project.templates,
                            templateFiles: project.templateFiles,
                        } : null;
                    })(),
                    lastResult: app.lastResult,
                })),
            };
        },
    };
}

function deactivate() {
    // All listeners, watchers and the child process callback are scoped to the extension context.
}

module.exports = { activate, deactivate };
