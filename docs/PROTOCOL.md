# View Contracts tool protocol

The extension talks to `tools/view-contracts.php`. Two output protocols are supported:

1. **Legacy text** — `php tools/view-contracts.php --check` / `--sync`. This is the default for existing tools.
2. **Structured JSON (optional)** — `php tools/view-contracts.php --check --format=json`.

The reference implementation is [`companion/tools/view-contracts.php`](../companion/tools/view-contracts.php). It keeps the legacy text output and adds JSON output. Copy it to your app's `tools/view-contracts.php` to adopt the structured protocol; the app's own `config/view-contracts.php` remains the source of truth.

## Capability detection

The extension reads `tools/view-contracts.php` and switches to JSON when the source contains the literal marker:

```text
view-contracts-json:v1
```

The reference implementation declares it as `const VC_JSON_CAPABILITY = 'view-contracts-json:v1';`. The setting `viewContracts.outputFormat` can override detection:

- `auto` (default): JSON when the marker is present, otherwise legacy text.
- `text`: always legacy text.
- `json`: always call `--check --format=json`.

## Invocation

```text
php tools/view-contracts.php --check --format=json
```

- The tool must print exactly one JSON object to stdout. Human-readable logs and warnings belong on stderr.
- Exit code `0` means no issues. Exit code `1` is expected when issues exist; the extension still parses stdout in that case.
- Exit codes are not used for issue severity; the `issues[].severity` field is authoritative.
- The extension kills the process after `viewContracts.timeoutMs` and treats stdout above `viewContracts.maxOutputBytes` as a tool error. Output from a killed/overflowed process is discarded.

For sync, the extension always calls `php tools/view-contracts.php --sync` without `--format=json`. The reference tool also accepts `--sync --format=json` for other consumers, returning a JSON summary and updating only marked hint blocks.

## Schema

```json
{
  "schemaVersion": 1,
  "ok": false,
  "capability": "view-contracts-json:v1",
  "summary": {
    "templates": 18,
    "renderCalls": 15,
    "upToDate": 17
  },
  "issues": [
    {
      "code": "VC101",
      "severity": "error",
      "file": "src/Controllers/DashboardController.php",
      "line": 99,
      "template": "dashboard",
      "missing": ["greeting"],
      "message": "view \"dashboard\" is missing contract data keys: greeting."
    },
    {
      "code": "VC201",
      "severity": "warning",
      "file": "templates/dashboard.php",
      "line": 3,
      "template": "dashboard",
      "message": "The view @var hint block is stale; sync the view contracts."
    }
  ]
}
```

Top-level fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `schemaVersion` | yes | Must be `1`; any other value makes the payload invalid and the extension falls back to text parsing. |
| `ok` | recommended | `true` only when `issues` is empty. If `ok` is `false` with no issues, the extension reports a generic check failure. |
| `summary.templates` | recommended | Number of contract templates checked. Used for the localized OK summary and CodeLens counts. |
| `summary.renderCalls` | recommended | Number of literal `View::render()` calls checked. |
| `summary.upToDate` | optional | Used in stale/missing-hint responses; not required by the extension. |
| `capability` | optional | Informational; `view-contracts-json:v1` in the reference implementation. |
| `issues` | yes | Array of issue objects; empty for OK. |

Issue fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `code` | yes | One of the known codes below. Unknown codes still show a diagnostic using `message`; no Quick Fix mapping is applied. |
| `severity` | recommended | `error` or `warning`. `VC201` and `VC202` are always treated as warnings. |
| `file` | recommended | Path relative to the app root, with `/` separators (`src/Controllers/...`, `templates/...`, `config/...`). Defaults to the contract file if missing. |
| `line` | recommended | **1-based** line number. The extension subtracts 1 for VS Code diagnostics. If omitted, it falls back to the legacy line inference for the code. |
| `template` | recommended | Contract/template name, e.g. `dashboard`, `books/index`. Needed for CodeLens and render-call associations. For `VC201`/`VC202` the extension can derive it from `templates/<name>.php`. |
| `missing` | `VC101` | Array of missing top-level data keys. Preferred over parsing `message`. |
| `extra` | `VC102` | Array of undeclared top-level data keys. Preferred over parsing `message`. |
| `message` | recommended | Human-readable fallback, English in the reference implementation. The extension localizes known codes independently of this text. |

## Codes used by the reference tool

| Code | Severity | Where | Meaning |
| --- | --- | --- | --- |
| `VC101` | error | controller render call | Contract data keys missing from the literal render payload. |
| `VC102` | error | controller render call | Undeclared top-level keys in the render payload. |
| `VC103` | error | controller render call | `View::render()` names a view without a contract. |
| `VC104` | error | controller render call | Duplicate top-level keys. |
| `VC105` | error | contract file | A view contract has no matching literal `View::render()` call. |
| `VC201` | warning | template marker | Generated `@var` block is stale. |
| `VC202` | warning | template | Generated `@var` block is missing. |
| `VC001` | error | tool/config file | The tool could not complete its analysis (parse error, invalid contract, missing file, malformed marker, and so on). |
| `VC000` | error | contract file | Environment preflight failed (no usable PHP 8.0+ runtime). This code is produced by the extension, not by the tool. |

`VC105` issues have `file: "config/view-contracts.php"` and `line: null`; the extension reports them at the top of the contract file.

## Error handling and fallbacks

- If a tool with the capability marker prints non-JSON stdout, the extension tries the legacy text parser on the same output.
- Process-level failures (spawn error, timeout, output cap) are reported as `VC001` with the captured message; partial JSON is discarded.
- If a JSON payload has `ok: true` but the process exits non-zero, the extension reports a generic check failure. If it has issues/warnings despite exit code 0, the output is treated as unexpected and reported as `VC001`.
- A normal non-zero exit (for example exit code `1` with a valid `VC201` payload) is not treated as a process failure.

## Legacy text output

The original tool prints:

```text
View contracts OK: 18 templates up to date; 15 View::render calls matched their contracts.
```

and, for stale/missing hint blocks:

```text
STALE  templates/dashboard.php
MISSING  templates/books/index.php
Run: php tools/view-contracts.php --sync
```

Contract errors are written to stderr, prefixed by `View contracts failed: ` on the first line. The extension maps these English messages to `VC101`–`VC105` and infers line numbers from the controller source or template marker. The reference implementation produces the same text messages as the original tool for the tested project.
