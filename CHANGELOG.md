# Change Log

## 0.3.0

### Added

- Single-file project manifest `.view-contracts.json`: inline contracts plus project-relative `sources`, `templates` and optional `templateFiles`. Fixed directory layout is no longer required for manifest projects.
- **View Contracts: Initialize Project** command: migrates legacy `config/view-contracts.php` contracts into the manifest, syncs migrated hint markers once, or detects common source/template paths for other layouts and creates a starter manifest.
- Bundled checker: the extension now ships and invokes `companion/tools/view-contracts.php`; a project-side `tools/view-contracts.php` is no longer required for either manifest or legacy projects.
- Checker CLI modes `--project <manifest>`, `--root <dir>` and `--dump-contracts`; manifest mode supports recursive source directories and explicit template mappings.
- Separate list/manifest hint marker for manifest projects (`edit .view-contracts.json`).
- Bundled checker auto-detects a sibling `.view-contracts.json` when copied into `tools/` and run without path options; legacy mode accepts the manifest marker wording as current.
- Nonstandard-layout fixture plus an Extension Host initialize/migration suite; CI runs the initialize suite on Linux.

### Changed

- Legacy detection now requires only `config/view-contracts.php` + `templates/` (no project tool).
- File watching, fingerprinting, CodeLens and template navigation are driven by the manifest paths in manifest projects.
- The extension always consumes the bundled checker's structured JSON output; `viewContracts.outputFormat` was removed.
- `Open View Contract Definition` opens `.view-contracts.json` for manifest projects.
- Root matching for commands/API is case-insensitive on Windows-style paths.

### Fixed

- Migrating a legacy project with old hint markers updates the generated blocks once so the project is immediately clean.

## 0.2.0

### Added

- Multi-root / multi-app discovery: every contract app at the workspace root and in its immediate subfolders is checked, each with its own preflight, fingerprint cache and single-flight queue.
- PHP runtime preflight (`PHP_VERSION_ID >= 80000`) with automatic fallback from an invalid or too-old `viewContracts.phpPath` to the bundled project runtime and PATH `php`; new `VC000` environment diagnostic lists every attempted runtime.
- Configurable `viewContracts.timeoutMs` (default 8000 ms) and `viewContracts.maxOutputBytes` (default 1 MiB).
- Optional structured output protocol (`--format=json`, capability marker `view-contracts-json:v1`) with `code`/`file`/`line`/`template`/`missing`/`extra` per issue, removing the English-message regex dependency for participating tools.
- Reference companion tool at `companion/tools/view-contracts.php` that keeps legacy text output and adds `--format=json`; self-contained fixture app for tests and CI.
- English and Simplified Chinese UI strings via `package.nls*.json` and `lib/i18n.js`; follows the VS Code display language (English default).
- Cross-platform GitHub Actions CI: Ubuntu, macOS and Windows with PHP 8.0 and 8.3, plus a Linux xvfb job running the Extension Host suites.
- Extension Host tests for multi-app workspaces and for the structured JSON protocol.

### Changed

- Status bar aggregates errors/warnings across all detected apps; the tooltip lists each app. The clean multi-app text is `View Contracts (N)`.
- Commands without arguments check/sync all apps. Template CodeLens and Quick Fix pass the owning app root, so targeted sync only touches that app.
- `viewContracts.appRoot` accepts one path or an array of paths; configuring it restricts discovery to those roots.
- Default UI language is English; Chinese is used for `zh-*` VS Code display languages.
- `runCli` no longer treats a normal non-zero tool exit as a process error, so JSON and text issue payloads are parsed correctly.

### Fixed

- Synchronizing a stale template and restoring its content can change its stat fingerprint; tests now compare content for that case and keep fingerprint checks for read-only/no-op paths.
- Actionable `VC001` diagnostics retain process error detail (spawn failure, timeout, output overflow) while normal tool failures stay structured.
- The companion tool treats CRLF hint blocks as current and preserves the template's line endings when inserting or updating blocks; `.gitattributes` keeps the repository text LF. A CRLF regression was added to the fixture integration test.

## 0.1.0

- First lightweight release: calls the project's `tools/view-contracts.php --check/--sync`.
- Status bar result, Problems diagnostics, CodeLens and stale-hint Quick Fix.
- File fingerprint cache, debounce, single-flight scheduling and read-only checks; only explicit sync writes files.
