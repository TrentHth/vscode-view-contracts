# View Contracts 0.3.0 · Validation record

Date: 2026-12-30  
Environment: Windows x64, VS Code 1.151.1, Node 24.22.3. PHP 8.3.37 (bundled with the bookstore project) and PHP 8.5.12 (PATH, used by the self-contained fixtures).

0.3.0 replaces the required project layout with a plugin-managed `.view-contracts.json` and ships the checker inside the extension. The bookstore project was allowed to change for this demonstration, **except its `docs/` directory**. Only the project-root manifest and generated hint markers were changed; see section 7.

## 1. Unit tests

Command: `node --test test/core.test.js`

Result: **20 tests, 20 pass, 0 fail**. New/updated coverage:

- manifest discovery (`findAppRoots`), legacy discovery without `tools/view-contracts.php`;
- `readProject` for a nonstandard layout: recursive sources, template roots, `templateFiles` mapping, contract names, watcher patterns, project files, fingerprint changes;
- invalid manifests (wrong schema, absolute path, `..` in sources) produce a `project.error` and only the manifest is watched;
- `resolveTemplateFile`, `templateForFile`, `isSourceFile` for manifest and legacy layouts;
- `detectLayout`, `createStarterManifest`, safe `writeManifest` (refuses overwrite), legacy migration defaults;
- existing parsing, PHP probing/fallback, timeout/output caps, CRLF-not-relevant text parsing, and i18n tests.

## 2. CLI integration — bundled checker

Command: `npm run test:project` (no supplied project).

Both fixtures run through the bundled checker with JSON output, a text-mode check, a read-only fingerprint comparison, and a CRLF copy where converted templates are checked, made stale, synced and re-checked.

### Manifest fixture (nonstandard layout: `app/Http/Controllers`, `routes/web.php`, `resources/views`)

```json
{
  "project": "manifest",
  "phpSource": "PATH",
  "phpVersion": "8.5.12",
  "preflightMs": 71.4,
  "samplesMs": [66.9, 67.4, 69.8, 77.1, 83.1],
  "medianMs": 69.8,
  "minMs": 66.9,
  "fingerprintMedianMs": 0.36,
  "projectFingerprintUnchanged": true,
  "crlfVerified": true,
  "legacyTextCompatible": true,
  "summary": "View contracts OK: 4 templates up to date; 2 View::render calls matched their contracts."
}
```

### Legacy fixture (`config/`, `templates/`, `src/Controllers`, `public/index.php`, no project tool)

```json
{
  "project": "legacy",
  "phpSource": "PATH",
  "phpVersion": "8.5.12",
  "preflightMs": 77.2,
  "samplesMs": [66.9, 69.0, 69.3, 69.7, 69.8],
  "medianMs": 69.3,
  "minMs": 66.9,
  "fingerprintMedianMs": 0.39,
  "projectFingerprintUnchanged": true,
  "crlfVerified": true,
  "legacyTextCompatible": true
}
```

### Real bookstore project after manifest migration

Command: `VIEW_CONTRACTS_TEST_PROJECT=<bookstore> npm run test:project`.

```json
{
  "project": "manifest",
  "phpSource": "bundled",
  "phpVersion": "8.3.37",
  "preflightMs": 52.9,
  "samplesMs": [58.1, 59.0, 60.2, 61.2, 63.6],
  "medianMs": 60.2,
  "minMs": 58.1,
  "fingerprintMedianMs": 0.53,
  "projectFingerprintUnchanged": true,
  "summary": "View contracts OK: 18 templates up to date; 15 View::render calls matched their contracts."
}
```

## 3. VS Code Extension Host

| Suite | Project | Result |
| --- | --- | --- |
| `npm run test:vscode` | manifest fixture | `VSCODE_INTEGRATION_OK`: project kind `manifest`, initial check 116.7 ms, CodeLens on `DashboardController`/dashboard template, sync of clean project left fingerprint unchanged. |
| `npm run test:vscode:errors` | manifest fixture | `VSCODE_ERROR_CASE_OK`: watcher found `VC201`, Quick Fix/sync restored only the block, controller drift produced `VC101`+`VC102` at render-call line 12 (0-based), status `View Contracts: 2`, recovery passed. |
| `npm run test:vscode:multi` | two manifest fixtures | `VSCODE_MULTI_OK`: both projects checked, status `View Contracts (2)`, stale hint in `app-a` isolated, targeted sync restored it. |
| `npm run test:vscode:init` | legacy fixture | `VSCODE_INITIALIZE_OK`: legacy → manifest, 4 templates/2 calls, contracts exported (`dashboard`, `books/index`), hint markers synced once, project reloaded clean. |
| `VIEW_CONTRACTS_TEST_FIXTURE=legacy npm run test:vscode` / `:errors` / `:multi` | legacy fixture | all passed; normal check 75.6 ms; the fixtures contain no `tools/` directory, proving the project tool is no longer required. |
| `VIEW_CONTRACTS_TEST_PROJECT=<bookstore> npm run test:vscode` / `:errors` (before migration) | real project, legacy | normal `VSCODE_INTEGRATION_OK` at 133.5 ms; error copy `VSCODE_ERROR_CASE_OK`, drift line 98. |
| same suites after migration | real project, manifest | normal `VSCODE_INTEGRATION_OK` at 82.8 ms; error copy `VSCODE_ERROR_CASE_OK`, drift line 98. |

The real-project initialize command (run in an isolated Extension Host) produced `.view-contracts.json` with **18 templates, 15 render calls** and 15 view contract names. `sources` = `["src/Controllers", "public/index.php"]`, `templates` = `["templates"]`.

## 4. Initialization

- Legacy migration exports the evaluated PHP contracts through `--dump-contracts`, writes `.view-contracts.json`, reloads the project as manifest, and syncs the migrated hint blocks once so the marker changes to `edit .view-contracts.json`.
- Nonstandard layouts use `detectLayout` (e.g. `resources/views`, `app/Http/Controllers`, `routes/web.php`) and start with empty contract groups. Unit tests cover detection and starter-manifest writing.
- Overwriting an existing manifest is refused; the Initialize command opens the existing file instead.
- Command/API project-root lookup is case-insensitive so a root supplied with different drive-letter casing still resolves on Windows.

## 5. PHP preflight and limits

Unchanged from 0.2.0 and still covered by unit tests: configured → bundled → PATH candidate order, invalid/old runtime fallback, `VC000` attempts list, configurable `timeoutMs` and `maxOutputBytes`, one global serial PHP queue. Preflight on the real project took 52.9 ms with the bundled PHP 8.3.37.

## 6. Packaging and CI

- `npm run package:vsix` builds `view-contracts-0.3.0.vsix`; the VSIX includes the extension code, README (English + Chinese), CHANGELOG, LICENSE, VALIDATION, package NLS files, the bundled checker and protocol docs. Tests, node_modules, logs and VSIX files are excluded.
- The VSIX was installed into a cleaned isolated VS Code profile and listed as `local.view-contracts@0.3.0`.
- `.github/workflows/ci.yml`: Ubuntu/macOS/Windows × PHP 8.0/8.3 (`npm test` + `npm run test:project`) and an Ubuntu xvfb Extension Host job running normal, error, multi-project and initialize suites. See the repository's Actions tab for the published run.

## 7. Bookstore project changes and docs protection

Baseline: SHA-256 of 80 non-runtime project files (excluding `storage/sessions`, `storage/logs`, `storage/tmp`) and of all 21 files under `docs/`.

After running the plugin's Initialize command on the real project:

```text
docs:    before=21 after=21 changed=0 missing=0 added=0
project: before=80 after=81 changed=19 missing=0 added=1
```

- **Added**: `.view-contracts.json` (the single project manifest).
- **Changed**: 18 files under `templates/` — only the `view-contracts:start` marker line changed from the legacy wording to `generated; edit .view-contracts.json`; and `tools/view-contracts.php` was replaced with the bundled checker so the project's own `php tools/view-contracts.php --check/--sync` auto-detects the manifest (verified: `View contracts OK: 18 templates up to date; 15 View::render calls matched their contracts.`).
- **Not changed**: `docs/`, `config/view-contracts.php`, controllers, public entry, database, tests, `.env`, start scripts, README.

All other mutation tests (error paths, CRLF, initialization fixture) ran on temporary copies or fixtures.
