# View Contracts · 模板契约守卫

一个零运行时依赖的轻量 VS Code 扩展，用于让 PHP MVC 的视图输入契约、控制器 `View::render()` 传参和生成的 `@var` 提示块保持同步。它不在 JavaScript 里重复实现 PHP 解析器，而是调用项目自带的 `tools/view-contracts.php --check/--sync`；当工具声明支持时，也可读取结构化 JSON 输出。

[English](README.md) · [协议说明](docs/PROTOCOL.md) · [验证记录](VALIDATION.md)

## 功能

- **保存与外部变更时检查**：保存契约、控制器、入口或模板 PHP 文件后运行 `tools/view-contracts.php --check`，文件 watcher 同样会触发。
- **Problems 诊断**：漏传/多传顶层键、未登记视图、重复键、无对应 render 的契约以及过期/缺失的 `@var` 提示块，定位到控制器调用行、模板标记或契约文件。错误码：`VC000`（环境）、`VC001`（工具错误）、`VC101`–`VC105`（契约错误）、`VC201`/`VC202`（提示块警告）。
- **状态栏**：汇总所有已发现应用的结果；点击即可检查全部。tooltip 列出每个应用的摘要与最近一次耗时。
- **CodeLens**：`View::render()` 上方显示契约状态并可打开模板；模板顶部显示 `@var` 提示块状态。
- **Quick Fix**：同步当前应用过期/缺失的提示块，或打开契约清单。只有显式同步会写文件，且工具只替换标记区内的生成块。
- **多应用**：自动发现每个工作区根目录及其一级子目录中的全部契约应用。每个应用有独立的 PHP 预检、指纹缓存与单飞队列；全局串行队列保证同一时刻最多一个 PHP 子进程。
- **PHP 选择与回退**：配置路径 → 项目自带 PHP → PATH 的 `php`。每个候选都会执行 `PHP_VERSION_ID >= 80000` 预检；路径无效、无法启动或版本过低时会继续尝试下一个候选。
- **可配置限制**：超时、输出缓冲上限和输出协议均可设置。
- **中英文界面**：跟随 VS Code 显示语言。菜单与设置文案使用 `package.nls*.json`，运行时文案使用 `lib/i18n.js`；输出通道日志保持英文，方便反馈问题。

## 环境要求

- VS Code **1.85 或更新版本**。
- 运行扩展宿主的机器上有 **PHP CLI 8.0+**（默认启用 tokenizer 扩展）；不需要数据库和 Web 服务。
- 应用符合契约工具布局：`config/view-contracts.php`、`tools/view-contracts.php`、`templates/`、`src/Controllers/`（顶层控制器）以及 `public/index.php`。

扩展是工作区扩展（`extensionKind: workspace`）。在 Remote-SSH、WSL、Dev Containers 或 Codespaces 中，它运行在远端扩展宿主，因此 **PHP 必须装在远端**。不支持虚拟工作区。由于检查会执行项目内的 PHP 工具（并可能使用项目自带的 PHP），未信任工作区（Restricted Mode）中有意禁用本扩展。

## 安装

VSIX 是构建产物，不纳入 Git；本地构建并安装：

```powershell
npm install
npm run package:vsix
code --install-extension .\view-contracts-0.2.0.vsix
```

安装后重新加载 VS Code。开发时可在 VS Code 中打开本目录并按 `F5` 启动扩展开发宿主。

## 快速开始

1. 应用已有契约工具（协议见 [docs/PROTOCOL.md](docs/PROTOCOL.md)），或把 `companion/tools/view-contracts.php` 复制为应用的 `tools/view-contracts.php`。配套实现保留原有文本输出，并新增 `--format=json`。
2. 打开应用根目录，或包含该应用的父目录作为工作区。扩展会发现工作区根目录及其下一级中的全部契约应用。
3. 保存契约/控制器/模板文件，或运行 **View Contracts: Check View Contracts**。外部修改也会被 watcher 捕获。
4. 修改 `config/view-contracts.php` 后运行 **Sync View Contracts (@var hint blocks)**，只更新模板里的生成提示块；随后 Intelephense 即可使用新的 `@var` 类型。

## 设置

所有设置的作用域均为 `window`。

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `viewContracts.appRoot` | `[]` | 可选：应用根目录或根目录数组（为兼容旧配置也接受单个字符串）。留空时自动发现每个工作区根目录及其一级子目录中的所有契约应用。 |
| `viewContracts.phpPath` | `""` | 可选：PHP 可执行文件；同目录存在 `php.ini` 时自动以 `-c` 传入。路径无效或版本过低时回退到项目自带 PHP 与 PATH。 |
| `viewContracts.checkOnSave` | `true` | 保存相关 PHP 文件后自动检查。 |
| `viewContracts.debounceMs` | `180` | 合并连续文件事件的去抖时间（0–2000 ms）。 |
| `viewContracts.timeoutMs` | `8000` | 单次 PHP 调用（含预检）的超时时间（1000–120000 ms）。 |
| `viewContracts.maxOutputBytes` | `1048576` | 单次 PHP 调用的 stdout/stderr 字节上限（16 KiB–16 MiB）。 |
| `viewContracts.outputFormat` | `auto` | `auto` 在工具源码包含 `view-contracts-json:v1` 能力标记时使用 JSON；`text` 强制旧文本解析；`json` 强制 `--format=json`。 |

## 多根工作区与多应用

- 未配置 `viewContracts.appRoot` 时，会检查每个工作区文件夹本身及其一级子目录中的全部契约应用。若工作区文件夹本身就是一个契约应用，则不再扫描它的子目录。
- 配置了根目录时，只检查配置的路径；相对路径相对第一个工作区文件夹解析。
- 状态栏汇总所有应用：错误优先于警告；多个应用全部正常时显示 `View Contracts (N)`。
- 不带参数的命令会检查或同步全部应用；模板 CodeLens 和 Quick Fix 会传入所属应用根目录，因此定向同步只影响该应用。
- 设置按窗口共享，同一窗口内的多个应用使用相同的 PHP 路径和限制；不同应用需要不同设置时请分窗口打开。

## PHP 预检与回退

候选顺序：

1. `viewContracts.phpPath`（若设置）；
2. `../tools/php/php.exe`（Windows）或 `../tools/php/php`（其他平台）；
3. `tools/php/php.exe` 或 `tools/php/php`；
4. PATH 中的 `php`。

激活和配置变更时，每个候选会执行一次 `php -r "echo PHP_VERSION_ID;"`；第一个能启动且版本不低于 8.0 的运行时会被使用。失败和版本过低的信息记录在状态栏 tooltip 中；若全部候选不可用，会生成 `VC000` 诊断并列出每次尝试。安装好可用的 PHP 后，点击状态栏或运行检查会重新预检。存在同目录 `php.ini` 时自动以 `-c` 传入。

## 输出协议

### 旧版文本（现有工具默认）

插件调用 `--check`，解析既有的英文消息（`STALE`、`MISSING`、`view "..." is missing contract data keys`、`View::render(...) passes undeclared data keys` 等）。诊断行号由契约名和模板标记推断。

### 结构化 JSON（可选）

当 `tools/view-contracts.php` 包含字面量能力标记 `view-contracts-json:v1`，或 `outputFormat` 设为 `json` 时，插件调用：

```text
php tools/view-contracts.php --check --format=json
```

JSON 中每个问题都带 `code`、`severity`、`file`、从 1 开始计数的 `line`、`template` 以及结构化的 `missing`/`extra` 键列表，诊断不再依赖英文消息正则。完整 schema 见 [docs/PROTOCOL.md](docs/PROTOCOL.md)。`companion/tools/view-contracts.php` 同时实现两种协议；在已测试项目上，其文本输出与原工具一致。

`viewContracts.outputFormat` 可强制使用 `text` 或 `json`，用于调试或能力标记不常规的工具。

## 本地化

清单文案位于 `package.nls.json`（英文，默认）和 `package.nls.zh-cn.json`。运行时文案位于 `lib/i18n.js`：当 `vscode.env.language` 以 `zh` 开头时使用简体中文，否则使用英文。输出通道日志和 PHP 工具自身输出保持英文，便于在 issue 中共享。

## 性能设计

- 不监听 `onDidChangeTextDocument`：**每次击键零扩展回调**。
- 文件事件去抖（默认 180 ms）；编辑器保存使用 120 ms 延迟。
- 每个应用基于 stat 指纹（路径、mtime、ctime、size）缓存；关注文件未变化时直接复用上次结果，不启动 PHP。
- 全局串行队列限制 PHP 子进程数量；每个应用内部检查期间的新事件合并为一次后续检查。
- 预检只在激活/配置变更时对每个应用增加一次短 PHP 调用，不会在每次检查时重复。
- CodeLens 仅对可见且相关的文档按需生成。

本机测量（Windows、VS Code 1.151.1、Node 24.22.3，项目自带 PHP 8.3.37 走文本协议，夹具 PATH PHP 8.5.12 走 JSON 协议）：

- 旧文本项目五次 `--check` 采样：中位 **98.3 ms**（96.3–99.7 ms）；JSON 夹具五次检查：中位 **109.9 ms**（107.7–124.8 ms）。
- 启动预检：**88 ms**（自带 PHP）、**121 ms**（PATH PHP 8.5.12）。
- 80 文件项目指纹：30 次采样中位 **1.61 ms**。
- Extension Host 首次检查：旧文本项目 **141.3 ms**，JSON 夹具 **157–168 ms**。

绝对数值因机器而异；完整样本见 [VALIDATION.md](VALIDATION.md)。

## 命令

- **View Contracts: Check View Contracts**：检查全部发现的应用（模板 CodeLens 调用时只检查所属应用）。只读。
- **View Contracts: Sync View Contracts (@var hint blocks)**：运行 `--sync`；这是唯一的写操作。
- **View Contracts: Open View Contract Definition (config/view-contracts.php)**：打开当前应用的契约。

## 验证与 CI

仓库包含自包含夹具应用和 GitHub Actions 工作流（`.github/workflows/ci.yml`）：

- **跨平台矩阵**：Ubuntu、macOS、Windows × PHP 8.0/8.3，运行 `npm test` 与 `npm run test:project`（使用真实配套 PHP 工具的夹具集成）。
- **VS Code Extension Host 任务（Ubuntu，xvfb）**：正常路径、watcher/Quick Fix/诊断错误路径，以及双应用工作区测试。

本地验证覆盖单元测试、夹具与真实项目集成、文本/JSON 两种协议的 Extension Host 测试、多应用、无效 `phpPath` 回退、VSIX 打包与安装。详见 [VALIDATION.md](VALIDATION.md)。

## 开发

```powershell
npm install
npm test                       # 17 个核心单元测试
npm run test:project           # 夹具集成（JSON + 旧文本兼容）
npm run test:vscode            # Extension Host：正常路径
npm run test:vscode:errors     # Extension Host：watcher、Quick Fix、控制器漂移
npm run test:vscode:multi      # Extension Host：两个契约应用
npm run package:vsix           # 生成 view-contracts-0.2.0.vsix
```

测试环境变量：

| 变量 | 作用 |
| --- | --- |
| `VIEW_CONTRACTS_TEST_PROJECT` | 可选：要测试的现有应用。正常测试按只读处理；错误路径测试会先复制到临时目录。省略时使用内置夹具。 |
| `VIEW_CONTRACTS_TEST_PHP` | 可选：写入夹具设置的 PHP 可执行文件。省略时使用 PATH 中的 PHP。 |
| `VSCODE_EXECUTABLE_PATH` | 可选：Extension Host 测试使用的 VS Code 可执行文件。省略时由 `@vscode/test-electron` 解析/下载 VS Code。 |
| `VIEW_CONTRACTS_TEST_FORMAT` | 可选：夹具测试强制 `text` 或 `json`。 |

## 目录结构

```text
vscode-view-contracts/
├── extension.js                 VS Code 适配层：应用、watcher、诊断、CodeLens、命令
├── lib/core.js                  纯 Node 核心：发现、PHP 预检、CLI、指纹、解析
├── lib/i18n.js                  英文 / 简体中文运行时文案
├── companion/tools/view-contracts.php   参考契约工具（文本 + --format=json）
├── docs/PROTOCOL.md             结构化输出协议
├── test/
│   ├── core.test.js             不依赖 VS Code 的单元测试
│   ├── project.integration.js   夹具或指定项目的 CLI 集成
│   ├── fixtures/app/            自包含契约应用夹具
│   ├── run-vscode-*.js          Extension Host 运行器
│   └── vscode-*.js              Extension Host 测试套件
├── package.nls*.json            清单本地化
└── .github/workflows/ci.yml     跨平台 CI
```

## 已知边界

- 扩展是契约守卫与 `@var` 提示同步工具，不替代 Intelephense/PHPStan 的类型检查。
- 契约工具只扫描顶层 `src/Controllers/*.php` 与 `public/index.php`；嵌套控制器或其他目录结构需要修改工具本身。
- 旧文本解析仍依赖工具的英文消息；采用能力标记的结构化输出可去除这一依赖。
- 激活/配置变更时的 PHP 预检会为每个应用多启动一个进程；在较慢或远程文件系统上会增加明显启动延迟。
- 大型项目每次变更仍会完整运行一次 PHP 检查；需要时可提高 `timeoutMs`/`maxOutputBytes`。没有部分/增量检查，新的变更也不会取消正在运行的 PHP 进程。
- 多根工作区支持发现和检查，但设置按窗口共享，不能按工作区文件夹分别配置。

## 许可证

[MIT](LICENSE)
