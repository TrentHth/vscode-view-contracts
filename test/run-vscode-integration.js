'use strict';

const fs = require('node:fs');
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
    // DSH injects ELECTRON_RUN_AS_NODE for its own tooling; VS Code must start as Electron.
    delete process.env.ELECTRON_RUN_AS_NODE;
    const extensionDevelopmentPath = path.resolve(__dirname, '..');
    const extensionTestsPath = path.join(__dirname, 'vscode-suite.js');
    const suppliedProject = process.env.VIEW_CONTRACTS_TEST_PROJECT;
    let fixture = null;
    let appRoot;
    if (suppliedProject) {
        appRoot = path.resolve(suppliedProject);
    } else {
        fixture = prepareFixture();
        appRoot = fixture.app;
    }

    const options = {
        extensionDevelopmentPath,
        extensionTestsPath,
        launchArgs: launchArgs(appRoot),
        extensionTestsEnv: { VIEW_CONTRACTS_TEST_PROJECT: appRoot },
    };
    const executable = process.env.VSCODE_EXECUTABLE_PATH;
    if (executable) {
        if (!fs.existsSync(executable)) {
            throw new Error(`VS Code executable not found: ${executable}`);
        }
        options.vscodeExecutablePath = executable;
    }
    console.log('Launching isolated Extension Development Host:', executable || 'VS Code resolved by @vscode/test-electron');
    try {
        await runTests(options);
        console.log('VS Code integration runner finished.');
    } finally {
        if (fixture) {
            cleanupFixture(fixture.base);
        }
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
