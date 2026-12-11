const fs = require('node:fs');
const path = require('node:path');
const { rebuildNativeDependencies } = require('./rebuild_native_dependencies');

const APP_ID = 'io.md2.desktop';
const PRODUCT_NAME = 'MD²';
const EXECUTABLE_NAME = 'md2';
const COPYRIGHT = 'Copyright © 2026 Elastetic';
const DEFAULT_RFC3161_TIMESTAMP_SERVER = 'http://timestamp.digicert.com';
const SIGNING_SECRETS_PATH = path.join(__dirname, 'signing_secrets.json');
const HOMEPAGE = 'https://jan-bogaerts.github.io/md2/';
const LINUX_ARTIFACT_NAME = 'md2_${version}_${arch}.${ext}';
const LINUX_DESKTOP_NAME = `${EXECUTABLE_NAME}.desktop`;
const LINUX_CATEGORY = 'Development';
const LINUX_DESCRIPTION = 'md² organizes AI-assisted development around feature cards, local Markdown files, and Git worktrees.';
const LINUX_EXCLUDED_FILES = ['!node_modules/node-pty/prebuilds/win32-x64/**'];
const LINUX_MAINTAINER = 'Elastetic';
const LINUX_SYNOPSIS = 'Plan, run, and track AI coding work feature by feature';

function loadSigningSecrets(secretsPath = SIGNING_SECRETS_PATH) {
    if (!fs.existsSync(secretsPath)) return {};

    return JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
}

function createSigntoolOptions(secrets = loadSigningSecrets()) {
    const options = {
        rfc3161TimeStampServer: secrets.rfc3161TimeStampServer || DEFAULT_RFC3161_TIMESTAMP_SERVER,
        signingHashAlgorithms: ['sha256'],
    };

    if (secrets.certificateSubjectName) options.certificateSubjectName = secrets.certificateSubjectName;
    if (secrets.certificateSha1) options.certificateSha1 = secrets.certificateSha1;
    if (secrets.publisherName) options.publisherName = secrets.publisherName;

    return options;
}

function assertSigningIdentityIsConfigured(secrets) {
    if (secrets.certificateSubjectName || secrets.certificateSha1) return;

    throw new Error(
        `Missing signing identity: copy signing_secrets.example.json to ${SIGNING_SECRETS_PATH} and set `
        + 'certificateSubjectName (or certificateSha1) plus publisherName.',
    );
}

/** Shared electron-builder settings for every target platform. */
function createCommonConfig() {
    return {
        appId: APP_ID,
        asar: true,
        beforeBuild: rebuildNativeDependencies,
        copyright: COPYRIGHT,
        directories: {
            buildResources: 'build',
            output: path.join('..', 'release'),
        },
        extraResources: [{ from: '.env', to: '.env' }],
        extraMetadata: { main: 'desktop/main.js' },
        files: [
            '!**/*.map',
            '!node_modules/node-pty/prebuilds/darwin-arm64/**',
            '!node_modules/node-pty/prebuilds/darwin-x64/**',
            '!node_modules/node-pty/prebuilds/win32-arm64/**',
            {
                from: '.',
                to: '.',
                filter: ['package.json'],
            },
            {
                from: '.',
                to: 'desktop',
                filter: [
                    'main.js',
                    'src/**/*.js',
                    'src/**/*.mjs',
                    'build/md2.ico',
                    '!**/*.test.mjs',
                ],
            },
            {
                from: '../app/dist',
                to: 'desktop/renderer',
                filter: ['**/*', '!**/*.map'],
            },
            {
                from: '../shared',
                to: 'shared',
                filter: ['**/*'],
            },
        ],
        productName: PRODUCT_NAME,
    };
}

function createBuilderConfig(secrets = loadSigningSecrets()) {
    assertSigningIdentityIsConfigured(secrets);

    return {
        ...createCommonConfig(),
        forceCodeSigning: true,
        win: {
            artifactName: 'MD2-Setup-${version}-${arch}.${ext}',
            executableName: EXECUTABLE_NAME,
            icon: 'build/md2.ico',
            signExts: ['.dll', '.node'],
            signtoolOptions: createSigntoolOptions(secrets),
            target: [{ arch: ['x64'], target: 'nsis' }],
        },
        nsis: {
            artifactName: 'MD2-Setup-${version}-${arch}.${ext}',
            installerIcon: 'build/md2.ico',
            uninstallerIcon: 'build/md2.ico',
        },
    };
}

/** Builds the unsigned Ubuntu/Debian x64 package configuration. */
function createLinuxBuilderConfig() {
    const commonConfig = createCommonConfig();

    return {
        ...commonConfig,
        files: [...LINUX_EXCLUDED_FILES, ...commonConfig.files],
        extraMetadata: { ...commonConfig.extraMetadata, desktopName: LINUX_DESKTOP_NAME, homepage: HOMEPAGE },
        linux: {
            artifactName: LINUX_ARTIFACT_NAME,
            category: LINUX_CATEGORY,
            description: LINUX_DESCRIPTION,
            executableName: EXECUTABLE_NAME,
            icon: 'build/md2-icon.png',
            maintainer: LINUX_MAINTAINER,
            synopsis: LINUX_SYNOPSIS,
            syncDesktopName: true,
            target: [{ arch: ['x64'], target: 'deb' }],
        },
        deb: { packageName: EXECUTABLE_NAME },
    };
}

module.exports = {
    APP_ID,
    COPYRIGHT,
    DEFAULT_RFC3161_TIMESTAMP_SERVER,
    EXECUTABLE_NAME,
    LINUX_ARTIFACT_NAME,
    PRODUCT_NAME,
    SIGNING_SECRETS_PATH,
    createBuilderConfig,
    createLinuxBuilderConfig,
    createSigntoolOptions,
    loadSigningSecrets,
};
