'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { runTests } = require('@vscode/test-electron');
const { prepareMultiFixture, cleanupFixture } = require('./fixture');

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
    const extensionTestsPath = path.join(__dirname, 'vscode-multi-suite.js');
    const fixture = prepareMultiFixture();
    const options = {
        extensionDevelopmentPath,
        extensionTestsPath,
        launchArgs: launchArgs(fixture.base),
        extensionTestsEnv: { VIEW_CONTRACTS_TEST_PROJECT: fixture.base },
    };
    const executable = process.env.VSCODE_EXECUTABLE_PATH;
    if (executable) {
        if (!fs.existsSync(executable)) {
            throw new Error(`VS Code executable not found: ${executable}`);
        }
        options.vscodeExecutablePath = executable;
    }
    console.log('Launching multi-app Extension Host on temp workspace:', fixture.base);
    try {
        await runTests(options);
        console.log('VS Code multi-app integration finished.');
    } finally {
        cleanupFixture(fixture.base);
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
