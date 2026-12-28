const fs = require('node:fs');
const path = require('node:path');
const parcelWatcher = require('@parcel/watcher');

const {
    assertGitRoot,
    commitStagedChanges,
    ensureInsideRoot,
    hasTrackedFiles,
    listWorkingTreeFiles,
    pathExists,
    requireRootPath,
    runGit,
} = require('../git/git_commands');
const { withGitIndexMutation } = require('../git/git_index_coordinator');
const { projectOperationCoordinator } = require('./project_operation_coordinator');
const { normalizePath } = require('../../../shared/path_utils.mjs');

const MARKDOWN_EXTENSION = '.md';
const TEXT_EXTENSION = '.txt';
const JSON_EXTENSION = '.json';
const PROJECT_CONFIG_PATH = 'md2.config.json';
const GIT_FOLDER = '.git';
const WATCH_SETTLE_MS = 75;
const WATCHER_BACKEND_BY_PLATFORM = {
    darwin: 'fs-events',
    freebsd: 'kqueue',
    linux: 'inotify',
    win32: 'windows',
};
const WATCHER_BACKEND = WATCHER_BACKEND_BY_PLATFORM[process.platform];
const PROJECT_ASSET_CONTENT_TYPES = {
    '.gif': 'image/gif',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
};

if (!WATCHER_BACKEND) throw new Error(`Unsupported watcher platform: ${process.platform}`);

async function readMarkdownFiles(rootPath, folderPath, excludedRootFolderPath = null) {
    const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
    const files = [];
    const excludeRootFiles = excludedRootFolderPath !== null
        && path.relative(folderPath, excludedRootFolderPath).length === 0;

    for (const entry of entries) {
        const entryPath = path.join(folderPath, entry.name);

        if (entry.isDirectory()) {
            files.push(...await readMarkdownFiles(rootPath, entryPath, excludedRootFolderPath));
            continue;
        }

        if (!excludeRootFiles && entry.isFile() && entry.name.toLowerCase().endsWith(MARKDOWN_EXTENSION)) {
            const content = await fs.promises.readFile(entryPath, 'utf8');
            files.push({ content, path: normalizePath(path.relative(rootPath, entryPath)) });
        }
    }

    return files;
}

async function readRootMarkdownFiles(rootPath, folderPath) {
    const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith(MARKDOWN_EXTENSION)) {
            const entryPath = path.join(folderPath, entry.name);
            const content = await fs.promises.readFile(entryPath, 'utf8');
            files.push({ content, path: normalizePath(path.relative(rootPath, entryPath)) });
        }
    }

    return files;
}

async function readTopLevelFolders(rootPath) {
    const entries = await fs.promises.readdir(rootPath, { withFileTypes: true });

    return entries
        .filter((entry) => entry.isDirectory() && entry.name !== GIT_FOLDER)
        .map((entry) => ({ name: entry.name, path: normalizePath(entry.name) }))
        .sort((left, right) => left.path.localeCompare(right.path));
}

/** Runs a renderer save under the project lock (outer) and the Git index lock (inner). */
function holdProjectMutation(rootPath, operation) {
    return projectOperationCoordinator.run(rootPath, () => withGitIndexMutation(rootPath, operation));
}

async function isTrackedFile(rootPath, repositoryPath) {
    try {
        await runGit(rootPath, ['ls-files', '--error-unmatch', '--', repositoryPath]);

        return true;
    } catch (error) {
        if (error && typeof error === 'object' && error.code === 1) return false;

        throw error;
    }
}

async function loadProject(project, workingFolder, excludedRootFolder) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    const workingFolderPath = ensureInsideRoot(rootPath, path.join(rootPath, workingFolder));
    const excludedRootFolderPath = excludedRootFolder === undefined
        ? null
        : ensureInsideRoot(rootPath, path.join(rootPath, excludedRootFolder));

    if (!await pathExists(workingFolderPath)) return { files: [], workingFolder };

    return {
        files: await readMarkdownFiles(rootPath, workingFolderPath, excludedRootFolderPath),
        workingFolder,
    };
}

async function loadProjectRoot(project, workingFolder) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    const workingFolderPath = ensureInsideRoot(rootPath, path.join(rootPath, workingFolder));

    if (!await pathExists(workingFolderPath)) return { files: [], workingFolder };

    return {
        files: await readRootMarkdownFiles(rootPath, workingFolderPath),
        workingFolder,
    };
}

async function loadFile(project, filePath) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('Missing file path');
    if (!filePath.toLowerCase().endsWith(MARKDOWN_EXTENSION)) throw new Error('Only markdown files can be loaded this way');

    const fullPath = ensureInsideRoot(rootPath, path.join(rootPath, filePath));
    const content = await fs.promises.readFile(fullPath, 'utf8');

    return { content, path: normalizePath(path.relative(rootPath, fullPath)) };
}

async function loadTextFile(project, filePath) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('Missing text file path');

    const fullPath = ensureInsideRoot(rootPath, path.join(rootPath, filePath));
    const content = await fs.promises.readFile(fullPath, 'utf8');

    return { content, path: normalizePath(path.relative(rootPath, fullPath)) };
}

/**
 * Resolves a repository-relative file or folder path to its full path, requiring it to exist inside the project root.
 */
async function resolveExistingProjectEntry(project, entryPath) {
    const rootPath = requireRootPath(project);
    if (typeof entryPath !== 'string' || entryPath.length === 0) throw new Error('Missing project entry path');

    const fullPath = ensureInsideRoot(rootPath, path.join(rootPath, entryPath));
    try {
        await fs.promises.stat(fullPath);
    } catch {
        throw new Error(`Project entry does not exist: ${entryPath}`);
    }

    return fullPath;
}

async function loadProjectAsset(project, filePath) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('Missing project asset path');

    const extension = path.extname(filePath).toLowerCase();
    const contentType = PROJECT_ASSET_CONTENT_TYPES[extension];
    if (!contentType) throw new Error(`Unsupported project asset type: ${extension}`);

    const fullPath = ensureInsideRoot(rootPath, path.join(rootPath, filePath));
    const content = await fs.promises.readFile(fullPath);

    return {
        content: content.toString('base64'),
        contentType,
        encoding: 'base64',
        path: normalizePath(path.relative(rootPath, fullPath)),
    };
}

/**
 * Loads a supported image from an absolute host path. Original-location attachments live outside
 * the project root by design, so no root check applies.
 */
async function loadImageFile(filePath) {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('Missing image file path');
    if (!path.isAbsolute(filePath)) throw new Error(`Image file path must be absolute: ${filePath}`);

    const extension = path.extname(filePath).toLowerCase();
    const contentType = PROJECT_ASSET_CONTENT_TYPES[extension];
    if (!contentType) throw new Error(`Unsupported image file type: ${extension}`);

    const content = await fs.promises.readFile(filePath);

    return {
        content: content.toString('base64'),
        contentType,
        encoding: 'base64',
        path: normalizePath(filePath),
    };
}

function requireLocalJsonPath(filePath) {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('Missing local JSON file path');
    if (!path.isAbsolute(filePath)) throw new Error(`Local JSON file path must be absolute: ${filePath}`);
    if (path.extname(filePath).toLowerCase() !== JSON_EXTENSION) {
        throw new Error(`Unsupported local JSON file type: ${path.extname(filePath).toLowerCase()}`);
    }

    return filePath;
}

/** Loads JSON from an absolute host path, including paths outside the active repository. */
async function loadLocalJsonFile(filePath) {
    const fullPath = requireLocalJsonPath(filePath);
    const content = await fs.promises.readFile(fullPath, 'utf8');

    return { content, path: normalizePath(fullPath) };
}

/** Saves JSON to an absolute host path, including paths outside the active repository. */
async function saveLocalJsonFile(file) {
    if (!file || typeof file.content !== 'string') throw new Error('Missing local JSON file content');

    const fullPath = requireLocalJsonPath(file.path);
    await fs.promises.writeFile(fullPath, file.content, 'utf8');
}

async function loadProjectConfig(project) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    const configPath = ensureInsideRoot(rootPath, path.join(rootPath, PROJECT_CONFIG_PATH));
    if (!await pathExists(configPath)) return null;

    const content = await fs.promises.readFile(configPath, 'utf8');

    return JSON.parse(content);
}

async function listRepositoryFiles(project) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    const files = await listWorkingTreeFiles(rootPath);

    return files.map(normalizePath).sort((left, right) => left.localeCompare(right));
}

async function listTopLevelFolders(project) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);

    return readTopLevelFolders(rootPath);
}

async function commitNow(request, project) {
    const rootPath = requireRootPath(project);

    for (const move of request.moves ?? []) {
        if (!move || typeof move.fromPath !== 'string' || move.fromPath.length === 0) throw new Error('Missing commit move source path');
        if (typeof move.toPath !== 'string' || move.toPath.length === 0) throw new Error('Missing commit move target path');
        if (typeof move.content !== 'string') throw new Error('Missing commit move content');

        const sourcePath = ensureInsideRoot(rootPath, path.join(rootPath, move.fromPath));
        const targetPath = ensureInsideRoot(rootPath, path.join(rootPath, move.toPath));
        const targetRepositoryPath = normalizePath(path.relative(rootPath, targetPath));
        const sourceRepositoryPath = normalizePath(path.relative(rootPath, sourcePath));
        const data = move.encoding === 'base64' ? Buffer.from(move.content, 'base64') : move.content;
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        if (await pathExists(sourcePath)) {
            if (await isTrackedFile(rootPath, sourceRepositoryPath)) {
                await runGit(rootPath, ['mv', sourceRepositoryPath, targetRepositoryPath]);
            } else {
                await fs.promises.rename(sourcePath, targetPath);
            }
        } else if (await isTrackedFile(rootPath, sourceRepositoryPath)) {
            await runGit(rootPath, ['add', '-u', '--', sourceRepositoryPath]);
        }
        await fs.promises.writeFile(targetPath, data);
        await runGit(rootPath, ['add', targetRepositoryPath]);
    }

    for (const file of request.files) {
        const filePath = ensureInsideRoot(rootPath, path.join(rootPath, file.path));
        const data = file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : file.content;
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, data);
        await runGit(rootPath, ['add', file.path]);
    }

    for (const repositoryPath of request.paths ?? []) {
        if (typeof repositoryPath !== 'string' || repositoryPath.length === 0) throw new Error('Missing commit path');

        const fullPath = ensureInsideRoot(rootPath, path.join(rootPath, repositoryPath));
        const normalizedRepositoryPath = normalizePath(path.relative(rootPath, fullPath));
        if (!await pathExists(fullPath)) continue;

        await runGit(rootPath, ['add', '--', normalizedRepositoryPath]);
    }

    await commitStagedChanges(rootPath, request.message);
}

function commit(request, project) {
    const rootPath = requireRootPath(project);

    return holdProjectMutation(rootPath, () => commitNow(request, project));
}

async function writeFilesNow(request, project) {
    const rootPath = requireRootPath(project);

    for (const move of request.moves ?? []) {
        if (!move || typeof move.fromPath !== 'string' || move.fromPath.length === 0) throw new Error('Missing write move source path');
        if (typeof move.toPath !== 'string' || move.toPath.length === 0) throw new Error('Missing write move target path');
        if (typeof move.content !== 'string') throw new Error('Missing write move content');

        const sourcePath = ensureInsideRoot(rootPath, path.join(rootPath, move.fromPath));
        const targetPath = ensureInsideRoot(rootPath, path.join(rootPath, move.toPath));
        const data = move.encoding === 'base64' ? Buffer.from(move.content, 'base64') : move.content;
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        if (await pathExists(sourcePath)) await fs.promises.rename(sourcePath, targetPath);
        await fs.promises.writeFile(targetPath, data);
    }

    for (const file of request.files) {
        const filePath = ensureInsideRoot(rootPath, path.join(rootPath, file.path));
        const data = file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : file.content;
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, data);
    }
}

/** Writes pending files and moves to the working tree without staging or committing them. */
function writeFiles(request, project) {
    const rootPath = requireRootPath(project);

    return holdProjectMutation(rootPath, () => writeFilesNow(request, project));
}

async function deleteFileNow(request, project) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    if (!request || typeof request.message !== 'string' || request.message.length === 0) throw new Error('Missing delete commit message');
    if (typeof request.path !== 'string' || request.path.length === 0) throw new Error('Missing delete file path');

    const filePath = ensureInsideRoot(rootPath, path.join(rootPath, request.path));
    const repositoryPath = normalizePath(path.relative(rootPath, filePath));
    if (await isTrackedFile(rootPath, repositoryPath)) await runGit(rootPath, ['rm', repositoryPath]);
    else await fs.promises.rm(filePath);
    await commitStagedChanges(rootPath, request.message);
}

function deleteFile(request, project) {
    const rootPath = requireRootPath(project);

    return holdProjectMutation(rootPath, () => deleteFileNow(request, project));
}

async function deleteFolderNow(request, project) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    if (!request || typeof request.message !== 'string' || request.message.length === 0) throw new Error('Missing delete commit message');
    if (typeof request.path !== 'string' || request.path.length === 0) throw new Error('Missing delete folder path');

    const folderPath = ensureInsideRoot(rootPath, path.join(rootPath, request.path));
    const repositoryPath = normalizePath(path.relative(rootPath, folderPath));
    if (await hasTrackedFiles(rootPath, repositoryPath)) await runGit(rootPath, ['rm', '-r', repositoryPath]);
    else await fs.promises.rm(folderPath, { recursive: true });
    await commitStagedChanges(rootPath, request.message);
}

function deleteFolder(request, project) {
    const rootPath = requireRootPath(project);

    return holdProjectMutation(rootPath, () => deleteFolderNow(request, project));
}

async function moveFilesNow(request, project) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    if (!request || typeof request.message !== 'string' || request.message.length === 0) throw new Error('Missing move commit message');
    if (!Array.isArray(request.moves) || request.moves.length === 0) throw new Error('Missing files to move');

    for (const move of request.moves) {
        if (!move || typeof move.fromPath !== 'string' || move.fromPath.length === 0) throw new Error('Missing move source path');
        if (typeof move.toPath !== 'string' || move.toPath.length === 0) throw new Error('Missing move target path');
        if (typeof move.content !== 'string') throw new Error('Missing move content');

        const sourcePath = ensureInsideRoot(rootPath, path.join(rootPath, move.fromPath));
        const targetPath = ensureInsideRoot(rootPath, path.join(rootPath, move.toPath));
        const targetRepositoryPath = normalizePath(path.relative(rootPath, targetPath));
        const sourceRepositoryPath = normalizePath(path.relative(rootPath, sourcePath));
        const data = move.encoding === 'base64' ? Buffer.from(move.content, 'base64') : move.content;
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        if (await pathExists(sourcePath)) {
            if (await isTrackedFile(rootPath, sourceRepositoryPath)) {
                await runGit(rootPath, ['mv', sourceRepositoryPath, targetRepositoryPath]);
            } else {
                await fs.promises.rename(sourcePath, targetPath);
            }
        } else if (await isTrackedFile(rootPath, sourceRepositoryPath)) {
            await runGit(rootPath, ['add', '-u', '--', sourceRepositoryPath]);
        }
        await fs.promises.writeFile(targetPath, data);
        await runGit(rootPath, ['add', targetRepositoryPath]);
    }

    await commitStagedChanges(rootPath, request.message);
}

function moveFiles(request, project) {
    const rootPath = requireRootPath(project);

    return holdProjectMutation(rootPath, () => moveFilesNow(request, project));
}

/** Writes `md2.config.json` and stages it without committing. */
async function writeProjectConfigFile(rootPath, config) {
    const configPath = ensureInsideRoot(rootPath, path.join(rootPath, PROJECT_CONFIG_PATH));
    await fs.promises.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
    await runGit(rootPath, ['add', PROJECT_CONFIG_PATH]);
}

async function saveProjectConfigNow(project, config) {
    const rootPath = requireRootPath(project);
    await assertGitRoot(rootPath);
    await writeProjectConfigFile(rootPath, config);
    await commitStagedChanges(rootPath, 'Update MD² project config');
}

function saveProjectConfig(project, config) {
    const rootPath = requireRootPath(project);

    return holdProjectMutation(rootPath, () => saveProjectConfigNow(project, config));
}

async function closeProjectWatcher(subscription) {
    try {
        await subscription.unsubscribe();
    } catch (error) {
        console.error('Project watcher failed to close:', error);
    }
}

async function startProjectWatcher(rootPath, handleEvents, handleError, watcherState) {
    try {
        const subscription = await parcelWatcher.subscribe(rootPath, handleEvents, {
            backend: WATCHER_BACKEND,
            ignore: [path.join(rootPath, GIT_FOLDER)],
        });
        if (watcherState.isClosed) {
            await closeProjectWatcher(subscription);
            return;
        }
        watcherState.subscription = subscription;
    } catch (error) {
        if (!watcherState.isClosed) handleError(error);
    }
}

/**
 * Reports one settled change per path. Atomic rewrites can produce several native
 * events, so existence is checked only after the path stops changing.
 */
function watchProject(project, onChange, onError) {
    const rootPath = requireRootPath(project);
    const settleTimersByPath = new Map();
    const watcherState = { isClosed: false, subscription: null };

    const reportSettledPath = async (normalizedPath) => {
        settleTimersByPath.delete(normalizedPath);

        let exists = false;
        try {
            exists = await pathExists(ensureInsideRoot(rootPath, path.join(rootPath, normalizedPath)));
        } catch {
            return;
        }

        if (watcherState.isClosed) return;
        onChange({ changeKind: exists ? 'changed' : 'removed', path: normalizedPath });
    };

    const handleEvents = (error, events) => {
        if (error) {
            onError(error);
            return;
        }
        if (watcherState.isClosed) return;

        for (const event of events) {
            const fullPath = ensureInsideRoot(rootPath, event.path);
            const normalizedPath = normalizePath(path.relative(rootPath, fullPath));
            if (!isWatchedProjectEvent(event.type, normalizedPath)) continue;

            const pendingTimer = settleTimersByPath.get(normalizedPath);
            if (pendingTimer) clearTimeout(pendingTimer);
            settleTimersByPath.set(normalizedPath, setTimeout(() => {
                void reportSettledPath(normalizedPath);
            }, WATCH_SETTLE_MS));
        }
    };

    const ready = startProjectWatcher(rootPath, handleEvents, onError, watcherState);

    const closeWatcher = () => {
        watcherState.isClosed = true;
        for (const timer of settleTimersByPath.values()) clearTimeout(timer);
        settleTimersByPath.clear();
        if (watcherState.subscription) void closeProjectWatcher(watcherState.subscription);
    };
    closeWatcher.ready = ready;

    return closeWatcher;
}

function isWatchedProjectPath(filePath) {
    const lowerPath = filePath.toLowerCase();

    return lowerPath.endsWith(MARKDOWN_EXTENSION)
        || lowerPath.endsWith(JSON_EXTENSION)
        || lowerPath.endsWith(TEXT_EXTENSION);
}

function isWatchedProjectEvent(eventType, filePath) {
    return eventType === 'create' || eventType === 'delete' || isWatchedProjectPath(filePath);
}

module.exports = {
    commit,
    commitNow,
    deleteFile,
    deleteFileNow,
    deleteFolder,
    holdProjectMutation,
    listRepositoryFiles,
    listTopLevelFolders,
    loadFile,
    loadImageFile,
    loadLocalJsonFile,
    loadProject,
    loadProjectAsset,
    loadProjectConfig,
    loadProjectRoot,
    loadTextFile,
    isWatchedProjectEvent,
    isWatchedProjectPath,
    moveFiles,
    WATCH_SETTLE_MS,
    WATCHER_BACKEND,
    resolveExistingProjectEntry,
    saveProjectConfig,
    saveLocalJsonFile,
    watchProject,
    writeFiles,
    writeFilesNow,
    writeProjectConfigFile,
};
