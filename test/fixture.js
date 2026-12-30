'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LEGACY_FIXTURE_ROOT = path.join(__dirname, 'fixtures', 'app');
const MANIFEST_FIXTURE_ROOT = path.join(__dirname, 'fixtures', 'manifest-app');
const CHECKER_TOOL = path.resolve(__dirname, '..', 'companion', 'tools', 'view-contracts.php');

function fixtureRoot(kind) {
    if (kind === 'legacy') {
        return LEGACY_FIXTURE_ROOT;
    }
    if (kind === 'manifest') {
        return MANIFEST_FIXTURE_ROOT;
    }
    throw new Error(`Unknown fixture kind: ${kind}`);
}

function writeSettings(directory, options) {
    const phpPath = options.phpPath ?? process.env.VIEW_CONTRACTS_TEST_PHP ?? '';
    const settings = { 'viewContracts.debounceMs': 80 };
    if (phpPath) {
        settings['viewContracts.phpPath'] = phpPath;
    }
    fs.mkdirSync(path.join(directory, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(directory, '.vscode', 'settings.json'), JSON.stringify(settings, null, 2));
    return phpPath;
}

/**
 * Copy a self-contained fixture to a temp dir. The default fixture uses the
 * nonstandard manifest layout; pass {kind:'legacy'} for the old config/tool layout.
 */
function prepareFixture(options = {}) {
    const kind = options.kind || process.env.VIEW_CONTRACTS_TEST_FIXTURE || 'manifest';
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-fixture-'));
    const app = path.join(base, 'app');
    fs.cpSync(fixtureRoot(kind), app, { recursive: true });
    const phpPath = writeSettings(app, options);
    return { base, app, phpPath, kind };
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

/** One temp workspace containing two independent fixture apps. */
function prepareMultiFixture(options = {}) {
    const kind = options.kind || process.env.VIEW_CONTRACTS_TEST_FIXTURE || 'manifest';
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-multi-fixture-'));
    const apps = [];
    for (const name of ['app-a', 'app-b']) {
        const app = path.join(base, name);
        fs.cpSync(fixtureRoot(kind), app, { recursive: true });
        apps.push(app);
    }
    const phpPath = writeSettings(base, options);
    return { base, apps, phpPath, kind };
}

function findFileByBasename(root, basename) {
    const pending = [root];
    while (pending.length > 0) {
        const directory = pending.pop();
        let entries;
        try {
            entries = fs.readdirSync(directory, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            if (entry.isFileName === undefined) {
                // Node < 20 compatibility fallback is not needed; Dirent has isFile/isDirectory.
            }
            const absolute = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && !entry.name.startsWith('.git')) {
                    pending.push(absolute);
                }
            } else if (entry.isFile() && entry.name === basename) {
                return absolute;
            }
        }
    }
    return null;
}

/**
 * Locate the dashboard data used by the Extension Host suites for either the
 * manifest fixture, the legacy fixture, or a real project supplied via env.
 */
function projectPaths(root) {
    const resolvedRoot = path.resolve(root);
    const manifestPath = path.join(resolvedRoot, '.view-contracts.json');
    if (fs.existsSync(manifestPath)) {
        let manifest = null;
        try {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        } catch {
            manifest = null;
        }
        const templateCandidates = [];
        if (manifest && manifest.templateFiles && typeof manifest.templateFiles.dashboard === 'string') {
            templateCandidates.push(manifest.templateFiles.dashboard.replaceAll('\\', '/'));
        }
        for (const templateRoot of (manifest && manifest.templates) || []) {
            templateCandidates.push(path.posix.join(String(templateRoot).replaceAll('\\', '/'), 'dashboard.php'));
        }
        const templateRelative = templateCandidates.find((relative) => fs.existsSync(path.join(resolvedRoot, relative))) || templateCandidates[0] || 'resources/views/dashboard.php';
        const controllerAbsolute = findFileByBasename(resolvedRoot, 'DashboardController.php');
        if (!controllerAbsolute) {
            throw new Error(`DashboardController.php not found under ${resolvedRoot}`);
        }
        return {
            kind: 'manifest',
            manifestPath,
            templateAbsolute: path.resolve(resolvedRoot, templateRelative),
            templateRelative: templateRelative.replaceAll('\\', '/'),
            controllerAbsolute,
            controllerRelative: path.relative(resolvedRoot, controllerAbsolute).replaceAll('\\', '/'),
        };
    }
    return {
        kind: 'legacy',
        manifestPath: null,
        templateAbsolute: path.join(resolvedRoot, 'templates', 'dashboard.php'),
        templateRelative: 'templates/dashboard.php',
        controllerAbsolute: path.join(resolvedRoot, 'src', 'Controllers', 'DashboardController.php'),
        controllerRelative: 'src/Controllers/DashboardController.php',
    };
}

module.exports = {
    LEGACY_FIXTURE_ROOT,
    MANIFEST_FIXTURE_ROOT,
    FIXTURE_ROOT: MANIFEST_FIXTURE_ROOT,
    CHECKER_TOOL,
    prepareFixture,
    prepareMultiFixture,
    cleanupFixture,
    projectPaths,
};
