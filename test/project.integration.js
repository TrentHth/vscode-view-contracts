'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const core = require('../lib/core');
const { prepareFixture, cleanupFixture } = require('./fixture');

async function main() {
    const realRoot = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    let fixture = null;
    let foundRoot;
    if (realRoot) {
        foundRoot = core.findAppRoot([path.dirname(path.resolve(realRoot))]);
        assert.equal(foundRoot.toLowerCase(), path.resolve(realRoot).toLowerCase(), 'should discover the supplied app project');
    } else {
        fixture = prepareFixture();
        const found = core.findAppRoots([fixture.base]);
        assert.deepEqual(found.map((item) => item.toLowerCase()), [fixture.app.toLowerCase()]);
        foundRoot = found[0];
    }

    try {
        const selected = await core.selectPhp(foundRoot, process.env.VIEW_CONTRACTS_TEST_PHP || '');
        assert.equal(selected.ok, true, JSON.stringify(selected.attempts));
        assert.ok(selected.versionId >= core.MIN_PHP_VERSION_ID);
        const php = selected.php;
        const structured = core.supportsStructuredOutput(foundRoot);
        const before = core.fingerprint(foundRoot);

        const samples = [];
        let lastParsed;
        for (let i = 0; i < 5; i++) {
            const raw = structured
                ? await core.runCli(foundRoot, php, ['--check', '--format=json'])
                : await core.runCli(foundRoot, php, '--check');
            assert.equal(raw.exitCode, 0, raw.stderr || raw.errorText);
            const parsed = structured ? core.parseJsonCheckOutput(raw.stdout) : core.parseCheckOutput(raw.stdout, raw.stderr);
            assert.ok(parsed, 'structured output should parse when the tool advertises JSON support');
            assert.equal(parsed.status, 'ok', parsed.summary);
            assert.ok(parsed.templates > 0 && parsed.calls > 0);
            if (!realRoot) {
                assert.equal(parsed.templates, 4);
                assert.equal(parsed.calls, 2);
            }
            samples.push(raw.durationMs);
            lastParsed = parsed;
        }
        samples.sort((left, right) => left - right);

        // The companion tool must keep its legacy text output compatible with the original tool.
        if (structured) {
            const textRaw = await core.runCli(foundRoot, php, '--check');
            const textParsed = core.parseCheckOutput(textRaw.stdout, textRaw.stderr);
            assert.equal(textRaw.exitCode, 0, textRaw.stderr || textRaw.errorText);
            assert.equal(textParsed.status, 'ok');
            assert.equal(textParsed.templates, lastParsed.templates);
            assert.equal(textParsed.calls, lastParsed.calls);
        }

        // Windows checkouts may use CRLF even when the repository stores LF.
        if (!realRoot) {
            const crlf = prepareFixture();
            try {
                const templates = [
                    'templates/dashboard.php',
                    'templates/books/index.php',
                    'templates/layouts/app.php',
                    'templates/partials/pagination.php',
                ];
                for (const relative of templates) {
                    const absolute = path.join(crlf.app, relative);
                    fs.writeFileSync(absolute, fs.readFileSync(absolute, 'utf8').replace(/\r?\n/g, '\r\n'));
                }
                const raw = await core.runCli(crlf.app, php, ['--check', '--format=json']);
                assert.equal(raw.exitCode, 0, raw.stderr || raw.errorText);
                const parsed = core.parseJsonCheckOutput(raw.stdout);
                assert.equal(parsed.status, 'ok', 'CRLF hint blocks should be treated as current');
                assert.equal(parsed.templates, 4);

                const dashboard = path.join(crlf.app, 'templates', 'dashboard.php');
                const stale = fs.readFileSync(dashboard, 'utf8')
                    .replace('@var string $greeting', '@var int $greeting')
                    .replace(/\r?\n/g, '\r\n');
                fs.writeFileSync(dashboard, stale);
                const syncRaw = await core.runCli(crlf.app, php, '--sync');
                assert.equal(syncRaw.exitCode, 0, syncRaw.stderr || syncRaw.errorText);
                assert.equal(fs.readFileSync(dashboard, 'utf8').includes('\r\n'), true, 'sync should keep CRLF templates CRLF');
                const after = await core.runCli(crlf.app, php, ['--check', '--format=json']);
                assert.equal(after.exitCode, 0, after.stderr || after.errorText);
                assert.equal(core.parseJsonCheckOutput(after.stdout).status, 'ok');
            } finally {
                cleanupFixture(crlf.base);
            }
        }

        assert.equal(core.fingerprint(foundRoot), before, 'read-only check must not modify project files');

        const fingerprintTimes = [];
        for (let i = 0; i < 30; i++) {
            const started = performance.now();
            core.fingerprint(foundRoot);
            fingerprintTimes.push(performance.now() - started);
        }
        fingerprintTimes.sort((left, right) => left - right);

        const preflightMs = selected.attempts.reduce((total, attempt) => total + (attempt.durationMs || 0), 0);
        const stats = {
            project: realRoot ? 'supplied-project' : 'self-contained-fixture',
            appRoot: foundRoot,
            php: php.command,
            phpSource: selected.source,
            phpVersion: selected.version,
            preflightMs: Math.round(preflightMs * 10) / 10,
            outputProtocol: structured ? 'json' : 'text',
            samplesMs: samples,
            medianMs: samples[Math.floor(samples.length / 2)],
            minMs: samples[0],
            fingerprintMedianMs: Math.round(fingerprintTimes[Math.floor(fingerprintTimes.length / 2)] * 100) / 100,
            fingerprintSamplesMs: fingerprintTimes.slice(0, 5).map((value) => Math.round(value * 100) / 100),
            projectFingerprintUnchanged: true,
            summary: lastParsed.summary,
        };
        console.log(JSON.stringify(stats, null, 2));
    } finally {
        if (fixture) {
            cleanupFixture(fixture.base);
        }
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
