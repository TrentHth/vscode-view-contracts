'use strict';

/**
 * Pure Node helpers shared by the extension and unit tests.
 * No `vscode` import here: this module is cheap to load and easy to test.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const CONTRACT_FILE = 'config/view-contracts.php';
const TOOL_FILE = 'tools/view-contracts.php';
const MANIFEST_FILE = '.view-contracts.json';
const MANIFEST_SCHEMA_VERSION = 1;
const MIN_PHP_VERSION_ID = 80000;
const MIN_PHP_VERSION = '8.0';
const JSON_CAPABILITY = 'view-contracts-json:v1';

function isManifestProject(root, fsImpl = fs) {
    if (!root) {
        return false;
    }
    try {
        return fsImpl.existsSync(path.join(root, MANIFEST_FILE));
    } catch {
        return false;
    }
}

/** Legacy layout: config/view-contracts.php + templates/. No project tool is required. */
function isLegacyProject(root, fsImpl = fs) {
    if (!root) {
        return false;
    }
    try {
        return fsImpl.existsSync(path.join(root, CONTRACT_FILE))
            && fsImpl.statSync(path.join(root, 'templates')).isDirectory();
    } catch {
        return false;
    }
}

function isContractProject(root, fsImpl = fs) {
    return isManifestProject(root, fsImpl) || isLegacyProject(root, fsImpl);
}

function isSafeRelativePath(value) {
    if (typeof value !== 'string') {
        return false;
    }
    const normalized = value.trim().replaceAll('\\', '/');
    if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
        return false;
    }
    return !normalized.split('/').includes('..');
}

function manifestPathList(value, field) {
    if (!Array.isArray(value)) {
        throw new Error(`${MANIFEST_FILE}: "${field}" must be an array of project-relative paths.`);
    }
    const result = [];
    for (const entry of value) {
        if (!isSafeRelativePath(entry)) {
            throw new Error(`${MANIFEST_FILE}: "${field}" contains an invalid or non-relative path (${String(entry)}).`);
        }
        const normalized = entry.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '') || '.';
        if (!result.includes(normalized)) {
            result.push(normalized);
        }
    }
    return result;
}

function manifestTemplateFiles(value) {
    if (value === undefined) {
        return {};
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${MANIFEST_FILE}: "templateFiles" must be an object mapping template names to paths.`);
    }
    const result = {};
    for (const [template, relative] of Object.entries(value)) {
        if (!isSafeRelativePath(relative)) {
            throw new Error(`${MANIFEST_FILE}: "templateFiles" contains an invalid path for ${template}.`);
        }
        result[template] = relative.trim().replaceAll('\\', '/').replace(/^\.\//, '');
    }
    return result;
}

function manifestContractNames(contracts, templateFiles) {
    const names = new Set();
    if (contracts && typeof contracts === 'object' && !Array.isArray(contracts)) {
        for (const group of ['views', 'layouts', 'partials']) {
            const entries = contracts[group];
            if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
                for (const name of Object.keys(entries)) {
                    names.add(name);
                }
            }
        }
    }
    for (const name of Object.keys(templateFiles || {})) {
        names.add(name);
    }
    return [...names];
}

/**
 * Read the project descriptor. A malformed manifest is still returned with
 * `error` set so the app stays visible and the checker can report VC001.
 */
function readProject(root, fsImpl = fs) {
    if (!root) {
        return null;
    }
    const resolved = path.resolve(root);
    const manifestPath = path.join(resolved, MANIFEST_FILE);
    if (isManifestProject(resolved, fsImpl)) {
        const project = {
            kind: 'manifest',
            root: resolved,
            manifestPath,
            sources: [],
            templates: [],
            templateFiles: {},
            contracts: null,
            contractNames: [],
            error: null,
        };
        try {
            const parsed = JSON.parse(fsImpl.readFileSync(manifestPath, 'utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error(`${MANIFEST_FILE} must contain a JSON object.`);
            }
            if (parsed.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
                throw new Error(`${MANIFEST_FILE}: unsupported schemaVersion (expected ${MANIFEST_SCHEMA_VERSION}).`);
            }
            project.sources = manifestPathList(parsed.sources ?? [], 'sources');
            project.templates = manifestPathList(parsed.templates ?? [], 'templates');
            project.templateFiles = manifestTemplateFiles(parsed.templateFiles);
            project.contracts = (parsed.contracts && typeof parsed.contracts === 'object' && !Array.isArray(parsed.contracts))
                ? parsed.contracts
                : null;
            project.name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : path.basename(resolved);
            project.contractNames = manifestContractNames(project.contracts, project.templateFiles);
        } catch (error) {
            project.error = String(error && error.message ? error.message : error);
        }
        return project;
    }
    if (isLegacyProject(resolved, fsImpl)) {
        return {
            kind: 'legacy',
            root: resolved,
            manifestPath: null,
            sources: ['src/Controllers', 'public/index.php'],
            templates: ['templates'],
            templateFiles: {},
            contracts: null,
            contractNames: [],
            error: null,
        };
    }
    return null;
}

function joinProjectPath(root, relative) {
    return path.resolve(root, relative);
}

/** Resolve a contract template through templateFiles first, then template roots. */
function resolveTemplateFile(project, template, fsImpl = fs) {
    if (!project || typeof template !== 'string') {
        return null;
    }
    const candidate = (relative) => {
        try {
            const absolute = path.resolve(project.root, relative);
            return fsImpl.statSync(absolute).isFile() ? absolute : null;
        } catch {
            return null;
        }
    };
    if (project.kind === 'legacy') {
        return candidate(path.posix.join('templates', `${template}.php`));
    }
    if (project.templateFiles && project.templateFiles[template]) {
        return candidate(project.templateFiles[template]);
    }
    for (const root of project.templates || []) {
        const relative = path.posix.join(root.replaceAll('\\', '/'), `${template}.php`);
        const found = candidate(relative);
        if (found) {
            return found;
        }
    }
    return null;
}

/** Reverse mapping used by CodeLens: absolute template file → contract name. */
function templateForFile(project, filePath, fsImpl = fs) {
    if (!project || !filePath) {
        return null;
    }
    const absolute = path.resolve(filePath);
    if (project.kind === 'legacy') {
        const relative = path.relative(project.root, absolute).replaceAll('\\', '/');
        return /^templates\/.+\.php$/.test(relative) ? relative.slice('templates/'.length, -'.php'.length) : null;
    }
    for (const name of project.contractNames || []) {
        const resolved = resolveTemplateFile(project, name, fsImpl);
        if (resolved && path.resolve(resolved) === absolute) {
            return name;
        }
    }
    if (absolute.toLowerCase().endsWith('.php')) {
        for (const root of project.templates || []) {
            const base = path.resolve(project.root, root);
            const relative = path.relative(base, absolute);
            if (relative && !relative.startsWith('..') && !path.isAbsolute(relative) && relative.toLowerCase().endsWith('.php')) {
                return relative.replaceAll('\\', '/').slice(0, -4);
            }
        }
    }
    return null;
}

function isSourceFile(project, filePath, fsImpl = fs) {
    if (!project || !filePath) {
        return false;
    }
    const absolute = path.resolve(filePath);
    if (project.kind === 'legacy') {
        const relative = path.relative(project.root, absolute).replaceAll('\\', '/');
        return relative === 'public/index.php' || /^src\/Controllers\/[^/]+\.php$/.test(relative);
    }
    if (!absolute.toLowerCase().endsWith('.php')) {
        return false;
    }
    for (const source of project.sources || []) {
        const base = path.resolve(project.root, source);
        let directory = !base.toLowerCase().endsWith('.php');
        try {
            directory = fsImpl.statSync(base).isDirectory();
        } catch {
            // A missing path without a .php suffix is treated as a directory.
        }
        if (directory) {
            const relative = path.relative(base, absolute);
            if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
                return true;
            }
        } else if (base === absolute) {
            return true;
        }
    }
    return false;
}

function sourceFiles(root, source, fsImpl = fs) {
    const base = path.resolve(root, source);
    let stat;
    try {
        stat = fsImpl.statSync(base);
    } catch {
        return [];
    }
    if (stat.isDirectory()) {
        return walkPhpFiles(base, [], fsImpl);
    }
    return stat.isFile() ? [base] : [];
}

/** Relative glob patterns for VS Code file watchers. */
function watchPatterns(root, fsImpl = fs) {
    const project = readProject(root, fsImpl);
    if (!project) {
        return [];
    }
    if (project.kind === 'legacy') {
        return [
            CONTRACT_FILE,
            'templates/**/*.php',
            'src/Controllers/**/*.php',
            'public/index.php',
        ];
    }
    const patterns = [MANIFEST_FILE];
    const add = (value) => {
        const normalized = value.replaceAll('\\', '/').replace(/^\.\//, '');
        if (!patterns.includes(normalized)) {
            patterns.push(normalized);
        }
    };
    if (project.error) {
        return patterns;
    }
    for (const rootDir of project.templates) {
        add(rootDir === '.' ? '**/*.php' : `${rootDir}/**/*.php`);
    }
    for (const relative of Object.values(project.templateFiles)) {
        add(relative);
    }
    for (const source of project.sources) {
        const base = path.resolve(project.root, source);
        let directory = !base.toLowerCase().endsWith('.php');
        try {
            directory = fsImpl.statSync(base).isDirectory();
        } catch {
            // Missing source with a .php suffix is a file; otherwise a directory.
        }
        add(directory ? (source === '.' ? '**/*.php' : `${source}/**/*.php`) : source);
    }
    return patterns;
}

/** Common layout roots for starter projects (used by the Initialize command). */
function detectLayout(root, fsImpl = fs) {
    const templates = [];
    const sources = [];
    const templateCandidates = [
        'templates', 'views', 'resources/views', 'resources/templates', 'template',
        'app/Views', 'app/views', 'src/Views', 'src/views', 'application/views',
    ];
    const sourceCandidates = [
        'src/Controllers', 'app/Http/Controllers', 'app/Controllers', 'app/controllers',
        'controllers', 'Controllers', 'src/Http/Controllers', 'src/controllers',
        'public/index.php', 'index.php', 'routes/web.php', 'app/routes.php', 'routes.php',
    ];
    for (const relative of templateCandidates) {
        try {
            if (fsImpl.statSync(path.resolve(root, relative)).isDirectory()) {
                templates.push(relative);
            }
        } catch {
            // Candidate does not exist.
        }
    }
    for (const relative of sourceCandidates) {
        try {
            if (fsImpl.statSync(path.resolve(root, relative)).isFile()) {
                sources.push(relative);
            } else if (fsImpl.statSync(path.resolve(root, relative)).isDirectory()) {
                sources.push(relative);
            }
        } catch {
            // Candidate does not exist.
        }
    }
    return { templates, sources };
}

/**
 * Build the single-file project descriptor. Legacy projects keep their
 * contracts (exported by the bundled checker); other layouts start with empty
 * contract groups and detected common paths.
 */
function createStarterManifest(root, contracts = null, fsImpl = fs) {
    const resolved = path.resolve(root);
    const normalizedContracts = contracts && typeof contracts === 'object' && !Array.isArray(contracts)
        ? contracts
        : {};
    const legacy = isLegacyProject(resolved, fsImpl);
    let templates;
    let sources;
    if (legacy) {
        templates = ['templates'];
        sources = ['src/Controllers', 'public/index.php'].filter((relative) => {
            try {
                return Boolean(fsImpl.statSync(path.resolve(resolved, relative)));
            } catch {
                return false;
            }
        });
    } else {
        ({ templates, sources } = detectLayout(resolved, fsImpl));
    }
    const manifest = {
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        name: path.basename(resolved),
        contracts: {
            views: (normalizedContracts.views && typeof normalizedContracts.views === 'object' && !Array.isArray(normalizedContracts.views)) ? normalizedContracts.views : {},
            layouts: (normalizedContracts.layouts && typeof normalizedContracts.layouts === 'object' && !Array.isArray(normalizedContracts.layouts)) ? normalizedContracts.layouts : {},
            partials: (normalizedContracts.partials && typeof normalizedContracts.partials === 'object' && !Array.isArray(normalizedContracts.partials)) ? normalizedContracts.partials : {},
        },
        sources,
        templates,
        templateFiles: {},
    };
    return manifest;
}

function writeManifest(root, manifest, options = {}, fsImpl = fs) {
    const resolved = path.resolve(root);
    const manifestPath = path.join(resolved, MANIFEST_FILE);
    if (!options.overwrite && fsImpl.existsSync(manifestPath)) {
        throw new Error(`${MANIFEST_FILE} already exists in ${resolved}`);
    }
    fsImpl.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    return manifestPath;
}

/**
 * Find every contract app in the workspace. Configured roots win when present;
 * otherwise each workspace folder and its immediate child folders are checked.
 */
function findAppRoots(workspaceFolders = [], configuredRoots = [], fsImpl = fs) {
    const roots = workspaceFolders
        .map((folder) => (typeof folder === 'string' ? folder : folder?.uri?.fsPath || folder?.fsPath))
        .filter(Boolean);
    const configured = (Array.isArray(configuredRoots) ? configuredRoots : [configuredRoots])
        .filter((value) => typeof value === 'string' && value.trim() !== '')
        .map((value) => value.trim());
    const found = [];
    const seen = new Set();
    const add = (candidate) => {
        const resolved = path.resolve(candidate);
        if (seen.has(resolved)) {
            return false;
        }
        seen.add(resolved);
        if (isContractProject(resolved, fsImpl)) {
            found.push(resolved);
            return true;
        }
        return false;
    };

    if (configured.length > 0) {
        const base = roots[0] || process.cwd();
        for (const value of configured) {
            add(path.isAbsolute(value) ? value : path.resolve(base, value));
        }
        return found;
    }

    for (const root of roots) {
        const resolvedRoot = path.resolve(root);
        if (add(resolvedRoot)) {
            continue;
        }
        let entries;
        try {
            entries = fsImpl.readdirSync(resolvedRoot, { withFileTypes: true });
        } catch {
            continue;
        }
        entries.sort((left, right) => left.name.localeCompare(right.name));
        for (const entry of entries) {
            if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
                add(path.join(resolvedRoot, entry.name));
            }
        }
    }
    return found;
}

function findAppRoot(workspaceFolders = [], configuredRoot = '', fsImpl = fs) {
    return findAppRoots(workspaceFolders, configuredRoot, fsImpl)[0] || null;
}

function looksLikePath(command) {
    return path.isAbsolute(command) || command.includes('/') || command.includes('\\');
}

function addCandidate(list, seen, candidate) {
    const key = [candidate.command, ...candidate.args].join('\u0000');
    if (seen.has(key)) {
        return;
    }
    seen.add(key);
    list.push(candidate);
}

/**
 * Ordered PHP candidates: configured path, bundled project runtime, PATH.
 * A configured path that does not exist is still listed so the preflight can
 * report it; selectPhp() then falls through to the bundled/PATH runtimes.
 */
function phpCandidates(appRoot, configuredPhp = '', fsImpl = fs, platform = process.platform) {
    const list = [];
    const seen = new Set();
    const withIni = (command, source) => {
        const ini = path.join(path.dirname(command), 'php.ini');
        let args = [];
        try {
            if (fsImpl.existsSync(ini)) {
                args = ['-c', ini];
            }
        } catch {
            // A runtime without a discoverable php.ini is still usable.
        }
        return { command, args, source };
    };

    if (configuredPhp) {
        addCandidate(list, seen, withIni(configuredPhp, 'setting'));
    }
    const exe = platform === 'win32' ? 'php.exe' : 'php';
    for (const candidate of [
        path.resolve(appRoot, '..', 'tools', 'php', exe),
        path.resolve(appRoot, 'tools', 'php', exe),
    ]) {
        try {
            if (fsImpl.existsSync(candidate)) {
                addCandidate(list, seen, withIni(candidate, 'bundled'));
            }
        } catch {
            // Try the next candidate.
        }
    }
    addCandidate(list, seen, { command: 'php', args: [], source: 'PATH' });
    return list;
}

/** First plausible candidate without spawning PHP; selectPhp() probes for real. */
function resolvePhp(appRoot, configuredPhp = '', fsImpl = fs, platform = process.platform) {
    const candidates = phpCandidates(appRoot, configuredPhp, fsImpl, platform);
    for (const candidate of candidates) {
        if (!looksLikePath(candidate.command)) {
            return candidate;
        }
        try {
            if (fsImpl.existsSync(candidate.command)) {
                return candidate;
            }
        } catch {
            // Fall through to the next candidate.
        }
    }
    return { command: 'php', args: [], source: 'PATH' };
}

function formatPhpVersion(versionId) {
    const major = Math.floor(versionId / 10000);
    const minor = Math.floor(versionId / 100) % 100;
    const patch = versionId % 100;
    return `${major}.${minor}.${patch}`;
}

function probePhp(candidate, options = {}) {
    const timeoutMs = options.timeoutMs ?? 5000;
    const started = process.hrtime.bigint();
    return new Promise((resolve) => {
        execFile(
            candidate.command,
            [...(candidate.args || []), '-r', 'echo PHP_VERSION_ID;'],
            {
                timeout: timeoutMs,
                windowsHide: true,
                encoding: 'utf8',
                maxBuffer: 4096,
                env: { ...process.env, NO_COLOR: '1' },
            },
            (error, stdout, stderr) => {
                const durationMs = Math.round(Number(process.hrtime.bigint() - started) / 1e4) / 100;
                if (error) {
                    const errorText = error.killed
                        ? `timeout after ${timeoutMs}ms`
                        : String(error.message || error.code || 'spawn failed');
                    resolve({ ok: false, durationMs, errorText });
                    return;
                }
                const match = /^(\d{4,6})$/.exec(String(stdout || '').trim());
                if (!match) {
                    const detail = String(stderr || '').trim().slice(0, 200);
                    resolve({
                        ok: false,
                        durationMs,
                        errorText: detail ? `unexpected version output: ${detail}` : 'unexpected version output',
                    });
                    return;
                }
                const versionId = Number(match[1]);
                resolve({ ok: true, durationMs, versionId, version: formatPhpVersion(versionId) });
            }
        );
    });
}

/** Probe candidates in order and pick the first one that runs and meets the minimum version. */
async function selectPhp(appRoot, configuredPhp = '', options = {}) {
    const candidates = phpCandidates(appRoot, configuredPhp, options.fs || fs, options.platform || process.platform);
    const probe = options.probe || probePhp;
    const probeOptions = { timeoutMs: options.probeTimeoutMs ?? 5000 };
    const minVersionId = options.minVersionId ?? MIN_PHP_VERSION_ID;
    const attempts = [];
    for (const candidate of candidates) {
        const result = await probe(candidate, probeOptions);
        const attempt = { ...candidate, ...result };
        if (result.ok) {
            attempt.tooOld = result.versionId < minVersionId;
            if (!attempt.tooOld) {
                attempts.push(attempt);
                return {
                    ok: true,
                    php: candidate,
                    versionId: result.versionId,
                    version: result.version,
                    source: candidate.source,
                    durationMs: result.durationMs,
                    attempts,
                };
            }
            attempt.errorText = `PHP ${result.version} is older than required ${formatPhpVersion(minVersionId)}`;
        }
        attempts.push(attempt);
    }
    return { ok: false, attempts, minVersion: formatPhpVersion(minVersionId) };
}

function supportsStructuredOutput(appRoot, fsImpl = fs) {
    try {
        return fsImpl.readFileSync(path.join(appRoot, TOOL_FILE), 'utf8').includes(JSON_CAPABILITY);
    } catch {
        return false;
    }
}

function walkPhpFiles(dir, result = [], fsImpl = fs) {
    let entries;
    try {
        entries = fsImpl.readdirSync(dir, { withFileTypes: true });
    } catch {
        return result;
    }
    for (const entry of entries) {
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkPhpFiles(absolute, result, fsImpl);
        } else if (entry.isFile() && entry.name.endsWith('.php')) {
            result.push(absolute);
        }
    }
    return result;
}

function projectFiles(appRoot, fsImpl = fs) {
    const project = readProject(appRoot, fsImpl);
    if (!project) {
        return [];
    }
    const files = new Set();
    if (project.kind === 'legacy') {
        for (const relative of [CONTRACT_FILE, 'public/index.php']) {
            const absolute = path.join(project.root, relative);
            if (fsImpl.existsSync(absolute)) {
                files.add(absolute);
            }
        }
        for (const absolute of walkPhpFiles(path.join(project.root, 'templates'), [], fsImpl)) {
            files.add(absolute);
        }
        for (const absolute of walkPhpFiles(path.join(project.root, 'src', 'Controllers'), [], fsImpl)) {
            files.add(absolute);
        }
        return [...files].sort();
    }
    files.add(project.manifestPath);
    if (project.error) {
        return [...files];
    }
    for (const name of project.contractNames) {
        const template = resolveTemplateFile(project, name, fsImpl);
        if (template) {
            files.add(template);
        }
    }
    for (const source of project.sources) {
        for (const absolute of sourceFiles(project.root, source, fsImpl)) {
            files.add(absolute);
        }
    }
    return [...files].sort();
}

/**
 * Cheap change detector: stat metadata only, never hashes file contents.
 * A changed fingerprint means the PHP CLI should run; an unchanged one can reuse the last result.
 */
function fingerprint(appRoot, fsImpl = fs) {
    const digest = crypto.createHash('sha1');
    for (const absolute of projectFiles(appRoot, fsImpl)) {
        try {
            const stat = fsImpl.statSync(absolute);
            digest.update(path.relative(appRoot, absolute).replaceAll('\\', '/'));
            digest.update(':');
            digest.update(String(stat.mtimeMs));
            digest.update(':');
            digest.update(String(stat.ctimeMs));
            digest.update(':');
            digest.update(String(stat.size));
            digest.update('\n');
        } catch {
            // The watcher will schedule another check if a file is being replaced.
        }
    }
    return digest.digest('hex');
}

function isRelevantFile(appRoot, filePath) {
    if (!appRoot || !filePath) {
        return false;
    }
    const project = readProject(appRoot);
    if (!project) {
        return false;
    }
    const absolute = path.resolve(filePath);
    const relative = path.relative(project.root, absolute).replaceAll('\\', '/');
    if (!relative || relative.startsWith('..')) {
        return false;
    }
    if (project.kind === 'legacy') {
        return relative === CONTRACT_FILE
            || relative === 'public/index.php'
            || /^templates\/.+\.php$/.test(relative)
            || /^src\/Controllers\/[^/]+\.php$/.test(relative);
    }
    if (relative === MANIFEST_FILE) {
        return true;
    }
    if (project.error) {
        return false;
    }
    if (isSourceFile(project, absolute)) {
        return true;
    }
    if (!absolute.toLowerCase().endsWith('.php')) {
        return false;
    }
    for (const name of project.contractNames) {
        const template = resolveTemplateFile(project, name);
        if (template && path.resolve(template) === absolute) {
            return true;
        }
    }
    for (const root of project.templates) {
        const base = path.resolve(project.root, root);
        const inside = path.relative(base, absolute);
        if (inside && !inside.startsWith('..') && !path.isAbsolute(inside)) {
            return true;
        }
    }
    return false;
}

function runCli(appRoot, php, mode = '--check', options = {}) {
    const timeoutMs = options.timeoutMs ?? 8000;
    const maxBufferBytes = options.maxBufferBytes ?? 1024 * 1024;
    const cliPath = options.cliPath || path.join(appRoot, TOOL_FILE);
    const modeArgs = Array.isArray(mode) ? mode : [mode];
    const started = process.hrtime.bigint();
    return new Promise((resolve) => {
        execFile(
            php.command,
            [...php.args, cliPath, ...modeArgs],
            {
                cwd: appRoot,
                windowsHide: true,
                timeout: timeoutMs,
                maxBuffer: maxBufferBytes,
                encoding: 'utf8',
                env: { ...process.env, NO_COLOR: '1' },
            },
            (error, stdout, stderr) => {
                const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
                let exitCode = 0;
                let errorText = '';
                if (error) {
                    exitCode = typeof error.code === 'number' ? error.code : 1;
                    if (error.killed) {
                        errorText = `timeout after ${timeoutMs}ms`;
                    } else if (typeof error.code !== 'number') {
                        // A normal non-zero exit is expected for contract failures; only process errors get errorText.
                        errorText = String(error.message || error.code || 'spawn failed');
                    }
                }
                resolve({
                    exitCode,
                    stdout: String(stdout || ''),
                    stderr: String(stderr || ''),
                    durationMs: Math.round(elapsed * 10) / 10,
                    errorText,
                });
            }
        );
    });
}

function normalizeLines(text) {
    return String(text || '').replaceAll('\r\n', '\n').split('\n').map((line) => line.trim()).filter(Boolean);
}

function classifyIssue(line) {
    let file = '';
    let message = line;
    const location = /^((?:src\/Controllers|public|config|tools|templates)\/[^:\n]+\.php):\s*(.+)$/.exec(line);
    if (location) {
        file = location[1];
        message = location[2];
    }
    let match;
    if ((match = /view "([^"]+)" is missing contract data key(?:\(s\)|s)?: (.+)\.$/.exec(message))) {
        const keys = match[2].split(/,\s*/);
        return {
            code: 'VC101',
            severity: 'error',
            file,
            template: match[1],
            missing: keys,
            detail: match[2],
            message: `view "${match[1]}" is missing contract data keys: ${match[2]}.`,
        };
    }
    if ((match = /View::render\(([^)]+)\) passes undeclared data keys: (.+)\.$/.exec(message))) {
        const keys = match[2].split(/,\s*/);
        return {
            code: 'VC102',
            severity: 'error',
            file,
            template: match[1],
            extra: keys,
            detail: match[2],
            message: `View::render(${match[1]}) passes undeclared data keys: ${match[2]}.`,
        };
    }
    if ((match = /references undeclared view contract "([^"]+)"/.exec(message))) {
        return {
            code: 'VC103',
            severity: 'error',
            file,
            template: match[1],
            message: `View::render() references an unregistered view contract "${match[1]}".`,
        };
    }
    if ((match = /View::render\(([^)]+)\) contains duplicate top-level keys/.exec(message))) {
        return {
            code: 'VC104',
            severity: 'error',
            file,
            template: match[1],
            message: `View::render(${match[1]}) has duplicate top-level data keys.`,
        };
    }
    if ((match = /Contract "([^"]+)" has no matching literal View::render\(\) call/.exec(message))) {
        return {
            code: 'VC105',
            severity: 'error',
            template: match[1],
            file: CONTRACT_FILE,
            message: `Contract "${match[1]}" has no matching literal View::render() call.`,
        };
    }
    return {
        code: 'VC001',
        severity: 'error',
        file: file || CONTRACT_FILE,
        detail: message,
        message: `View Contracts tool reported: ${message}`,
    };
}

function okSummary(templates, calls) {
    return `View contracts OK: ${templates} templates up to date; ${calls} View::render calls matched their contracts.`;
}

/**
 * Parse stdout/stderr from `tools/view-contracts.php --check` (text format).
 * Messages are English; the extension localizes them by issue code.
 */
function parseCheckOutput(stdout, stderr = '') {
    const outLines = normalizeLines(stdout);
    const errLines = normalizeLines(stderr);
    const staleTemplates = [];
    const missingTemplates = [];
    const issues = [];
    for (const line of outLines) {
        const match = /^(STALE|MISSING)\s+(templates\/[a-z0-9_/-]+\.php)$/.exec(line);
        if (!match) {
            continue;
        }
        const rel = match[2];
        const template = rel.slice('templates/'.length, -'.php'.length);
        if (match[1] === 'STALE') {
            staleTemplates.push(rel);
            issues.push({
                code: 'VC201',
                severity: 'warning',
                file: rel,
                template,
                message: 'The view @var hint block is stale; sync the view contracts.',
            });
        } else {
            missingTemplates.push(rel);
            issues.push({
                code: 'VC202',
                severity: 'warning',
                file: rel,
                template,
                message: 'The template is missing its generated view contract @var hint block.',
            });
        }
    }
    const okLine = outLines.find((line) => line.startsWith('View contracts OK:')) || '';
    if (okLine) {
        const counts = /^View contracts OK: (\d+) templates? up to date; (\d+) View::render calls? matched/.exec(okLine);
        const result = { status: 'ok', summary: okLine, staleTemplates: [], missingTemplates: [], issues: [] };
        if (counts) {
            result.templates = Number(counts[1]);
            result.calls = Number(counts[2]);
        }
        return result;
    }
    if (issues.length > 0) {
        return {
            status: 'issues',
            summary: `View hint blocks need sync: ${issues.length} template(s).`,
            staleTemplates,
            missingTemplates,
            issues,
        };
    }
    // Error messages may start with the "View contracts failed:" prefix on stderr.
    const raw = errLines.map((line) => line.replace(/^View contracts failed:\s*/, ''));
    for (const line of raw) {
        if (!line || line.startsWith('Run: php tools/view-contracts.php')) {
            continue;
        }
        issues.push(classifyIssue(line));
    }
    if (issues.length === 0) {
        const fallback = [...outLines, ...errLines].find((line) => !line.startsWith('Run:')) || 'check failed without output';
        issues.push({
            code: 'VC001',
            severity: 'error',
            file: CONTRACT_FILE,
            detail: fallback,
            message: `View Contracts tool reported: ${fallback}`,
        });
    }
    return {
        status: 'error',
        summary: `View Contracts check failed: ${issues.length} issue(s).`,
        staleTemplates: [],
        missingTemplates: [],
        issues,
    };
}

/**
 * Parse the optional structured protocol (`--check --format=json`).
 * Returns null when the output is not a schemaVersion 1 payload.
 */
function parseJsonCheckOutput(stdout) {
    const text = String(stdout || '').trim();
    if (!text) {
        return null;
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        return null;
    }
    if (!data || data.schemaVersion !== 1 || !Array.isArray(data.issues)) {
        return null;
    }
    const issues = [];
    for (const raw of data.issues) {
        if (!raw || typeof raw !== 'object') {
            continue;
        }
        const code = String(raw.code || 'VC001');
        const warning = code === 'VC201' || code === 'VC202';
        const severity = warning ? 'warning' : (raw.severity === 'warning' ? 'warning' : 'error');
        let file = typeof raw.file === 'string' ? raw.file.replaceAll('\\', '/') : CONTRACT_FILE;
        let template = typeof raw.template === 'string' ? raw.template : '';
        if (!template && warning) {
            const match = /^templates\/(.+)\.php$/.exec(file);
            if (match) {
                template = match[1];
            }
        }
        const issue = {
            code,
            severity,
            file,
            message: typeof raw.message === 'string' ? raw.message : '',
        };
        if (template) {
            issue.template = template;
        }
        if (Number.isInteger(raw.line) && raw.line > 0) {
            issue.line = raw.line - 1;
        }
        if (Array.isArray(raw.missing)) {
            issue.missing = raw.missing.map(String);
        }
        if (Array.isArray(raw.extra)) {
            issue.extra = raw.extra.map(String);
        }
        if (code === 'VC001') {
            issue.detail = typeof raw.detail === 'string' ? raw.detail : issue.message;
        }
        issues.push(issue);
    }
    const staleTemplates = issues.filter((issue) => issue.code === 'VC201').map((issue) => issue.file);
    const missingTemplates = issues.filter((issue) => issue.code === 'VC202').map((issue) => issue.file);
    const summary = data.summary && typeof data.summary === 'object' ? data.summary : {};
    const templates = Number.isInteger(summary.templates) ? summary.templates : undefined;
    const calls = Number.isInteger(summary.renderCalls) ? summary.renderCalls : undefined;
    const hasError = issues.some((issue) => issue.severity === 'error');
    let result;
    if (issues.length > 0) {
        result = {
            status: hasError ? 'error' : 'issues',
            summary: hasError
                ? `View Contracts check failed: ${issues.length} issue(s).`
                : `View hint blocks need sync: ${issues.length} template(s).`,
            staleTemplates,
            missingTemplates,
            issues,
        };
    } else if (data.ok === false) {
        result = {
            status: 'error',
            summary: 'View Contracts check failed: 1 issue(s).',
            staleTemplates: [],
            missingTemplates: [],
            issues: [{
                code: 'VC001',
                severity: 'error',
                file: CONTRACT_FILE,
                detail: 'check failed',
                message: 'View Contracts tool reported: check failed',
            }],
        };
    } else {
        result = {
            status: 'ok',
            summary: templates !== undefined && calls !== undefined ? okSummary(templates, calls) : 'View contracts OK.',
            staleTemplates: [],
            missingTemplates: [],
            issues: [],
        };
    }
    if (templates !== undefined) {
        result.templates = templates;
    }
    if (calls !== undefined) {
        result.calls = calls;
    }
    return result;
}

function findRenderCallsInText(text) {
    const calls = [];
    const pattern = /View::render\s*\(\s*(['"])([a-z0-9_/-]+)\1/g;
    let match;
    while ((match = pattern.exec(text)) !== null) {
        calls.push({
            line: text.slice(0, match.index).split('\n').length - 1,
            template: match[2],
        });
    }
    return calls;
}

function findRenderCallLine(text, template) {
    const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`View::render\\s*\\(\\s*(['"])${escaped}\\1`).exec(text);
    return match ? text.slice(0, match.index).split('\n').length - 1 : 0;
}

function findMarkerLine(text) {
    const lines = String(text || '').split('\n');
    const index = lines.findIndex((line) => line.includes('view-contracts:start') || line.includes('view-contracts:end'));
    return index < 0 ? 0 : index;
}

module.exports = {
    CONTRACT_FILE,
    TOOL_FILE,
    MANIFEST_FILE,
    MANIFEST_SCHEMA_VERSION,
    MIN_PHP_VERSION_ID,
    MIN_PHP_VERSION,
    JSON_CAPABILITY,
    isManifestProject,
    isLegacyProject,
    isContractProject,
    readProject,
    resolveTemplateFile,
    templateForFile,
    isSourceFile,
    sourceFiles,
    watchPatterns,
    detectLayout,
    createStarterManifest,
    writeManifest,
    findAppRoots,
    findAppRoot,
    phpCandidates,
    resolvePhp,
    formatPhpVersion,
    probePhp,
    selectPhp,
    supportsStructuredOutput,
    projectFiles,
    fingerprint,
    isRelevantFile,
    runCli,
    parseCheckOutput,
    parseJsonCheckOutput,
    findRenderCallsInText,
    findRenderCallLine,
    findMarkerLine,
};
