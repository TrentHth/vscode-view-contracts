# View Contracts · Template Contract Guard

A lightweight VS Code extension that keeps PHP MVC view input contracts, controller `View::render()` payloads and generated `@var` hint blocks in sync.

Starting with **0.3.0**, a project is managed by **one generated file**: `.view-contracts.json`. It contains the contracts inline and describes where source files and templates live, so a project no longer needs the fixed `config/view-contracts.php` + `tools/view-contracts.php` + `templates/` + `src/Controllers/` + `public/index.php` layout. The checker ships **inside the extension** (zero runtime npm dependencies), so projects do not need a local `tools/view-contracts.php` either.

[简体中文](README.zh-CN.md) · [Protocol](docs/PROTOCOL.md) · [Validation](VALIDATION.md)

## Features

- **One project file**: `.view-contracts.json` holds `contracts.views/layouts/partials` and the project-relative `sources`, `templates` and optional `templateFiles`.
- **Initialize command**: **View Contracts: Initialize Project (.view-contracts.json)** migrates a legacy project by exporting its PHP contracts into the manifest, or creates a starter manifest for any project by detecting common source/template directories.
- **Bundled checker**: validation and `--sync` run the checker shipped in `companion/tools/view-contracts.php`; no project-side tool is required.
- **Legacy compatibility**: projects with `config/view-contracts.php` and `templates/` are still detected and checked without a manifest. A manifest takes precedence when both exist.
- **Problems diagnostics**: missing/extra render keys, undeclared views, duplicate keys, orphan contracts and stale/missing `@var` blocks are reported on the right source line, template marker or project file. Codes: `VC000` (environment), `VC001` (checker error), `VC101`–`VC105` (contract errors), `VC201`/`VC202` (hint warnings).
- **Status bar, CodeLens, Quick Fix**: aggregated status; render calls show their contract status; template files show hint state; stale hints can be synced explicitly.
- **Multiple projects**: discovers every manifest or legacy project at each workspace root and in its immediate subfolders.
- **Resilient PHP selection**: configured path → bundled project PHP → `php` on PATH, each probed for PHP 8.0+.
- **English / Simplified Chinese UI**, following the VS Code display language.

## Requirements

- VS Code **1.85 or newer**.
- **PHP CLI 8.0+** on the machine running the extension host, with the default tokenizer extension. No database or web server is needed.
- Either a `.view-contracts.json` manifest, or a legacy project with `config/view-contracts.php` and `templates/`.

The extension is a workspace extension (`extensionKind: workspace`). In Remote-SSH, WSL, Dev Containers or Codespaces it runs on the remote extension host, so PHP must be available there. Virtual workspaces are unsupported. Untrusted workspaces are intentionally disabled because checking runs PHP and reads project contract files.

## Installation

```powershell
npm install
npm run package:vsix
code --install-extension .\view-contracts-0.3.0.vsix
```

Then reload VS Code. For development, open this folder in VS Code and press `F5`.

## Quick start

1. Open your PHP project, or a parent folder that contains it.
2. Run **View Contracts: Initialize Project (.view-contracts.json)** from the Command Palette. It asks which project folder to use when the workspace contains several.
   - For a **legacy project** (`config/view-contracts.php` + `templates/`), the command exports the existing contracts into the manifest and syncs the generated hint blocks once so their marker switches to the manifest wording. The old PHP config is left untouched; you may keep it as a backup or remove it later.
   - For **other layouts**, the command detects common template roots and source paths and creates a manifest with empty contract groups. Add your contracts to `.view-contracts.json` afterwards.
3. Save a contract, source or template file, or run **View Contracts: Check View Contracts**.
4. Run **View Contracts: Sync View Contracts (@var hint blocks)** after changing contracts. Sync only writes the generated block between the `view-contracts:start` and `view-contracts:end` markers.

Existing projects with a manifest are picked up automatically. You do not need to run Initialize again.

## Project manifest

Example `.view-contracts.json` for a Laravel-like layout:

```json
{
  "schemaVersion": 1,
  "name": "my-shop",
  "contracts": {
    "views": {
      "dashboard": {
        "pageTitle": "string",
        "greeting": "string",
        "stats": "array{books:int,lowStock:int}"
      },
      "books/index": {
        "pageTitle": "string",
        "books": "list<array{id:int,title:string}>",
        "keyword": "string"
      }
    },
    "layouts": {
      "layouts/app": {
        "pageTitle": "string",
        "content": "string"
      }
    },
    "partials": {}
  },
  "sources": [
    "app/Http/Controllers",
    "routes/web.php"
  ],
  "templates": [
    "resources/views"
  ],
  "templateFiles": {}
}
```

- `contracts` — inline contract groups. `views`, `layouts` and `partials` are optional; missing groups are empty. Each contract maps variable names to PHPDoc type strings.
- `sources` — project-relative directories (scanned recursively for `.php` files) and/or individual PHP files to scan for literal `View::render('name', [...])` calls.
- `templates` — project-relative template root directories. Contract `books/index` resolves to `<root>/books/index.php`.
- `templateFiles` — optional explicit map for templates that do not follow the root+name rule, e.g. `{ "dashboard": "views/home.php" }`.
- All paths must stay inside the project: absolute paths and `..` segments are rejected. `templateFiles` wins over `templates`.

Files are watched and fingerprinted through the same manifest: the manifest itself, resolved template files, and all PHP files under source directories. Adding a manifest and changing hint blocks are the only project edits made by the extension; initialization writes the manifest (and syncs migrated hint blocks) only when you run the command.

## Settings

All settings have `window` scope.

| Setting | Default | Description |
| --- | --- | --- |
| `viewContracts.appRoot` | `[]` | Optional project root or array of roots. When empty, every manifest/legacy project at each workspace root and in its immediate subfolders is discovered. |
| `viewContracts.phpPath` | `""` | Optional PHP executable. Sibling `php.ini` is passed with `-c`. Invalid or too-old runtimes fall back to bundled PHP and PATH. |
| `viewContracts.checkOnSave` | `true` | Check after saving a relevant PHP file. |
| `viewContracts.debounceMs` | `180` | Debounce for file-change events (0–2000 ms). |
| `viewContracts.timeoutMs` | `8000` | Timeout for each PHP invocation, including preflight (1000–120000 ms). |
| `viewContracts.maxOutputBytes` | `1048576` | Stdout/stderr byte cap per PHP invocation (16 KiB–16 MiB). |

`viewContracts.outputFormat` was removed in 0.3.0: the bundled checker is always called with `--format=json`. The checker still supports text output for standalone CLI use.

## Multiple projects

- With no `viewContracts.appRoot`, each workspace folder and its immediate children are checked. A folder that is itself a project stops the scan below it.
- Configured roots restrict discovery to those paths; relative paths resolve against the first workspace folder.
- Each project has its own preflight, fingerprint cache and check queue; a global serial queue keeps at most one PHP process running.
- Commands without arguments operate on every project. Template CodeLens and Quick Fix pass their project root, so targeted sync touches only that project.

## PHP runtime preflight

Candidates are tried in order: `viewContracts.phpPath`, `../tools/php/php(.exe)`, `tools/php/php(.exe)`, then `php` on PATH. Each is probed once at activation and after configuration changes with `php -r "echo PHP_VERSION_ID;"`. A sibling `php.ini` is passed when present. If none works, a `VC000` diagnostic lists every attempt; installing PHP and clicking the status bar re-runs preflight.

## Bundled checker and protocol

`companion/tools/view-contracts.php` is shipped inside the VSIX and is also runnable standalone:

```powershell
# manifest project
php companion/tools/view-contracts.php --project path\.view-contracts.json --check --format=json
php companion/tools/view-contracts.php --project path\.view-contracts.json --sync

# legacy project (config/view-contracts.php + templates/)
php companion/tools/view-contracts.php --root path --check --format=json
php companion/tools/view-contracts.php --root path --sync

# export legacy contracts as JSON (used by Initialize)
php companion/tools/view-contracts.php --root path --dump-contracts
```

The checker prints schemaVersion 1 JSON with `code`, `severity`, `file`, 1-based `line`, `template`, `missing`/`extra` keys per issue; the full schema, capability marker, text compatibility and error behavior are in [docs/PROTOCOL.md](docs/PROTOCOL.md). Copying the checker into a project's `tools/` is optional and useful only for CLI/CI usage.

When copied to `<project>/tools/view-contracts.php` and run without `--root`/`--project`, the checker auto-detects `<project>/.view-contracts.json`; without a manifest it falls back to legacy mode. Legacy mode also treats templates carrying the manifest marker wording as current, so `php tools/view-contracts.php --check/--sync` keeps working after migration.

In manifest mode the generated hint marker is `/* view-contracts:start — generated; edit .view-contracts.json */`; legacy projects keep the old marker wording. Initialization syncs migrated legacy templates once so the marker matches the manifest wording.

## Performance design

- No `onDidChangeTextDocument` listener: zero extension callbacks per keystroke.
- Debounced watchers (default 180 ms); saves use a 120 ms delay.
- Stat fingerprint (manifest, resolved templates, source PHP files) skips PHP when nothing relevant changed.
- One PHP process at a time across projects and syncs; a project coalesces events into one pending check.
- Preflight is one short PHP call per project at activation/configuration change, not per check.

Local measurements on Windows, VS Code 1.151.1, Node 24.22.3, PHP 8.3.37 (real project, bundled) and PHP 8.5.12 (PATH for fixtures):

- `--check` median: **60.2 ms** on the manifest-migrated real project (18 templates, 15 render calls), **69.8 ms** on the manifest fixture and **69.3 ms** on the legacy fixture.
- Startup preflight: **52.9 ms** (real project bundled PHP), **71–77 ms** (fixtures).
- Fingerprint median: **0.36–0.53 ms**.
- Extension Host initial check: **75.6–133.5 ms** across manifest/legacy fixtures and real projects.

See [VALIDATION.md](VALIDATION.md) for the recorded samples and test matrix.

## Commands

- **Check View Contracts** — check all detected projects (or the targeted project from a template CodeLens). Read-only.
- **Sync View Contracts (@var hint blocks)** — run the checker with `--sync`; the only writing operation.
- **Open View Contract Definition (.view-contracts.json or legacy config)** — open the active project's manifest or legacy config.
- **Initialize Project (.view-contracts.json)** — create the manifest, migrating legacy contracts when present.

## Verification and CI

- **Cross-platform matrix**: Ubuntu, macOS and Windows with PHP 8.0 and 8.3; `npm test` and `npm run test:project` (manifest fixture, legacy fixture, CRLF regression, text-mode compatibility).
- **VS Code Extension Host job (Ubuntu, xvfb)**: normal path, watcher/Quick Fix/diagnostics error path, two-project workspace, and initialize/migration flow.
- Local verification additionally covered the real bookstore project in legacy and manifest modes, VSIX packaging and isolated installation.

## Development

```powershell
npm install
npm test                       # 20 core unit tests
npm run test:project           # manifest + legacy fixtures, CRLF and text compatibility
npm run test:vscode            # Extension Host: normal path
npm run test:vscode:errors     # Extension Host: watcher, Quick Fix, controller drift
npm run test:vscode:multi      # Extension Host: two projects
npm run test:vscode:init       # Extension Host: initialize/migration
npm run package:vsix           # build view-contracts-0.3.0.vsix
```

Test environment variables:

| Variable | Purpose |
| --- | --- |
| `VIEW_CONTRACTS_TEST_PROJECT` | Optional existing project. Normal suites treat it read-only; error and initialize suites write only to temporary copies (initialize on a supplied project does write its manifest and hint markers). |
| `VIEW_CONTRACTS_TEST_FIXTURE` | `manifest` (default) or `legacy` for fixture suites. |
| `VIEW_CONTRACTS_TEST_PHP` | Optional PHP executable written to fixture settings. |
| `VSCODE_EXECUTABLE_PATH` | Optional VS Code executable for Extension Host tests; otherwise `@vscode/test-electron` resolves/downloads VS Code. |

## Repository layout

```text
vscode-view-contracts/
├── extension.js                 VS Code adapter: projects, watchers, diagnostics, CodeLens, initialize
├── lib/core.js                  Pure Node core: manifests, layout detection, PHP probing, fingerprints
├── lib/i18n.js                  English / Simplified Chinese runtime strings
├── companion/tools/view-contracts.php   Bundled checker (manifest + legacy, JSON + text)
├── docs/PROTOCOL.md             Manifest and checker protocol
├── test/
│   ├── core.test.js             Unit tests
│   ├── project.integration.js   CLI integration for both fixtures
│   ├── fixtures/app/            Legacy-layout fixture
│   ├── fixtures/manifest-app/   Nonstandard-layout manifest fixture
│   ├── run-vscode-*.js / vscode-*.js   Extension Host runners and suites
├── package.nls*.json            Manifest localization
└── .github/workflows/ci.yml     Cross-platform CI
```

## Known limits

- `View::render('name', [...])` must be a static call with a string literal template name and literal array keys. This release changes project layout handling, not the render-call API.
- Contracts live in JSON; PHPDoc types are strings. PHP expressions, class constants or computed types from a PHP contract file must be materialized when migrating (Initialize exports the evaluated PHP array).
- Template files must be `.php`; template names must match `[a-z0-9][a-z0-9_/-]*`.
- Manifest paths must be project-relative and may not escape the project root via `..` or absolute paths.
- For non-legacy projects, Initialize creates empty contract groups; contracts are authored by you. For legacy projects the existing contracts are migrated.
- Legacy mode still scans only top-level `src/Controllers/*.php` plus `public/index.php`; manifest `sources` directories are scanned recursively.
- One manifest per project root. Settings remain window-scoped, not per project.
- The extension is a contract guard and hint-sync helper; it does not replace Intelephense or PHPStan. Large projects still run a full PHP check per change.

## License

[MIT](LICENSE)
