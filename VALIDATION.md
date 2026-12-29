# View Contracts 0.2.0 · Validation record

Date: 2026-12-29  
Environment: Windows x64, VS Code 1.151.1, Node 24.22.3. PHP 8.3.37 (bundled with the supplied test app) and PHP 8.5.12 (PATH, used by the self-contained fixture).

The supplied test app is a separate PHP bookstore project outside this repository. It was used **read-only**: hash comparison before/after local validation showed all 80 tracked files unchanged (`changed=0 missing=0 added=0`). Error-path suites worked on throwaway copies.

## 1. Unit tests

Command: `node --test test/core.test.js`

Result: **17 tests, 17 pass, 0 fail**. Coverage includes:

- text parsing for OK/stale/missing/contract error/process error output, including the new `missing`/`extra` key lists;
- structured JSON parsing (`code`, `file`, 1-based→0-based `line`, `template`, missing/extra keys) and invalid-payload fallback;
- multi-app discovery (workspace root children, configured roots, deduplication, non-project folders);
- PHP candidate ordering, sibling `php.ini`, invalid configured path fallback, non-Windows `php` candidate;
- PHP preflight selection with injected probes: invalid configured path, too-old runtime, all candidates failing;
- capability-marker detection;
- configurable `timeoutMs` and `maxOutputBytes`, plus a regression test proving a normal non-zero exit stays parseable;
- fingerprint stability/change detection, relevant-file matching, English/Simplified Chinese translation.

## 2. CLI integration

### Self-contained fixture (JSON protocol)

Command: `node test/project.integration.js` (no `VIEW_CONTRACTS_TEST_PROJECT`).

```json
{
  "project": "self-contained-fixture",
  "php": "php",
  "phpSource": "PATH",
  "phpVersion": "8.5.12",
  "preflightMs": 121,
  "outputProtocol": "json",
  "samplesMs": [107.7, 109.4, 109.9, 111.3, 124.8],
  "medianMs": 109.9,
  "minMs": 107.7,
  "fingerprintMedianMs": 0.86,
  "projectFingerprintUnchanged": true,
  "summary": "View contracts OK: 4 templates up to date; 2 View::render calls matched their contracts."
}
```

The companion tool's legacy text mode was also run on the same fixture and matched the template/call counts.

A separate CRLF copy of the fixture (all templates converted to CRLF) was checked with the JSON protocol: every hint block was treated as current. After making one block stale, `--sync` repaired it, kept the file's CRLF line endings and a follow-up check passed. This reproduces the Windows CI checkout scenario.

### Supplied project (legacy text protocol)

Command: `VIEW_CONTRACTS_TEST_PROJECT=<supplied-app> node test/project.integration.js`.

```json
{
  "project": "supplied-project",
  "php": "…\\tools\\php\\php.exe",
  "phpSource": "bundled",
  "phpVersion": "8.3.37",
  "preflightMs": 88,
  "outputProtocol": "text",
  "samplesMs": [96.3, 97.7, 98.3, 98.8, 99.7],
  "medianMs": 98.3,
  "minMs": 96.3,
  "fingerprintMedianMs": 1.61,
  "projectFingerprintUnchanged": true,
  "summary": "View contracts OK: 18 templates up to date; 15 View::render calls matched their contracts."
}
```

The companion tool was compared against the original tool on a temporary copy of the supplied project: clean text output was identical, and on controller key drift it produced the same two text messages (VC101/VC102) while JSON reported the file, 1-based line 99 for the render call and structured missing/extra arrays.

## 3. VS Code Extension Host

Runner binaries were taken from `VSCODE_EXECUTABLE_PATH`; fixture tests omit `VIEW_CONTRACTS_TEST_PROJECT`.

| Suite | Protocol | Result |
| --- | --- | --- |
| `npm run test:vscode` (fixture) | JSON | `VSCODE_INTEGRATION_OK`; initial check 157.1–168 ms; English UI; auto format selected JSON; controller CodeLens `View Contract · dashboard`; template hints up to date; sync was a no-op on fingerprints. |
| `npm run test:vscode:errors` (fixture) | JSON | `VSCODE_ERROR_CASE_OK`: watcher reported `VC201` at the marker, Quick Fix/`--sync` restored only the hint block, controller drift produced `VC101`+`VC102` at render-call line 12 (0-based), status `View Contracts: 2`, recovery cleared diagnostics. |
| `npm run test:vscode:multi` (fixture) | JSON | `VSCODE_MULTI_OK`: two apps discovered in one workspace, both checked, status `View Contracts (2)`, a stale hint in `app-a` produced `View Contracts: 1` while `app-b` stayed clean, targeted `syncAll(app-a)` restored it, all-apps sync was a no-op, fingerprints preserved for read-only/no-op paths. |
| `npm run test:vscode` (supplied project) | text | `VSCODE_INTEGRATION_OK`; initial check 141.3 ms; bundled PHP 8.3.37; legacy text parser; read-only fingerprint unchanged. |
| `npm run test:vscode:errors` (supplied project, temp copy) | text | `VSCODE_ERROR_CASE_OK`: same `VC201`/`VC101`/`VC102` flow with drift line 98 (0-based); recovery passed. |
| `npm run test:vscode` (fixture, `VIEW_CONTRACTS_TEST_PHP` set to a missing path) | JSON | fallback verified: preflight succeeded using PATH `php` 8.5.12 and the check completed (initial check 142.5 ms). |

## 4. PHP preflight and settings

- Candidate order verified by unit tests: configured → bundled → PATH. A missing configured path and a configured PHP older than 8.0 both fall through; when all candidates fail, the attempts list is retained and displayed as `VC000`.
- `timeoutMs` and `maxOutputBytes` are passed to `execFile`; unit tests confirm a 150 ms timeout and a 1 KiB output cap abort the child as process errors.
- Preflight is performed once per app on activation/configuration change, not per check. The measured cost on this machine was 88–121 ms for the first candidate.

## 5. Packaging and installation

Command: `npm run package:vsix` (`vsce package --no-dependencies`).

VSIX includes the extension code, README (English + Chinese), CHANGELOG, LICENSE, VALIDATION, package NLS files, `companion/tools/view-contracts.php` and `docs/PROTOCOL.md`; it excludes tests, node_modules, build logs and VSIX files. Size is about 44 KB (15 entries).

Installation and listing were verified in a cleaned isolated VS Code profile (see the delivery report for the final printed result):

```text
Extension 'view-contracts-0.2.0.vsix' was successfully installed.
local.view-contracts@0.2.0
```

## 6. CI

`.github/workflows/ci.yml` runs on GitHub-hosted runners:

- **Ubuntu, macOS, Windows × PHP 8.0 and 8.3**: `npm ci`, `npm test`, `npm run test:project` against the self-contained fixture and companion PHP tool.
- **Ubuntu (xvfb)**: `npm run test:vscode`, `npm run test:vscode:errors`, `npm run test:vscode:multi` against the same fixture; this exercises the structured JSON protocol on a non-Windows, headless remote runner.

The workflow status for the published repository is tracked under the repository's Actions tab. Local execution on this Windows machine covered the same suites for both text and JSON protocols; Linux and macOS results come from the CI runs.

## 7. Read-only check of the supplied project

Before plugin work began, SHA-256 hashes of the supplied app's 80 non-runtime files (excluding `storage/sessions`, `storage/logs`, `storage/tmp`) were recorded. After validation:

```text
before=80 after=80 changed=0 missing=0 added=0
```

All mutation tests ran against temporary copies or the fixture; the plugin's normal checks and the supplied project's existing tool use `--check` only.
