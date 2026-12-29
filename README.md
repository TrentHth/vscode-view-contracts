# View Contracts · Template Contract Guard

A lightweight, zero-runtime-dependency VS Code extension that keeps PHP MVC view input contracts, controller render payloads and generated `@var` hint blocks in sync. It does not re-implement a PHP parser in JavaScript: it calls the project's own `tools/view-contracts.php --check/--sync`, and can consume a structured JSON protocol when the tool advertises it.

[简体中文](README.zh-CN.md) · [Protocol](docs/PROTOCOL.md) · [Validation](VALIDATION.md)

## Features

- **Check on save and on external file changes**: runs `tools/view-contracts.php --check` for contract, controller, entry and template PHP files.
- **Problems diagnostics**: missing/extra render keys, undeclared views, duplicate keys, orphan contracts and stale/missing `@var` hint blocks are reported on the controller call line, template marker or contract file. Codes: `VC000` (environment), `VC001` (tool error), `VC101`–`VC105` (contract errors), `VC201`/`VC202` (hint-block warnings).
- **Status bar**: aggregated result for all detected apps; click to check everything. The tooltip lists each app, its summary and the last check duration.
- **CodeLens**: render calls show their contract status and open the template; templates show their `@var` hint-block state.
- **Quick Fix**: sync stale/missing hint blocks for the owning app, or open the contract definition. Sync is the only operation that writes files, and the tool rewrites only the marked hint block.
- **Multiple apps**: discovers every contract app in each workspace folder and its immediate subfolders. Each app has its own PHP preflight, fingerprint cache and single-flight queue; a global serial queue keeps at most one PHP process running.
- **Resilient PHP selection**: configured path → project-bundled PHP → `php` on PATH. Candidates are probed for `PHP_VERSION_ID >= 80000`; an invalid path, spawn failure or too-old runtime falls through to the next candidate.
- **Configurable limits**: timeout, output buffer limit and output protocol are settings.
- **English / Simplified Chinese UI**: follows the VS Code display language. Manifest strings use `package.nls*.json`; runtime strings use the tiny catalog in `lib/i18n.js`. CLI logs remain English.

## Requirements

- VS Code **1.85 or newer**.
- **PHP CLI 8.0+** on the machine running the extension host, with the default tokenizer extension. No database or web server is needed.
- An app using the contract-tool layout: `config/view-contracts.php`, `tools/view-contracts.php`, `templates/`, `src/Controllers/` (top-level controllers) and `public/index.php`.

The extension is a workspace extension (`extensionKind: workspace`). In Remote-SSH, WSL, Dev Containers or Codespaces it runs on the remote extension host, so PHP must be available **there**. Virtual workspaces are not supported. Untrusted workspaces are intentionally disabled (`untrustedWorkspaces.supported: false`) because checking executes the project's PHP tool and may use a project-local PHP runtime.

## Installation

Build and install the VSIX locally (the VSIX is a build artifact and is not committed):

```powershell
npm install
npm run package:vsix
code --install-extension .\view-contracts-0.2.0.vsix
```

Then reload VS Code. For development, open this folder in VS Code and press `F5` to launch an Extension Development Host.

## Getting started

1. Your app already uses the contract tool (the protocol is described in [docs/PROTOCOL.md](docs/PROTOCOL.md)) or you copy `companion/tools/view-contracts.php` into your app's `tools/view-contracts.php`. The companion implementation keeps the original text output and adds `--format=json`.
2. Open the app folder, or its parent folder, as your workspace. The extension discovers the contract app(s) at the workspace root and one level below.
3. Save a contract/controller/template file or run **View Contracts: Check View Contracts**. External changes are picked up by file watchers as well.
4. Edit `config/view-contracts.php`, then run **Sync View Contracts (@var hint blocks)**. Only the generated hint block in each template is replaced. After sync, Intelephense can use the updated `@var` types.

## Settings

All settings have `window` scope.

| Setting | Default | Description |
| --- | --- | --- |
| `viewContracts.appRoot` | `[]` | Optional app root or array of roots. A string is also accepted for compatibility. When empty, every contract app at each workspace root and in its immediate subfolders is discovered. |
| `viewContracts.phpPath` | `""` | Optional PHP executable. A sibling `php.ini` is passed with `-c` when present. Falls back to bundled PHP and then PATH when the path is invalid or the runtime is too old. |
| `viewContracts.checkOnSave` | `true` | Check after saving a relevant PHP file. |
| `viewContracts.debounceMs` | `180` | Debounce for merging file-change events (0–2000 ms). |
| `viewContracts.timeoutMs` | `8000` | Timeout for each PHP invocation, including preflight (1000–120000 ms). |
| `viewContracts.maxOutputBytes` | `1048576` | Stdout/stderr byte cap per PHP invocation (16 KiB–16 MiB). |
| `viewContracts.outputFormat` | `auto` | `auto` uses JSON when the tool contains the `view-contracts-json:v1` capability marker; `text` forces legacy parsing; `json` forces `--format=json`. |

## Multiple roots and multiple apps

- With no `viewContracts.appRoot`, each workspace folder is inspected; every contract app found there is checked. If a workspace folder is itself a contract app, its subfolders are not scanned again.
- Configured roots restrict discovery to those paths. Relative paths resolve against the first workspace folder.
- Status bar text aggregates all apps: errors win over warnings, and a clean multi-app workspace shows `View Contracts (N)`.
- Commands without arguments check or sync every app. Template CodeLens and Quick Fix pass their own app root, so a targeted sync only touches that app.
- Settings are window-scoped and shared by the apps in that window. Open separate windows if different apps need different PHP paths or limits.

## PHP runtime preflight and fallback

Candidates are tried in this order:

1. `viewContracts.phpPath` (if set);
2. `../tools/php/php.exe` (Windows) or `../tools/php/php` (other platforms);
3. `tools/php/php.exe` or `tools/php/php`;
4. `php` on PATH.

Each candidate runs `php -r "echo PHP_VERSION_ID;"` once at activation and after configuration changes. The first runtime that starts and reports at least PHP 8.0 is used. Failures and old versions are recorded in the status-bar tooltip and, when no candidate works, in a `VC000` diagnostic listing every attempt. Clicking the status bar or running Check after installing a working PHP re-runs the preflight. A sibling `php.ini` is passed automatically when it exists.

## Output protocols

### Legacy text (default for existing tools)

The tool is called as `--check`. The extension parses the established English messages (`STALE`, `MISSING`, `view "..." is missing contract data keys`, `View::render(...) passes undeclared data keys`, and so on). Diagnostic lines are inferred from the contract name and the template marker.

### Structured JSON (optional)

When `tools/view-contracts.php` contains the literal capability marker `view-contracts-json:v1` (or `outputFormat` is `json`), the extension calls:

```text
php tools/view-contracts.php --check --format=json
```

The JSON payload carries `code`, `severity`, `file`, 1-based `line`, `template` and structured `missing`/`extra` key lists per issue, so diagnostics no longer depend on English message regexes. The full schema is in [docs/PROTOCOL.md](docs/PROTOCOL.md). The companion tool at `companion/tools/view-contracts.php` implements both protocols; its text output matches the original tool on the tested project.

`viewContracts.outputFormat` can force `text` or `json` for debugging or for tools with an unusual capability marker.

## Localization

The manifest strings live in `package.nls.json` (English, default) and `package.nls.zh-cn.json`. Runtime strings live in `lib/i18n.js`; when `vscode.env.language` starts with `zh`, Simplified Chinese is used, otherwise English. The output-channel log and the PHP tool's own output stay English so logs are easy to share in issues.

## Performance design

- No `onDidChangeTextDocument` listener: **zero extension callbacks per keystroke**.
- Debounced file events (default 180 ms); editor saves use a 120 ms delay.
- Per-app stat fingerprint (path, mtime, ctime, size) reuses the last result without starting PHP when nothing relevant changed.
- One global serial queue for PHP processes across apps and syncs; new events for an app coalesce into one pending check.
- Preflight adds one short PHP invocation per app at activation/configuration change; it is not repeated on every check.
- CodeLens are generated only for visible, relevant documents.

Local measurements on Windows with VS Code 1.151.1, Node 24.22.3 and PHP 8.3.37 (bundled, legacy text path) / PHP 8.5.12 (fixture, JSON path):

- Five `--check` samples on the legacy text project: median **98.3 ms** (96.3–99.7 ms); five JSON fixture checks: median **109.9 ms** (107.7–124.8 ms).
- Startup preflight: **88 ms** (bundled PHP) and **121 ms** (PATH PHP 8.5.12).
- Fingerprint over the 80-file project: median **1.61 ms**; 30 samples.
- Extension Host initial check: **141.3 ms** on the legacy project, **157–168 ms** on the JSON fixture.

Absolute numbers vary by machine; details and all samples are in [VALIDATION.md](VALIDATION.md).

## Commands

- **View Contracts: Check View Contracts** — check all detected apps (or the targeted app when called from a template CodeLens). Read-only.
- **View Contracts: Sync View Contracts (@var hint blocks)** — run `--sync`; this is the only writing operation.
- **View Contracts: Open View Contract Definition (config/view-contracts.php)** — open the contract for the current app.

## Verification and CI

The repository includes a self-contained fixture app and a GitHub Actions workflow (`.github/workflows/ci.yml`):

- **Cross-platform matrix**: Ubuntu, macOS and Windows with PHP 8.0 and 8.3; runs `npm test` and `npm run test:project` (fixture integration using the real companion PHP tool).
- **VS Code Extension Host job (Ubuntu, xvfb)**: normal path, watcher/Quick Fix/diagnostics error path, and a two-app workspace test.

Local validation covered unit tests, fixture and supplied-project integration, Extension Host tests for both text and JSON protocols, multi-app handling, invalid-`phpPath` fallback, VSIX packaging and installation. See [VALIDATION.md](VALIDATION.md).

## Development

```powershell
npm install
npm test                       # 17 core unit tests
npm run test:project           # fixture integration (JSON + legacy text compatibility)
npm run test:vscode            # Extension Host: normal path
npm run test:vscode:errors     # Extension Host: watcher, Quick Fix, controller drift
npm run test:vscode:multi      # Extension Host: two contract apps
npm run package:vsix           # build view-contracts-0.2.0.vsix
```

Test environment variables:

| Variable | Purpose |
| --- | --- |
| `VIEW_CONTRACTS_TEST_PROJECT` | Optional existing app to test. Normal tests treat it read-only; error tests copy it to a temp folder first. Omit to use the bundled fixture. |
| `VIEW_CONTRACTS_TEST_PHP` | Optional PHP executable written to the fixture's settings. When omitted, PHP comes from PATH in CI. |
| `VSCODE_EXECUTABLE_PATH` | Optional VS Code executable for Extension Host tests. When omitted, `@vscode/test-electron` resolves/downloads VS Code. |
| `VIEW_CONTRACTS_TEST_FORMAT` | Optional `text` or `json` override for fixture tests. |

## Repository layout

```text
vscode-view-contracts/
├── extension.js                 VS Code adapter: apps, watches, diagnostics, CodeLens, commands
├── lib/core.js                  Pure Node core: discovery, PHP probing, CLI, fingerprints, parsers
├── lib/i18n.js                  English / Simplified Chinese runtime strings
├── companion/tools/view-contracts.php   Reference contract tool (text + --format=json)
├── docs/PROTOCOL.md             Structured output protocol
├── test/
│   ├── core.test.js             Unit tests (no VS Code needed)
│   ├── project.integration.js   Fixture or supplied-project CLI integration
│   ├── fixtures/app/            Self-contained contract app used by tests and CI
│   ├── run-vscode-*.js          Extension Host runners
│   └── vscode-*.js              Extension Host suites
├── package.nls*.json            Manifest localization
└── .github/workflows/ci.yml     Cross-platform CI
```

## Known limits

- This extension is a contract guard and `@var` hint sync helper; it does not replace Intelephense or PHPStan for type checking.
- The contract tool only scans top-level `src/Controllers/*.php` and `public/index.php`. Nested controllers or a different directory layout require changing the tool itself.
- Legacy text parsing still depends on the tool's English messages. Structured output removes that dependency for tools that adopt the capability marker.
- PHP runtime probing starts one extra process per app at activation/configuration change; on slow or remote filesystems this adds noticeable startup latency.
- Large projects still run a full PHP check per change. Raise `timeoutMs`/`maxOutputBytes` if needed; there is no partial/incremental check and a running PHP process is not cancelled when the next change arrives.
- Multi-root is supported for discovery and checks, but the settings are window-scoped, not per workspace folder.

## License

[MIT](LICENSE)
