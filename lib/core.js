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
const MIN_PHP_VERSION_ID = 80000;
const MIN_PHP_VERSION = '8.0';
const JSON_CAPABILITY = 'view-contracts-json:v1';

function isContractProject(root, fsImpl = fs) {
    if (!root) {
        return false;
    }
    return [CONTRACT_FILE, TOOL_FILE, 'templates'].every((relative) => {
        try {
            return fsImpl.existsSync(path.join(root, relative));
        } catch {
            return false;
        }
    });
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
    const files = new Set();
    for (const relative of [CONTRACT_FILE, TOOL_FILE, 'public/index.php']) {
        const absolute = path.join(appRoot, relative);
        if (fsImpl.existsSync(absolute)) {
            files.add(absolute);
        }
    }
    for (const absolute of walkPhpFiles(path.join(appRoot, 'templates'), [], fsImpl)) {
        files.add(absolute);
    }
    for (const absolute of walkPhpFiles(path.join(appRoot, 'src', 'Controllers'), [], fsImpl)) {
        files.add(absolute);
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
    const relative = path.relative(appRoot, path.resolve(filePath)).replaceAll('\\', '/');
    if (!relative || relative.startsWith('..')) {
        return false;
    }
    return relative === CONTRACT_FILE
        || relative === TOOL_FILE
        || relative === 'public/index.php'
        || /^templates\/.+\.php$/.test(relative)
        || /^src\/Controllers\/[^/]+\.php$/.test(relative);
}

function runCli(appRoot, php, mode = '--check', options = {}) {
    const timeoutMs = options.timeoutMs ?? 8000;
    const maxBufferBytes = options.maxBufferBytes ?? 1024 * 1024;
    const cliPath = path.join(appRoot, TOOL_FILE);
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
    MIN_PHP_VERSION_ID,
    MIN_PHP_VERSION,
    JSON_CAPABILITY,
    isContractProject,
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
