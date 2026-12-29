'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runTests } = require('@vscode/test-electron');
const { prepareFixture, cleanupFixture } = require('./fixture');

function launchArgs(appRoot) {
    const args = ['--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'];
    if (process.platform === 'linux') {
        args.push('--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage');
    }
    args.push(appRoot);
    return args;
}

async function main() {
    delete process.env.ELECTRON_RUN_AS_NODE;
    const extensionDevelopmentPath = path.resolve(__dirname, '..');
    const extensionTestsPath = path.join(__dirname, 'vscode-error-suite.js');
    const suppliedProject = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    let tempRoot;
    let tempApp;

    if (suppliedProject) {
        // Work on a throwaway copy so the supplied project stays read-only even when a test fails.
        const actualAppRoot = path.resolve(suppliedProject);
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'view-contracts-vscode-'));
        tempApp = path.join(tempRoot, 'app');
        for (const dir of ['config', 'tools', 'templates', 'src']) {
            fs.cpSync(path.join(actualAppRoot, dir), path.join(tempApp, dir), { recursive: true });
        }
        fs.mkdirSync(path.join(tempApp, 'public'), { recursive: true });
        fs.copyFileSync(path.join(actualAppRoot, 'public', 'index.php'), path.join(tempApp, 'public', 'index.php'));
        const bundledExe = path.resolve(actualAppRoot, '..', 'tools', 'php', process.platform === 'win32' ? 'php.exe' : 'php');
        const phpPath = process.env.VIEW_CONTRACTS_TEST_PHP || (fs.existsSync(bundledExe) ? bundledExe : '');
        const settings = { 'viewContracts.debounceMs': 80 };
        if (phpPath) {
            settings['viewContracts.phpPath'] = phpPath;
        }
        if (process.env.VIEW_CONTRACTS_TEST_FORMAT) {
            settings['viewContracts.outputFormat'] = process.env.VIEW_CONTRACTS_TEST_FORMAT;
        }
        fs.mkdirSync(path.join(tempApp, '.vscode'), { recursive: true });
        fs.writeFileSync(path.join(tempApp, '.vscode', 'settings.json'), JSON.stringify(settings, null, 2));
    } else {
        const fixture = prepareFixture();
        tempRoot = fixture.base;
        tempApp = fixture.app;
    }

    const options = {
        extensionDevelopmentPath,
        extensionTestsPath,
        launchArgs: launchArgs(tempApp),
        extensionTestsEnv: { VIEW_CONTRACTS_TEST_PROJECT: tempApp },
    };
    const executable = process.env.VSCODE_EXECUTABLE_PATH;
    if (executable) {
        if (!fs.existsSync(executable)) {
            throw new Error(`VS Code executable not found: ${executable}`);
        }
        options.vscodeExecutablePath = executable;
    }
    console.log('Launching drift-case Extension Host on temp copy:', tempApp);
    try {
        await runTests(options);
        console.log('VS Code drift-case integration finished.');
    } finally {
        cleanupFixture(tempRoot);
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
