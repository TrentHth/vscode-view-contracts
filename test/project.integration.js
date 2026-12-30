'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const core = require('../lib/core');
const { prepareFixture, cleanupFixture, CHECKER_TOOL } = require('./fixture');

function checkerArgs(root, project) {
    return project.kind === 'manifest'
        ? ['--project', path.join(root, core.MANIFEST_FILE)]
        : ['--root', root];
}

async function runProject(root, expectedCounts) {
    const project = core.readProject(root);
    assert.ok(project, `project should be readable: ${root}`);
    assert.equal(project.error, null, project.error);
    const selected = await core.selectPhp(root, process.env.VIEW_CONTRACTS_TEST_PHP || '');
    assert.equal(selected.ok, true, JSON.stringify(selected.attempts));
    assert.ok(selected.versionId >= core.MIN_PHP_VERSION_ID);
    const php = selected.php;
    const args = checkerArgs(root, project);
    const before = core.fingerprint(root);

    const samples = [];
    let lastParsed;
    for (let i = 0; i < 5; i++) {
        const raw = await core.runCli(root, php, [...args, '--check', '--format=json'], { cliPath: CHECKER_TOOL });
        assert.equal(raw.exitCode, 0, raw.stderr || raw.errorText);
        const parsed = core.parseJsonCheckOutput(raw.stdout);
        assert.ok(parsed, 'bundled checker JSON should parse');
        assert.equal(parsed.status, 'ok', parsed.summary);
        assert.ok(parsed.templates > 0 && parsed.calls > 0);
        if (expectedCounts) {
            assert.equal(parsed.templates, expectedCounts.templates);
            assert.equal(parsed.calls, expectedCounts.calls);
        }
        samples.push(raw.durationMs);
        lastParsed = parsed;
    }
    samples.sort((left, right) => left - right);

    // Legacy text mode remains available from the same bundled checker.
    const textRaw = await core.runCli(root, php, [...args, '--check'], { cliPath: CHECKER_TOOL });
    assert.equal(textRaw.exitCode, 0, textRaw.stderr || textRaw.errorText);
    const textParsed = core.parseCheckOutput(textRaw.stdout, textRaw.stderr);
    assert.equal(textParsed.status, 'ok');
    assert.equal(textParsed.templates, lastParsed.templates);
    assert.equal(textParsed.calls, lastParsed.calls);

    assert.equal(core.fingerprint(root), before, 'read-only check must not modify project files');

    const fingerprintTimes = [];
    for (let i = 0; i < 30; i++) {
        const started = performance.now();
        core.fingerprint(root);
        fingerprintTimes.push(performance.now() - started);
    }
    fingerprintTimes.sort((left, right) => left - right);

    // Windows checkouts may use CRLF even when the repository stores LF.
    let crlfVerified = false;
    if (expectedCounts) {
        const templateFiles = project.contractNames.map((name) => core.resolveTemplateFile(project, name)).filter(Boolean);
        assert.equal(templateFiles.length, project.contractNames.length, 'every fixture contract should resolve to a template file');
        for (const templateFile of templateFiles) {
            const content = fs.readFileSync(templateFile, 'utf8').replace(/\r?\n/g, '\r\n');
            fs.writeFileSync(templateFile, content);
        }
        const crlfRaw = await core.runCli(root, php, [...args, '--check', '--format=json'], { cliPath: CHECKER_TOOL });
        assert.equal(crlfRaw.exitCode, 0, crlfRaw.stderr || crlfRaw.errorText);
        assert.equal(core.parseJsonCheckOutput(crlfRaw.stdout).status, 'ok', 'CRLF hint blocks should be treated as current');

        const dashboard = core.resolveTemplateFile(project, 'dashboard');
        const stale = fs.readFileSync(dashboard, 'utf8')
            .replace('@var string $greeting', '@var int $greeting')
            .replace(/\r?\n/g, '\r\n');
        fs.writeFileSync(dashboard, stale);
        const syncRaw = await core.runCli(root, php, [...args, '--sync'], { cliPath: CHECKER_TOOL });
        assert.equal(syncRaw.exitCode, 0, syncRaw.stderr || syncRaw.errorText);
        assert.equal(fs.readFileSync(dashboard, 'utf8').includes('\r\n'), true, 'sync should keep CRLF templates CRLF');
        const afterSync = await core.runCli(root, php, [...args, '--check', '--format=json'], { cliPath: CHECKER_TOOL });
        assert.equal(afterSync.exitCode, 0, afterSync.stderr || afterSync.errorText);
        assert.equal(core.parseJsonCheckOutput(afterSync.stdout).status, 'ok');
        crlfVerified = true;
    }

    const preflightMs = selected.attempts.reduce((total, attempt) => total + (attempt.durationMs || 0), 0);
    return {
        project: project.kind,
        appRoot: root,
        php: php.command,
        phpSource: selected.source,
        phpVersion: selected.version,
        preflightMs: Math.round(preflightMs * 10) / 10,
        outputProtocol: 'json',
        samplesMs: samples,
        medianMs: samples[Math.floor(samples.length / 2)],
        minMs: samples[0],
        fingerprintMedianMs: Math.round(fingerprintTimes[Math.floor(fingerprintTimes.length / 2)] * 100) / 100,
        fingerprintSamplesMs: fingerprintTimes.slice(0, 5).map((value) => Math.round(value * 100) / 100),
        projectFingerprintUnchanged: true,
        crlfVerified,
        legacyTextCompatible: true,
        summary: lastParsed.summary,
    };
}

async function main() {
    const results = [];
    for (const kind of ['manifest', 'legacy']) {
        const fixture = prepareFixture({ kind });
        try {
            results.push(await runProject(fixture.app, { templates: 4, calls: 2 }));
        } finally {
            cleanupFixture(fixture.base);
        }
    }
    const supplied = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    if (supplied) {
        results.push(await runProject(path.resolve(supplied), null));
    }
    console.log(JSON.stringify({ projects: results }, null, 2));
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
