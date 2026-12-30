'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('../lib/core');
const { createTranslator, normalizeLocale } = require('../lib/i18n');

function makeContractProject(root) {
    for (const dir of ['config', 'tools', 'templates', 'src/Controllers', 'public']) {
        fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(root, 'config/view-contracts.php'), '<?php return [];\n');
    fs.writeFileSync(path.join(root, 'tools/view-contracts.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'templates/dashboard.php'), '<?php\n// template\n');
    fs.writeFileSync(path.join(root, 'src/Controllers/DashboardController.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'public/index.php'), '<?php\n');
    return root;
}

function tempProject() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-test-'));
    const root = makeContractProject(path.join(base, 'app'));
    return { base, root };
}

function makeManifestProject(root) {
    for (const dir of [
        'app/Http/Controllers',
        'routes',
        'resources/views/books',
        'resources/views/layouts',
        'resources/views/partials',
        'views',
    ]) {
        fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    const manifest = {
        schemaVersion: 1,
        name: 'manifest-test',
        contracts: {
            views: {
                dashboard: { pageTitle: 'string', greeting: 'string' },
                'books/index': { pageTitle: 'string', books: 'list<string>' },
            },
            layouts: {
                'layouts/app': { pageTitle: 'string', content: 'string' },
            },
            partials: {
                'partials/pagination': { pagination: 'array{page:int,pages:int}' },
            },
        },
        sources: ['app/Http/Controllers', 'routes/web.php'],
        templates: ['resources/views'],
        templateFiles: { custom: 'views/custom.php' },
    };
    fs.writeFileSync(path.join(root, '.view-contracts.json'), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(root, 'resources/views/dashboard.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'resources/views/books/index.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'resources/views/layouts/app.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'resources/views/partials/pagination.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'views/custom.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'app/Http/Controllers/HomeController.php'), '<?php\n');
    fs.writeFileSync(path.join(root, 'routes/web.php'), '<?php\n');
    return root;
}

test('parseCheckOutput: successful summary exposes counts for localized display', () => {
    const parsed = core.parseCheckOutput('View contracts OK: 18 templates up to date; 15 View::render calls matched their contracts.\n', '');
    assert.equal(parsed.status, 'ok');
    assert.deepEqual(parsed.issues, []);
    assert.match(parsed.summary, /18 templates up to date/);
    assert.equal(parsed.templates, 18);
    assert.equal(parsed.calls, 15);
});

test('parseCheckOutput: STALE and MISSING map to warning diagnostics in template files', () => {
    const parsed = core.parseCheckOutput('STALE  templates/orders/form.php\nMISSING  templates/books/index.php\nRun: php tools/view-contracts.php --sync\n', '');
    assert.equal(parsed.status, 'issues');
    assert.deepEqual(parsed.staleTemplates, ['templates/orders/form.php']);
    assert.deepEqual(parsed.missingTemplates, ['templates/books/index.php']);
    assert.deepEqual(parsed.issues.map((item) => [item.code, item.file, item.template, item.severity]), [
        ['VC201', 'templates/orders/form.php', 'orders/form', 'warning'],
        ['VC202', 'templates/books/index.php', 'books/index', 'warning'],
    ]);
    assert.match(parsed.issues[0].message, /stale/i);
});

test('parseCheckOutput: missing/extra render keys keep structured key lists', () => {
    const stderr = [
        'View contracts failed: src/Controllers/DashboardController.php: view "dashboard" is missing contract data key(s): greetingTypo.',
        'src/Controllers/DashboardController.php: View::render(dashboard) passes undeclared data keys: greeting.',
        '',
    ].join('\n');
    const parsed = core.parseCheckOutput('', stderr);
    assert.equal(parsed.status, 'error');
    assert.equal(parsed.issues.length, 2);
    assert.deepEqual(parsed.issues.map((item) => item.code), ['VC101', 'VC102']);
    assert.equal(parsed.issues[0].file, 'src/Controllers/DashboardController.php');
    assert.equal(parsed.issues[0].template, 'dashboard');
    assert.deepEqual(parsed.issues[0].missing, ['greetingTypo']);
    assert.deepEqual(parsed.issues[1].extra, ['greeting']);
});

test('parseCheckOutput: undeclared view, duplicate keys and orphan contract are typed errors', () => {
    const stderr = [
        'View contracts failed: src/Controllers/BookController.php: View::render() references undeclared view contract "books/missing".',
        'src/Controllers/BookController.php: View::render(books/index) contains duplicate top-level keys.',
        'Contract "users/missing" has no matching literal View::render() call.',
    ].join('\n');
    const parsed = core.parseCheckOutput('', stderr);
    assert.equal(parsed.status, 'error');
    assert.deepEqual(parsed.issues.map((item) => item.code), ['VC103', 'VC104', 'VC105']);
    assert.equal(parsed.issues[2].file, 'config/view-contracts.php');
    assert.equal(parsed.issues[2].template, 'users/missing');
});

test('parseCheckOutput: spawn failure still yields one actionable error with detail', () => {
    const parsed = core.parseCheckOutput('', 'spawn php ENOENT');
    assert.equal(parsed.status, 'error');
    assert.equal(parsed.issues[0].code, 'VC001');
    assert.equal(parsed.issues[0].file, 'config/view-contracts.php');
    assert.match(parsed.issues[0].detail, /ENOENT/);
});

test('parseJsonCheckOutput: code/file/line/template are used without message parsing', () => {
    const payload = {
        schemaVersion: 1,
        ok: false,
        summary: { templates: 4, renderCalls: 2 },
        issues: [
            { code: 'VC201', severity: 'warning', file: 'templates/dashboard.php', line: 3, template: 'dashboard', message: 'stale' },
            { code: 'VC101', severity: 'error', file: 'src/Controllers/DashboardController.php', line: 14, template: 'dashboard', missing: ['greeting'], message: 'missing key' },
        ],
    };
    const parsed = core.parseJsonCheckOutput(JSON.stringify(payload));
    assert.equal(parsed.status, 'error');
    assert.equal(parsed.templates, 4);
    assert.equal(parsed.calls, 2);
    assert.deepEqual(parsed.staleTemplates, ['templates/dashboard.php']);
    assert.equal(parsed.issues.length, 2);
    assert.equal(parsed.issues[0].line, 2);
    assert.equal(parsed.issues[1].line, 13);
    assert.deepEqual(parsed.issues[1].missing, ['greeting']);
    assert.equal(parsed.issues[1].template, 'dashboard');
    assert.equal(core.parseJsonCheckOutput('not json'), null);
    const ok = core.parseJsonCheckOutput(JSON.stringify({ schemaVersion: 1, ok: true, summary: { templates: 4, renderCalls: 2 }, issues: [] }));
    assert.equal(ok.status, 'ok');
    assert.equal(ok.templates, 4);
});

test('findRenderCallsInText: handles multiline calls and App\\View, returns zero-based lines', () => {
    const text = [
        '<?php',
        'use App\\View;',
        '$a = 1;',
        'View::render(',
        "    'auth/login',",
        "    ['pageTitle' => '登录']",
        ');',
        '$b = 2;',
        'App\\View::render( "audit/index", [ \'rows\' => [] ] );',
    ].join('\n');
    assert.deepEqual(core.findRenderCallsInText(text), [
        { line: 3, template: 'auth/login' },
        { line: 8, template: 'audit/index' },
    ]);
    assert.equal(core.findRenderCallLine(text, 'auth/login'), 3);
    assert.equal(core.findRenderCallLine(text, 'missing'), 0);
});

test('findMarkerLine: points to generated block marker', () => {
    const text = "<?php\n\n/* view-contracts:start — generated */\n/** @var string $title */\n/* view-contracts:end */\n";
    assert.equal(core.findMarkerLine(text), 2);
    assert.equal(core.findMarkerLine('plain text'), 0);
});

test('findAppRoots: finds all direct apps, nested apps and respects configured roots', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-multi-'));
    try {
        const appA = makeContractProject(path.join(base, 'app-a'));
        const appB = makeContractProject(path.join(base, 'app-b'));
        assert.deepEqual(core.findAppRoots([base]), [appA, appB]);
        assert.equal(core.findAppRoot([base]), appA);
        assert.deepEqual(core.findAppRoots([base], [appB]), [appB]);
        assert.deepEqual(core.findAppRoots([base], [path.relative(base, appA), path.relative(base, appB)]), [appA, appB]);
        assert.deepEqual(core.findAppRoots([base], [path.join(base, 'missing')]), []);
        const directRoot = makeContractProject(path.join(base, 'direct'));
        makeContractProject(path.join(directRoot, 'nested'));
        assert.deepEqual(core.findAppRoots([directRoot]), [directRoot]);
        assert.equal(core.findAppRoot([rootlessFolder(base)]), null);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

function rootlessFolder(base) {
    const folder = path.join(base, 'not-a-project');
    fs.mkdirSync(folder, { recursive: true });
    return folder;
}

test('resolvePhp: bundled runtime wins, invalid configured path falls back, PATH is last', () => {
    const { base, root } = tempProject();
    try {
        assert.equal(core.resolvePhp(root, '', fs, 'win32').source, 'PATH');
        const bundled = path.resolve(root, '..', 'tools', 'php');
        fs.mkdirSync(bundled, { recursive: true });
        fs.writeFileSync(path.join(bundled, 'php.exe'), 'stub');
        fs.writeFileSync(path.join(bundled, 'php.ini'), 'stub');
        const resolved = core.resolvePhp(root, '', fs, 'win32');
        assert.equal(resolved.command, path.join(bundled, 'php.exe'));
        assert.deepEqual(resolved.args, ['-c', path.join(bundled, 'php.ini')]);
        assert.equal(resolved.source, 'bundled');
        const configured = core.resolvePhp(root, path.join(bundled, 'php.exe'), fs, 'win32');
        assert.equal(configured.source, 'setting');
        const invalid = core.resolvePhp(root, path.join(root, 'missing-php', 'php.exe'), fs, 'win32');
        assert.equal(invalid.source, 'bundled');
        const candidates = core.phpCandidates(root, path.join(root, 'missing-php', 'php.exe'), fs, 'win32');
        assert.equal(candidates[0].source, 'setting');
        assert.ok(candidates.some((candidate) => candidate.source === 'bundled'));
        // On non-Windows the bundled lookup expects `php`, not `php.exe`.
        fs.writeFileSync(path.join(bundled, 'php'), 'stub');
        const linux = core.resolvePhp(root, '', fs, 'linux');
        assert.equal(linux.command, path.join(bundled, 'php'));
        const linuxCandidates = core.phpCandidates(root, '', fs, 'linux').map((candidate) => candidate.command);
        assert.ok(linuxCandidates.includes(path.join(bundled, 'php')));
        assert.ok(!linuxCandidates.includes(path.join(bundled, 'php.exe')));
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('selectPhp: probes in order, reports failures, and falls back from invalid/old configured PHP', async () => {
    const { base, root } = tempProject();
    try {
        const bundled = path.resolve(root, '..', 'tools', 'php');
        fs.mkdirSync(bundled, { recursive: true });
        fs.writeFileSync(path.join(bundled, 'php.exe'), 'stub');
        const missing = path.join(root, 'missing-php', 'php.exe');
        const attempts = [];
        const selected = await core.selectPhp(root, missing, {
            fs,
            platform: 'win32',
            probe: async (candidate) => {
                attempts.push(candidate.source);
                if (candidate.source === 'setting') {
                    return { ok: false, durationMs: 1, errorText: 'spawn ENOENT' };
                }
                return { ok: true, durationMs: 1, versionId: 80337, version: '8.3.37' };
            },
        });
        assert.equal(selected.ok, true);
        assert.equal(selected.source, 'bundled');
        assert.equal(selected.version, '8.3.37');
        assert.deepEqual(attempts, ['setting', 'bundled']);
        assert.equal(selected.attempts[0].errorText, 'spawn ENOENT');

        const old = await core.selectPhp(root, '', {
            fs,
            platform: 'win32',
            probe: async () => ({ ok: true, durationMs: 1, versionId: 70403, version: '7.4.3' }),
        });
        assert.equal(old.ok, false);
        assert.ok(old.attempts.length >= 2);
        assert.ok(old.attempts.every((attempt) => attempt.tooOld === true));
        assert.match(old.attempts[0].errorText, /older than required 8\.0\.0/);

        const failed = await core.selectPhp(root, '', {
            fs,
            platform: 'win32',
            probe: async () => ({ ok: false, durationMs: 1, errorText: 'spawn ENOENT' }),
        });
        assert.equal(failed.ok, false);
        assert.ok(failed.attempts.every((attempt) => attempt.ok === false));
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('supportsStructuredOutput: capability marker in tools/view-contracts.php', () => {
    const { base, root } = tempProject();
    try {
        assert.equal(core.supportsStructuredOutput(root), false);
        fs.writeFileSync(path.join(root, 'tools/view-contracts.php'), '<?php\n// view-contracts-json:v1\n');
        assert.equal(core.supportsStructuredOutput(root), true);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('runCli: honours configurable timeout and output limit', async () => {
    const { base, root } = tempProject();
    try {
        const script = path.join(base, 'fake.js');
        fs.writeFileSync(script, 'process.stdout.write("x".repeat(100000));\n');
        const big = await core.runCli(root, { command: process.execPath, args: [script] }, '--check', { timeoutMs: 3000, maxBufferBytes: 1024 });
        assert.notEqual(big.exitCode, 0);
        assert.ok(big.errorText.length > 0);
        fs.writeFileSync(script, 'setTimeout(() => {}, 5000);\n');
        const slow = await core.runCli(root, { command: process.execPath, args: [script] }, '--check', { timeoutMs: 150 });
        assert.notEqual(slow.exitCode, 0);
        assert.match(slow.errorText, /^timeout after 150ms/);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('runCli: a normal non-zero exit stays parseable and is not treated as a process error', async () => {
    const { base, root } = tempProject();
    try {
        const script = path.join(base, 'stale.js');
        fs.writeFileSync(script, 'process.stdout.write("STALE  templates/dashboard.php\\nRun: php tools/view-contracts.php --sync\\n"); process.exit(1);\n');
        const raw = await core.runCli(root, { command: process.execPath, args: [script] }, '--check');
        assert.equal(raw.exitCode, 1);
        assert.equal(raw.errorText, '');
        const parsed = core.parseCheckOutput(raw.stdout, raw.stderr);
        assert.equal(parsed.status, 'issues');
        assert.deepEqual(parsed.staleTemplates, ['templates/dashboard.php']);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('fingerprint: changes on file edit, stable otherwise, ignores irrelevant files', () => {
    const { root } = tempProject();
    try {
        const before = core.fingerprint(root);
        assert.equal(core.fingerprint(root), before);
        fs.writeFileSync(path.join(root, 'README.md'), 'not watched');
        assert.equal(core.fingerprint(root), before);
        const template = path.join(root, 'templates/dashboard.php');
        fs.appendFileSync(template, '// changed\n');
        assert.notEqual(core.fingerprint(root), before);
    } finally {
        fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
});

test('isRelevantFile: legacy files and manifest source/template paths', () => {
    const legacy = tempProject();
    const manifestBase = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-manifest-'));
    try {
        const root = legacy.root;
        assert.equal(core.isRelevantFile(root, path.join(root, 'config', 'view-contracts.php')), true);
        assert.equal(core.isRelevantFile(root, path.join(root, 'tools', 'view-contracts.php')), false);
        assert.equal(core.isRelevantFile(root, path.join(root, 'templates', 'books', 'index.php')), true);
        assert.equal(core.isRelevantFile(root, path.join(root, 'src', 'Controllers', 'BookController.php')), true);
        assert.equal(core.isRelevantFile(root, path.join(root, 'public', 'index.php')), true);
        assert.equal(core.isRelevantFile(root, path.join(root, 'src', 'OrderService.php')), false);
        assert.equal(core.isRelevantFile(root, path.join(root, 'docs', 'demo.php')), false);
        assert.equal(core.isRelevantFile(root, path.join(root, 'templates', 'demo.txt')), false);

        const manifestRoot = makeManifestProject(path.join(manifestBase, 'app'));
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, '.view-contracts.json')), true);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'resources', 'views', 'dashboard.php')), true);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'resources', 'views', 'new-view.php')), true);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'views', 'custom.php')), true);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'app', 'Http', 'Controllers', 'NewController.php')), true);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'routes', 'web.php')), true);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'README.md')), false);
        assert.equal(core.isRelevantFile(manifestRoot, path.join(manifestRoot, 'docs', 'demo.php')), false);
    } finally {
        fs.rmSync(legacy.base, { recursive: true, force: true });
        fs.rmSync(manifestBase, { recursive: true, force: true });
    }
});

test('readProject: manifest with nonstandard layout resolves paths, files and watchers', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-manifest-'));
    const root = makeManifestProject(path.join(base, 'app'));
    try {
        const project = core.readProject(root);
        assert.equal(project.kind, 'manifest');
        assert.equal(project.error, null);
        assert.deepEqual(project.sources, ['app/Http/Controllers', 'routes/web.php']);
        assert.deepEqual(project.templates, ['resources/views']);
        assert.deepEqual(project.templateFiles, { custom: 'views/custom.php' });
        assert.ok(project.contractNames.includes('custom'));
        assert.equal(core.resolveTemplateFile(project, 'dashboard'), path.join(root, 'resources/views/dashboard.php'));
        assert.equal(core.resolveTemplateFile(project, 'custom'), path.join(root, 'views/custom.php'));
        assert.equal(core.templateForFile(project, path.join(root, 'resources/views/books/index.php')), 'books/index');
        assert.equal(core.templateForFile(project, path.join(root, 'resources/views/new.php')), 'new');
        assert.equal(core.isSourceFile(project, path.join(root, 'app/Http/Controllers/HomeController.php')), true);
        assert.equal(core.isSourceFile(project, path.join(root, 'routes/web.php')), true);
        assert.equal(core.isSourceFile(project, path.join(root, 'resources/views/dashboard.php')), false);
        assert.deepEqual(core.watchPatterns(root), [
            '.view-contracts.json',
            'resources/views/**/*.php',
            'views/custom.php',
            'app/Http/Controllers/**/*.php',
            'routes/web.php',
        ]);
        const files = core.projectFiles(root);
        for (const relative of [
            '.view-contracts.json',
            'resources/views/dashboard.php',
            'resources/views/books/index.php',
            'resources/views/layouts/app.php',
            'resources/views/partials/pagination.php',
            'views/custom.php',
            'app/Http/Controllers/HomeController.php',
            'routes/web.php',
        ]) {
            assert.ok(files.includes(path.join(root, relative)), `project files should include ${relative}`);
        }
        assert.ok(!files.includes(path.join(root, 'resources/views/new.php')));
        const fingerprint = core.fingerprint(root);
        assert.equal(core.fingerprint(root), fingerprint);
        fs.appendFileSync(path.join(root, 'resources/views/dashboard.php'), '// edit\n');
        assert.notEqual(core.fingerprint(root), fingerprint);

        fs.writeFileSync(path.join(root, '.view-contracts.json'), JSON.stringify({ schemaVersion: 2 }));
        const broken = core.readProject(root);
        assert.equal(broken.kind, 'manifest');
        assert.match(broken.error, /schemaVersion/);
        assert.deepEqual(broken.contractNames, []);
        assert.deepEqual(core.watchPatterns(root), ['.view-contracts.json']);
        assert.equal(core.isRelevantFile(root, path.join(root, '.view-contracts.json')), true);
        assert.equal(core.isRelevantFile(root, path.join(root, 'resources', 'views', 'dashboard.php')), false);

        fs.writeFileSync(path.join(root, '.view-contracts.json'), JSON.stringify({
            schemaVersion: 1,
            contracts: {},
            sources: ['../outside'],
            templates: [],
            templateFiles: {},
        }));
        assert.match(core.readProject(root).error, /invalid or non-relative path/);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('starter manifest: detected nonstandard layout, safe writes and legacy migration', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-starter-'));
    const legacy = tempProject();
    try {
        const root = path.join(base, 'shop');
        for (const dir of ['resources/views', 'app/Http/Controllers', 'routes']) {
            fs.mkdirSync(path.join(root, dir), { recursive: true });
        }
        fs.writeFileSync(path.join(root, 'resources/views/dashboard.php'), '<?php\n');
        fs.writeFileSync(path.join(root, 'app/Http/Controllers/HomeController.php'), '<?php\n');
        fs.writeFileSync(path.join(root, 'routes/web.php'), '<?php\n');
        assert.deepEqual(core.detectLayout(root), {
            templates: ['resources/views'],
            sources: ['app/Http/Controllers', 'routes/web.php'],
        });
        const starter = core.createStarterManifest(root, { views: { dashboard: { title: 'string' } }, layouts: {}, partials: {} });
        assert.equal(starter.schemaVersion, 1);
        assert.deepEqual(starter.contracts.views, { dashboard: { title: 'string' } });
        assert.deepEqual(starter.templates, ['resources/views']);
        assert.deepEqual(starter.sources, ['app/Http/Controllers', 'routes/web.php']);
        core.writeManifest(root, starter);
        assert.equal(core.readProject(root).kind, 'manifest');
        assert.equal(core.readProject(root).error, null);
        assert.throws(() => core.writeManifest(root, starter), /already exists/);

        const migrated = core.createStarterManifest(legacy.root, { views: {}, layouts: {}, partials: {} });
        assert.deepEqual(migrated.templates, ['templates']);
        assert.deepEqual(migrated.sources, ['src/Controllers', 'public/index.php']);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
        fs.rmSync(legacy.base, { recursive: true, force: true });
    }
});

test('findAppRoots: detects manifest projects and legacy projects without tools', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-roots-'));
    try {
        const legacy = makeContractProject(path.join(base, 'legacy'));
        fs.rmSync(path.join(legacy, 'tools'), { recursive: true, force: true });
        const manifest = makeManifestProject(path.join(base, 'manifest'));
        assert.equal(core.isLegacyProject(legacy), true);
        assert.equal(core.isManifestProject(manifest), true);
        assert.deepEqual(core.findAppRoots([base]), [legacy, manifest]);
        assert.equal(core.findAppRoot([base]), legacy);
        assert.equal(core.readProject(legacy).kind, 'legacy');
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('i18n: English default, Simplified Chinese for zh-* locales, named placeholders', () => {
    assert.equal(normalizeLocale('zh-cn'), 'zh');
    assert.equal(normalizeLocale('en-US'), 'en');
    const en = createTranslator('en-US');
    const zh = createTranslator('zh-cn');
    assert.match(en('diag.vc101', { keys: 'greeting' }), /missing passed data keys: greeting/);
    assert.equal(zh('diag.vc101', { keys: 'greeting' }), '视图契约不一致：缺少传入数据键 greeting。');
    assert.match(en('env.noPhp', { min: '8.0', attempts: 'php: ENOENT' }), /no usable PHP 8\.0\+ runtime/);
    assert.equal(en('missing.key'), 'missing.key');
});
