# View Contracts · 模板契约守卫

一个轻量的 VS Code 扩展，用于让 PHP MVC 视图输入契约、控制器 `View::render()` 传参和生成的 `@var` 提示块保持同步。

从 **0.3.0** 开始，每个项目由**插件生成的一个文件** `.view-contracts.json` 统一管理：契约直接内联在该文件中，同时描述源码与模板所在位置。项目不再需要固定的 `config/view-contracts.php` + `tools/view-contracts.php` + `templates/` + `src/Controllers/` + `public/index.php` 布局。检查器**随插件分发**（零运行时 npm 依赖），项目也不需要再保留 `tools/view-contracts.php`。

[English](README.md) · [协议说明](docs/PROTOCOL.md) · [验证记录](VALIDATION.md)

## 功能

- **单项目文件**：`.view-contracts.json` 内联 `contracts.views/layouts/partials`，并记录相对于项目根目录的 `sources`、`templates` 以及可选的 `templateFiles`。
- **初始化命令**：**View Contracts: Initialize Project (.view-contracts.json)**。旧版项目会把 PHP 契约导出到清单；其他项目会探测常见源码/模板目录并生成清单。
- **内置检查器**：校验与 `--sync` 使用随插件分发的 `companion/tools/view-contracts.php`，项目无需自带工具。
- **旧布局兼容**：仍有 `config/view-contracts.php` 与 `templates/` 的项目无需清单也可识别和检查；同时存在时以清单为准。
- **Problems 诊断**：漏传/多传顶层键、未登记视图、重复键、无对应 render 的契约以及过期/缺失的 `@var` 提示块，定位到源码行、模板标记或项目文件。错误码：`VC000`（环境）、`VC001`（检查器错误）、`VC101`–`VC105`（契约错误）、`VC201`/`VC202`（提示块警告）。
- **状态栏、CodeLens、Quick Fix**：汇总状态；render 调用显示契约状态；模板文件显示提示块状态；过期提示由显式同步修复。
- **多项目**：发现每个工作区根目录及其一级子目录中的所有清单项目或旧布局项目。
- **PHP 选择与回退**：配置路径 → 项目自带 PHP → PATH 的 `php`，都会预检 PHP 8.0+。
- **中英文界面**：跟随 VS Code 显示语言。

## 环境要求

- VS Code **1.85 或更新版本**。
- 运行扩展宿主的机器上有 **PHP CLI 8.0+**（默认启用 tokenizer 扩展）；不需要数据库或 Web 服务。
- 项目包含 `.view-contracts.json` 清单，或使用旧布局：`config/view-contracts.php` + `templates/`。

扩展是工作区扩展（`extensionKind: workspace`）。在 Remote-SSH、WSL、Dev Containers 或 Codespaces 中运行在远端扩展宿主，因此 PHP 必须装在远端。不支持虚拟工作区。未信任工作区中有意禁用，因为检查会运行 PHP 并读取项目契约文件。

## 安装

```powershell
npm install
npm run package:vsix
code --install-extension .\view-contracts-0.3.0.vsix
```

安装后重新加载 VS Code。开发时在本目录按 `F5`。

## 快速开始

1. 打开 PHP 项目，或包含该项目的父目录。
2. 在命令面板运行 **View Contracts: Initialize Project (.view-contracts.json)**。工作区包含多个项目时会询问目标目录。
   - **旧版项目**（`config/view-contracts.php` + `templates/`）：命令把已有契约导出到清单，并同步一次提示块，使生成标记切换为清单版措辞。旧 PHP 配置不会被删除，可作为备份保留或之后自行移除。
   - **其他布局**：命令探测常见模板目录和源码路径，生成契约组为空的清单；之后请在 `.view-contracts.json` 中填写契约。
3. 保存契约/源码/模板文件，或运行 **View Contracts: Check View Contracts**。
4. 修改契约后运行 **View Contracts: Sync View Contracts (@var hint blocks)**。同步只写入 `view-contracts:start` 与 `view-contracts:end` 标记之间的生成块。

已有清单的项目会被自动发现，无需再次初始化。

## 项目清单

类似 Laravel 布局的 `.view-contracts.json` 示例：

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

- `contracts` — 内联契约组。`views`、`layouts`、`partials` 均可省略（视为空）。每个契约把变量名映射到 PHPDoc 类型字符串。
- `sources` — 相对于项目根目录的目录（递归扫描 `.php`）和/或单个 PHP 文件，用于查找字面量 `View::render('名称', [...])` 调用。
- `templates` — 模板根目录（相对项目根目录）。契约 `books/index` 解析为 `<root>/books/index.php`。
- `templateFiles` — 可选的显式映射，用于不符合根目录+名称规则的模板，例如 `{ "dashboard": "views/home.php" }`。
- 所有路径必须位于项目内：绝对路径和 `..` 会被拒绝。`templateFiles` 优先于 `templates`。

扩展按同一清单监听和计算指纹：清单本身、解析出的模板文件，以及源码目录下所有 PHP 文件。扩展只会写入清单（仅在运行初始化命令时）和生成的提示块（仅在显式同步/迁移时）。

## 设置

所有设置作用域均为 `window`。

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `viewContracts.appRoot` | `[]` | 可选：项目根目录或根目录数组。留空时自动发现每个工作区根目录及其一级子目录中的全部清单/旧布局项目。 |
| `viewContracts.phpPath` | `""` | 可选：PHP 可执行文件；同目录存在 `php.ini` 时以 `-c` 传入。无效或版本过低时回退到项目自带 PHP 与 PATH。 |
| `viewContracts.checkOnSave` | `true` | 保存相关 PHP 文件后自动检查。 |
| `viewContracts.debounceMs` | `180` | 文件事件去抖时间（0–2000 ms）。 |
| `viewContracts.timeoutMs` | `8000` | 单次 PHP 调用（含预检）的超时（1000–120000 ms）。 |
| `viewContracts.maxOutputBytes` | `1048576` | 单次 PHP 调用的 stdout/stderr 字节上限（16 KiB–16 MiB）。 |

0.3.0 移除了 `viewContracts.outputFormat`：内置检查器始终以 `--format=json` 被调用。检查器的文本输出仍可供独立 CLI 使用。

## 多项目

- 未配置 `viewContracts.appRoot` 时，会检查每个工作区文件夹本身及其一级子目录。若文件夹本身是项目，则不再继续向下扫描。
- 配置了根目录时只检查配置路径；相对路径相对第一个工作区文件夹解析。
- 每个项目有独立的预检、指纹缓存与检查队列；全局串行队列保证同一时刻最多一个 PHP 进程。
- 不带参数的命令作用于所有项目；模板 CodeLens 和 Quick Fix 会传入所属项目根目录，定向同步只影响该项目。

## PHP 预检

候选顺序：`viewContracts.phpPath` → `../tools/php/php(.exe)` → `tools/php/php(.exe)` → PATH 的 `php`。激活和配置变更时用 `php -r "echo PHP_VERSION_ID;"` 各探测一次；存在同目录 `php.ini` 时自动传入。全部不可用时会生成 `VC000` 诊断列出每次尝试；安装好 PHP 后点击状态栏会重新预检。

## 内置检查器与协议

`companion/tools/view-contracts.php` 随 VSIX 分发，也可独立运行：

```powershell
# 清单项目
php companion/tools/view-contracts.php --project path\.view-contracts.json --check --format=json
php companion/tools/view-contracts.php --project path\.view-contracts.json --sync

# 旧布局项目（config/view-contracts.php + templates/）
php companion/tools/view-contracts.php --root path --check --format=json
php companion/tools/view-contracts.php --root path --sync

# 导出旧版契约 JSON（初始化命令使用）
php companion/tools/view-contracts.php --root path --dump-contracts
```

检查器输出 schemaVersion 1 JSON，每个问题包含 `code`、`severity`、`file`、从 1 起始的 `line`、`template`、`missing`/`extra` 键列表。完整 schema、能力标记、文本兼容与错误行为见 [docs/PROTOCOL.md](docs/PROTOCOL.md)。把检查器复制到项目 `tools/` 是可选的，仅用于 CLI/CI。

把检查器复制为 `<project>/tools/view-contracts.php` 且不带 `--root`/`--project` 运行时，它会自动探测 `<project>/.view-contracts.json`；没有清单时回退到旧布局模式。旧布局模式也把带有清单版标记措辞的模板视为已同步，因此迁移后 `php tools/view-contracts.php --check/--sync` 仍然可用。

清单模式生成的提示标记为 `/* view-contracts:start — generated; edit .view-contracts.json */`；旧布局项目保持旧标记措辞。初始化命令会同步一次迁移后的旧模板，使标记与清单一致。

## 性能设计

- 不监听 `onDidChangeTextDocument`：每次击键零扩展回调。
- watcher 去抖（默认 180 ms）；保存使用 120 ms 延迟。
- stat 指纹（清单、解析出的模板、源码 PHP 文件）在无相关变更时跳过 PHP。
- 所有项目与同步之间串行执行 PHP；单个项目把事件合并为一次待执行检查。
- 预检只在激活/配置变更时对每个项目执行一次短 PHP 调用，不在每次检查时重复。

本机测量（Windows、VS Code 1.151.1、Node 24.22.3；真实项目用自带 PHP 8.3.37，夹具用 PATH PHP 8.5.12）：

- `--check` 中位：迁移为清单后的真实项目 **60.2 ms**（18 模板、15 个 render 调用）；清单夹具 **69.8 ms**；旧布局夹具 **69.3 ms**。
- 启动预检：真实项目自带 PHP **52.9 ms**；夹具 **71–77 ms**。
- 指纹中位：**0.36–0.53 ms**。
- Extension Host 首次检查：清单/旧布局夹具与真实项目合计 **75.6–133.5 ms**。

样本与测试矩阵见 [VALIDATION.md](VALIDATION.md)。

## 命令

- **Check View Contracts** — 检查全部已发现项目（模板 CodeLens 调用时只检查所属项目）。只读。
- **Sync View Contracts (@var hint blocks)** — 运行检查器 `--sync`；唯一的写操作。
- **Open View Contract Definition (.view-contracts.json or legacy config)** — 打开当前项目的清单或旧版配置。
- **Initialize Project (.view-contracts.json)** — 生成清单；存在旧版契约时一并迁移。

## 验证与 CI

- **跨平台矩阵**：Ubuntu、macOS、Windows × PHP 8.0/8.3；运行 `npm test` 与 `npm run test:project`（清单夹具、旧布局夹具、CRLF 回归、文本模式兼容）。
- **VS Code Extension Host 任务（Ubuntu，xvfb）**：正常路径、watcher/Quick Fix/诊断错误路径、双项目工作区、初始化/迁移流程。
- 本地还验证了真实书店项目的旧布局与清单模式、VSIX 打包与隔离安装。

## 开发

```powershell
npm install
npm test                       # 20 个核心单元测试
npm run test:project           # 清单 + 旧布局夹具、CRLF、文本兼容
npm run test:vscode            # Extension Host：正常路径
npm run test:vscode:errors     # Extension Host：watcher、Quick Fix、控制器漂移
npm run test:vscode:multi      # Extension Host：两个项目
npm run test:vscode:init       # Extension Host：初始化/迁移
npm run package:vsix           # 生成 view-contracts-0.3.0.vsix
```

测试环境变量：

| 变量 | 作用 |
| --- | --- |
| `VIEW_CONTRACTS_TEST_PROJECT` | 可选：现有项目。普通套件按只读处理；错误路径和初始化套件对指定项目写入时需注意（初始化套件会真正写入清单与提示标记）。 |
| `VIEW_CONTRACTS_TEST_FIXTURE` | 夹具套件使用 `manifest`（默认）或 `legacy`。 |
| `VIEW_CONTRACTS_TEST_PHP` | 可选：写入夹具设置的 PHP 可执行文件。 |
| `VSCODE_EXECUTABLE_PATH` | 可选：Extension Host 测试使用的 VS Code 可执行文件；省略时由 `@vscode/test-electron` 解析/下载。 |

## 目录结构

```text
vscode-view-contracts/
├── extension.js                 VS Code 适配层：项目、watcher、诊断、CodeLens、初始化
├── lib/core.js                  纯 Node 核心：清单、布局探测、PHP 预检、指纹
├── lib/i18n.js                  英文 / 简体中文运行时文案
├── companion/tools/view-contracts.php   内置检查器（清单+旧布局，JSON+文本）
├── docs/PROTOCOL.md             清单与检查器协议
├── test/
│   ├── core.test.js             单元测试
│   ├── project.integration.js   两种夹具的 CLI 集成
│   ├── fixtures/app/            旧布局夹具
│   ├── fixtures/manifest-app/   非标准布局的清单夹具
│   ├── run-vscode-*.js / vscode-*.js   Extension Host 运行器与套件
├── package.nls*.json            清单本地化
└── .github/workflows/ci.yml     跨平台 CI
```

## 已知边界

- `View::render('名称', [...])` 必须是静态调用，模板名和数据键为字符串字面量。本版本改变的是项目布局适配，不是 render 调用 API。
- 契约存放在 JSON 中，PHPDoc 类型是字符串。PHP 表达式、类常量或 PHP 契约文件中的计算类型在迁移时会被求值并固化（初始化命令导出已求值的 PHP 数组）。
- 模板文件必须是 `.php`；模板名必须匹配 `[a-z0-9][a-z0-9_/-]*`。
- 清单路径必须相对项目根目录，且不能通过 `..` 或绝对路径逃出项目。
- 对非旧布局项目，初始化生成的契约组为空，需要自行填写；旧布局项目会迁移已有契约。
- 旧布局模式仍只扫描顶层 `src/Controllers/*.php` 与 `public/index.php`；清单的 `sources` 目录会递归扫描。
- 每个项目根目录一个清单。设置仍按窗口共享，不能按项目分别配置。
- 扩展是契约守卫与提示同步工具，不替代 Intelephense/PHPStan 的类型检查；大型项目每次变更仍完整运行一次 PHP 检查。

## 许可证

[MIT](LICENSE)
