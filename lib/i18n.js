'use strict';

/**
 * Tiny runtime message catalog. The manifest (package.nls*.json) is localized by
 * VS Code itself; this covers strings produced in extension code. Default is
 * English, with Simplified Chinese when VS Code's display language is Chinese.
 */
const MESSAGES = {
    en: {
        'status.checking': 'Checking view contracts…',
        'status.tooltipTitle': '**View Contracts**',
        'status.lastCheck': 'Last check: {ms} ms',
        'status.hint': 'Click to check now · Run “Sync View Contracts” after editing a contract',
        'summary.ok': 'View contracts OK: {templates} templates up to date; {calls} View::render calls matched.',
        'summary.okUnknown': 'View contracts OK.',
        'summary.issues': 'View hint blocks need sync: {count} template(s).',
        'summary.error': 'View Contracts check failed: {count} issue(s).',
        'diag.vc101': 'View contract mismatch: missing passed data keys: {keys}.',
        'diag.vc102': 'View contract mismatch: undeclared data keys passed: {keys}.',
        'diag.vc103': 'View::render() references an unregistered view contract "{template}".',
        'diag.vc104': 'View::render({template}) has duplicate top-level data keys.',
        'diag.vc105': 'Contract "{template}" has no matching literal View::render() call.',
        'diag.vc201': 'The view @var hint block is stale; sync the view contracts.',
        'diag.vc202': 'The template is missing its generated view contract @var hint block.',
        'diag.vc001': 'View Contracts tool reported: {message}',
        'lens.viewContract': 'View Contract',
        'lens.hintsSynced': '@var hints up to date',
        'lens.waiting': 'waiting for check',
        'lens.problems': '{count} issue(s)',
        'lens.hintsPending': 'hints pending sync',
        'lens.syncHints': 'Sync View Contract @var hints',
        'lens.hintsNeedCheck': 'hint block needs attention',
        'lens.environment': 'PHP runtime unavailable',
        'quickfix.openContract': 'Open View Contract Definition',
        'msg.noProject': 'View Contracts: no PHP project with view contracts was found.',
        'msg.syncing': 'Syncing view contract @var hints…',
        'msg.synced': 'View Contracts: template @var hints were synced.',
        'msg.syncFailed': 'View Contracts: sync failed; see the View Contracts output channel.',
        'msg.syncedMany': 'View Contracts: synced {count} project(s).',
        'msg.syncFailedMany': 'View Contracts: sync failed for {count} project(s); see the View Contracts output channel.',
        'msg.templateNotFound': 'View Contracts: no template file was found for "{template}".',
        'init.pickTarget': 'Select the project folder for .view-contracts.json',
        'init.alreadyExists': 'View Contracts: .view-contracts.json already exists; opening it.',
        'init.created': 'View Contracts: created .view-contracts.json. Edit its contracts and paths, then run Check View Contracts.',
        'init.exportFailed': 'View Contracts: could not export contracts from the legacy config: {message}',
        'init.writeFailed': 'View Contracts: could not write .view-contracts.json: {message}',
        'env.noPhp': 'View Contracts: no usable PHP {min}+ runtime found. Tried: {attempts}',
        'env.attempt': '{command} ({source}): {detail}',
        'env.attemptOk': 'PHP {version}',
        'env.attemptOld': 'PHP {version} (older than {min})',
        'env.attemptFailed': '{error}',
        'source.setting': 'configured',
        'source.bundled': 'bundled',
        'source.PATH': 'PATH',
        'detail.unexpectedOutput': 'unexpected output',
    },
    zh: {
        'status.checking': '正在检查视图契约…',
        'status.tooltipTitle': '**View Contracts 视图契约**',
        'status.lastCheck': '上次检查：{ms} ms',
        'status.hint': '点击立即检查 · 修改契约后运行 “Sync View Contracts”',
        'summary.ok': '视图契约正常：{templates} 个模板已同步；{calls} 个 View::render 调用与契约一致。',
        'summary.okUnknown': '视图契约正常。',
        'summary.issues': '视图提示需要同步：{count} 个模板',
        'summary.error': '视图契约检查失败：{count} 个问题',
        'diag.vc101': '视图契约不一致：缺少传入数据键 {keys}。',
        'diag.vc102': '视图契约不一致：传入了契约外数据键 {keys}。',
        'diag.vc103': 'View::render() 引用了未登记的视图契约 "{template}"。',
        'diag.vc104': 'View::render({template}) 的顶层数据键重复。',
        'diag.vc105': '契约 "{template}" 没有找到对应的字面量 View::render() 调用。',
        'diag.vc201': '视图 @var 提示块已过期，请同步视图契约。',
        'diag.vc202': '模板缺少生成的视图契约 @var 提示块。',
        'diag.vc001': '视图契约工具报告：{message}',
        'lens.viewContract': '视图契约',
        'lens.hintsSynced': '@var 提示已同步',
        'lens.waiting': '等待检查',
        'lens.problems': '{count} 个问题',
        'lens.hintsPending': '提示待同步',
        'lens.syncHints': '同步视图契约 @var 提示',
        'lens.hintsNeedCheck': '提示块需要检查',
        'lens.environment': 'PHP 运行环境不可用',
        'quickfix.openContract': '打开视图契约清单',
        'msg.noProject': 'View Contracts：未找到配置了视图契约的 PHP 项目。',
        'msg.syncing': '正在同步视图契约 @var 提示…',
        'msg.synced': 'View Contracts：模板 @var 提示已同步。',
        'msg.syncFailed': 'View Contracts：同步失败，请查看 View Contracts 输出。',
        'msg.syncedMany': 'View Contracts：已同步 {count} 个项目。',
        'msg.syncFailedMany': 'View Contracts：{count} 个项目同步失败，请查看 View Contracts 输出。',
        'msg.templateNotFound': 'View Contracts：未找到模板 "{template}" 对应的文件。',
        'init.pickTarget': '选择要生成 .view-contracts.json 的项目目录',
        'init.alreadyExists': 'View Contracts：项目已包含 .view-contracts.json，正在打开。',
        'init.created': 'View Contracts：已生成 .view-contracts.json。请编辑其中的契约与路径，然后运行检查视图契约。',
        'init.exportFailed': 'View Contracts：无法从旧版配置导出契约：{message}',
        'init.writeFailed': 'View Contracts：无法写入 .view-contracts.json：{message}',
        'env.noPhp': 'View Contracts：未找到可用的 PHP {min}+ 运行时。已尝试：{attempts}',
        'env.attempt': '{command}（{source}）：{detail}',
        'env.attemptOk': 'PHP {version}',
        'env.attemptOld': 'PHP {version}（低于 {min}）',
        'env.attemptFailed': '{error}',
        'source.setting': '设置',
        'source.bundled': '项目自带',
        'source.PATH': 'PATH',
        'detail.unexpectedOutput': '非预期输出',
    },
};

function normalizeLocale(locale) {
    return String(locale || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function createTranslator(locale) {
    const lang = normalizeLocale(locale);
    const dictionary = MESSAGES[lang] || MESSAGES.en;
    const t = (key, params = {}) => {
        const template = dictionary[key] ?? MESSAGES.en[key] ?? key;
        return template.replace(/\{(\w+)\}/g, (whole, name) => (
            params[name] === undefined || params[name] === null ? whole : String(params[name])
        ));
    };
    t.locale = lang;
    return t;
}

module.exports = { MESSAGES, normalizeLocale, createTranslator };
