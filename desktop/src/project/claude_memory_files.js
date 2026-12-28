const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const parcelWatcher = require('@parcel/watcher');

const { pathExists, requireRootPath, runGit } = require('../git/git_commands');
const { projectOperationCoordinator } = require('./project_operation_coordinator');
const { WATCH_SETTLE_MS, WATCHER_BACKEND } = require('./project_files');

const CLAUDE_FOLDER = '.claude';
const PROJECTS_FOLDER = 'projects';
const MEMORY_FOLDER = 'memory';
const MARKDOWN_EXTENSION = '.md';
const HOME_FOLDER_PLACEHOLDER = '~';
const MISSING_FILE_ERROR_CODE = 'ENOENT';
const INVALID_NAME_CHARACTERS = /[\\/:]/u;
const NON_ALPHANUMERIC_CHARACTERS = /[^a-zA-Z0-9]/gu;

/** Converts an absolute main checkout path to Claude Code's project folder name. */
function claudeProjectSlug(mainCheckoutPath) {
    return path.resolve(mainCheckoutPath).replace(NON_ALPHANUMERIC_CHARACTERS, '-');
}

/** Resolves the shared memory folder of a primary or linked checkout from its Git common directory. */
async function resolveClaudeMemoryFolder(project) {
    const rootPath = requireRootPath(project);
    const gitCommonDirectory = await runGit(rootPath, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const mainCheckoutPath = path.dirname(path.resolve(gitCommonDirectory));

    return path.join(os.homedir(), CLAUDE_FOLDER, PROJECTS_FOLDER, claudeProjectSlug(mainCheckoutPath), MEMORY_FOLDER);
}

/** Accepts only a plain Markdown file name directly inside the memory folder. */
function requireClaudeMemoryFileName(name) {
    if (typeof name !== 'string' || name.length === 0) throw new Error('Missing Claude memory file name');
    const isPlainName = !INVALID_NAME_CHARACTERS.test(name) && name !== '.' && name !== '..' && !name.includes('..');
    if (!isPlainName || !name.toLowerCase().endsWith(MARKDOWN_EXTENSION)) {
        throw new Error(`Invalid Claude memory file name: ${name}`);
    }

    return name;
}

// IPC creates a fresh project object for each call. Refresh on each listing.
let currentFolder;

async function memoryFolder(project) {
    const rootPath = requireRootPath(project);
    const home = os.homedir();
    if (currentFolder?.rootPath === rootPath && currentFolder.home === home) return currentFolder.folder;

    const entry = { rootPath, home, folder: resolveClaudeMemoryFolder(project) };
    currentFolder = entry;
    try {
        return await entry.folder;
    } catch (error) {
        if (currentFolder === entry) currentFolder = undefined;
        throw error;
    }
}

function memoryFilePath(folderPath, name) {
    const filePath = path.resolve(folderPath, requireClaudeMemoryFileName(name));
    if (path.dirname(filePath) !== path.resolve(folderPath)) throw new Error(`Claude memory file escapes its folder: ${name}`);

    return filePath;
}

function replaceAll(text, search, replacement) {
    return search.length > 0 ? text.split(search).join(replacement) : text;
}

/** Replaces the host home folder in an error message, keeping the error code for missing-file handling. */
function pathFreeError(error) {
    const message = error instanceof Error ? error.message : String(error);
    const homeDirectory = os.homedir();
    const withoutHome = replaceAll(replaceAll(message, homeDirectory, HOME_FOLDER_PLACEHOLDER), homeDirectory.replace(/\\/gu, '/'), HOME_FOLDER_PLACEHOLDER);
    const pathFree = new Error(withoutHome);
    if (error && typeof error === 'object' && 'code' in error) pathFree.code = error.code;

    return pathFree;
}

async function withPathFreeErrors(operation) {
    try {
        return await operation();
    } catch (error) {
        throw pathFreeError(error);
    }
}

function isMarkdownName(name) {
    return name.toLowerCase().endsWith(MARKDOWN_EXTENSION);
}

/** Lists direct Markdown file names; a missing memory folder lists nothing. */
function listClaudeMemoryFiles(project) {
    return withPathFreeErrors(async () => {
        currentFolder = undefined;
        const folderPath = await memoryFolder(project);
        let entries = [];
        try {
            entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
        } catch (error) {
            if (error?.code === MISSING_FILE_ERROR_CODE) return [];
            throw error;
        }

        return entries
            .filter((entry) => entry.isFile() && isMarkdownName(entry.name))
            .map(({ name }) => name)
            .sort((left, right) => left.localeCompare(right));
    });
}

function loadClaudeMemoryFile(project, name) {
    return withPathFreeErrors(async () => {
        const folderPath = await memoryFolder(project);
        const content = await fs.promises.readFile(memoryFilePath(folderPath, name), 'utf8');

        return { content, name };
    });
}

/** Compare through the same handle used for writing so a removed file is never recreated. */
async function updateMemoryFile(filePath, { content, expectedContent, name }) {
    const handle = await fs.promises.open(filePath, 'r+');
    try {
        const current = await handle.readFile('utf8');
        if (current === content) return;
        if (current !== expectedContent) {
            throw new Error(`Claude memory file changed on disk: ${name}. Reload and reconcile your draft before saving.`);
        }

        const bytes = Buffer.from(content);
        const { bytesWritten } = await handle.write(bytes, 0, bytes.length, 0);
        if (bytesWritten !== bytes.length) throw new Error(`Incomplete Claude memory write: ${name}`);
        await handle.truncate(bytes.length);
    } finally {
        await handle.close();
    }
}

/** Serialize desktop and remote edits to the same memory file across worktrees. */
function writeClaudeMemoryFiles(project, files) {
    return withPathFreeErrors(async () => {
        if (!Array.isArray(files)) throw new Error('Missing Claude memory files');
        const folderPath = await memoryFolder(project);
        for (const file of files) {
            if (!file || typeof file.content !== 'string') throw new Error('Missing Claude memory file content');
            const filePath = memoryFilePath(folderPath, file.name);
            await projectOperationCoordinator.run(filePath, () => updateMemoryFile(filePath, file));
        }
    });
}

/** Returns the direct Markdown child name of a watcher event path, or null for other paths. */
function claudeMemoryWatchName(folderPath, eventPath) {
    const resolvedPath = path.resolve(eventPath);
    if (path.dirname(resolvedPath) !== path.resolve(folderPath)) return null;
    const name = path.basename(resolvedPath);

    return isMarkdownName(name) ? name : null;
}

async function closeMemoryWatcher(subscription) {
    try {
        await subscription.unsubscribe();
    } catch (error) {
        console.error('Claude memory watcher failed to close:', pathFreeError(error).message);
    }
}

function createMemoryEventHandler(folderPath, onChange, onError, watcherState) {
    const reportSettledName = async (name) => {
        watcherState.settleTimersByName.delete(name);
        const exists = await pathExists(path.join(folderPath, name));
        if (watcherState.isClosed) return;
        onChange({ changeKind: exists ? 'changed' : 'removed', name });
    };

    return (error, events) => {
        if (error) {
            onError(pathFreeError(error));
            return;
        }
        if (watcherState.isClosed) return;

        for (const event of events) {
            const name = claudeMemoryWatchName(folderPath, event.path);
            if (!name) continue;

            const pendingTimer = watcherState.settleTimersByName.get(name);
            if (pendingTimer) clearTimeout(pendingTimer);
            watcherState.settleTimersByName.set(name, setTimeout(() => {
                void reportSettledName(name);
            }, WATCH_SETTLE_MS));
        }
    };
}

async function startMemoryWatcher(project, onChange, onError, watcherState) {
    try {
        const folderPath = await memoryFolder(project);
        if (watcherState.isClosed || !await pathExists(folderPath)) return;

        const handleEvents = createMemoryEventHandler(folderPath, onChange, onError, watcherState);
        const subscription = await parcelWatcher.subscribe(folderPath, handleEvents, { backend: WATCHER_BACKEND });
        if (watcherState.isClosed) {
            await closeMemoryWatcher(subscription);
            return;
        }
        watcherState.subscription = subscription;
    } catch (error) {
        if (!watcherState.isClosed) onError(pathFreeError(error));
    }
}

/**
 * Reports one settled `{ changeKind, name }` per direct Markdown child.
 * A missing memory folder gets no watcher; it is discovered on the next project load.
 */
function watchClaudeMemory(project, onChange, onError) {
    const watcherState = { isClosed: false, settleTimersByName: new Map(), subscription: null };
    const ready = startMemoryWatcher(project, onChange, onError, watcherState);

    const closeWatcher = () => {
        watcherState.isClosed = true;
        for (const timer of watcherState.settleTimersByName.values()) clearTimeout(timer);
        watcherState.settleTimersByName.clear();
        if (watcherState.subscription) void closeMemoryWatcher(watcherState.subscription);
    };
    closeWatcher.ready = ready;

    return closeWatcher;
}

module.exports = {
    claudeMemoryWatchName,
    claudeProjectSlug,
    listClaudeMemoryFiles,
    loadClaudeMemoryFile,
    requireClaudeMemoryFileName,
    resolveClaudeMemoryFolder,
    watchClaudeMemory,
    writeClaudeMemoryFiles,
};
