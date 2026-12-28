import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const parcelWatcher = require('@parcel/watcher');
const { GitProcess } = require('../git/git_process');
const {
    claudeMemoryWatchName,
    claudeProjectSlug,
    listClaudeMemoryFiles,
    loadClaudeMemoryFile,
    requireClaudeMemoryFileName,
    resolveClaudeMemoryFolder,
    watchClaudeMemory,
    writeClaudeMemoryFiles,
} = require('./claude_memory_files');

const MAIN_CHECKOUT = join(os.tmpdir(), 'md2 main');
const project = { branch: 'main', id: 'local', rootPath: join(os.tmpdir(), 'md2-linked-worktree') };

let homeDirectory;

function memoryFolder() {
    return join(homeDirectory, '.claude', 'projects', claudeProjectSlug(MAIN_CHECKOUT), 'memory');
}

async function createMemoryFolder(files = {}) {
    await mkdir(memoryFolder(), { recursive: true });
    for (const [name, content] of Object.entries(files)) await writeFile(join(memoryFolder(), name), content);
}

beforeEach(async () => {
    homeDirectory = await mkdtemp(join(os.tmpdir(), 'md2-home-'));
    vi.spyOn(os, 'homedir').mockReturnValue(homeDirectory);
    vi.spyOn(GitProcess.prototype, 'run').mockImplementation(async function run() {
        if (this.args.includes('--git-common-dir')) return { stderr: '', stdout: `${join(MAIN_CHECKOUT, '.git')}\n` };

        throw new Error(`Unexpected git call: ${this.args.join(' ')}`);
    });
});

afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await rm(homeDirectory, { force: true, recursive: true });
});

describe('claudeProjectSlug', () => {
    it('replaces every non-alphanumeric character with a dash', () => {
        expect(claudeProjectSlug('C:\\Users\\me\\dev\\md2')).toBe('C--Users-me-dev-md2');
    });
});

describe('resolveClaudeMemoryFolder', () => {
    it('uses the main checkout of the Git common directory, so linked worktrees share it', async () => {
        await expect(resolveClaudeMemoryFolder(project)).resolves.toBe(memoryFolder());
        await expect(resolveClaudeMemoryFolder({ ...project, rootPath: MAIN_CHECKOUT })).resolves.toBe(memoryFolder());
    });
});

describe('requireClaudeMemoryFileName', () => {
    it.each(['../MEMORY.md', 'sub/notes.md', 'sub\\notes.md', '..', 'notes.txt', '', 'C:notes.md'])('rejects %s', (name) => {
        expect(() => requireClaudeMemoryFileName(name)).toThrow(/Claude memory file name/u);
    });

    it('accepts plain Markdown names', () => {
        expect(requireClaudeMemoryFileName('MEMORY.md')).toBe('MEMORY.md');
    });
});

describe('listClaudeMemoryFiles', () => {
    it('lists nothing for a missing folder', async () => {
        await expect(listClaudeMemoryFiles(project)).resolves.toEqual([]);
    });

    it('lists only direct Markdown files sorted by name', async () => {
        await createMemoryFolder({ 'b.md': 'b', 'MEMORY.md': 'index', 'notes.txt': 'skip' });
        await mkdir(join(memoryFolder(), 'nested.md'));

        await expect(listClaudeMemoryFiles(project)).resolves.toEqual(['b.md', 'MEMORY.md']);
    });
});

describe('loadClaudeMemoryFile and writeClaudeMemoryFiles', () => {
    it('shares one Git lookup across listing, concurrent reads and the watcher', async () => {
        await createMemoryFolder({ 'a.md': 'a', 'b.md': 'b' });
        vi.spyOn(parcelWatcher, 'subscribe').mockResolvedValue({ unsubscribe: vi.fn() });
        const names = await listClaudeMemoryFiles(project);
        await Promise.all(names.map((name) => loadClaudeMemoryFile({ ...project }, name)));
        const close = watchClaudeMemory({ ...project }, vi.fn(), vi.fn());
        await close.ready;
        close();

        expect(GitProcess.prototype.run).toHaveBeenCalledOnce();
    });

    it('protects an external edit even before a watcher event arrives', async () => {
        await createMemoryFolder({ 'MEMORY.md': 'external' });
        const files = [{ content: 'draft', expectedContent: 'old', name: 'MEMORY.md' }];

        await expect(writeClaudeMemoryFiles(project, files)).rejects.toThrow('changed on disk');
        await expect(readFile(join(memoryFolder(), 'MEMORY.md'), 'utf8')).resolves.toBe('external');
    });

    it('accepts only one of two concurrent edits based on the same content', async () => {
        await createMemoryFolder({ 'MEMORY.md': 'original' });
        const edits = ['a', 'b'].map((content) => [{ content, expectedContent: 'original', name: 'MEMORY.md' }]);
        const results = await Promise.allSettled(edits.map((files) => writeClaudeMemoryFiles(project, files)));

        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        await expect(readFile(join(memoryFolder(), 'MEMORY.md'), 'utf8')).resolves.toMatch(/^[ab]$/u);
    });

    it('loads and updates an existing memory file', async () => {
        await createMemoryFolder({ 'MEMORY.md': 'old' });

        await writeClaudeMemoryFiles(project, [{ content: 'new', expectedContent: 'old', name: 'MEMORY.md' }]);

        await expect(loadClaudeMemoryFile(project, 'MEMORY.md')).resolves.toEqual({ content: 'new', name: 'MEMORY.md' });
        await expect(readFile(join(memoryFolder(), 'MEMORY.md'), 'utf8')).resolves.toBe('new');
    });

    it('rejects names outside the folder before writing', async () => {
        await createMemoryFolder({ 'MEMORY.md': 'old' });

        await expect(writeClaudeMemoryFiles(project, [{ content: 'x', name: '../escape.md' }])).rejects.toThrow(/Invalid Claude memory file name/u);
    });

    it('does not create missing files and keeps the missing-file code', async () => {
        await createMemoryFolder();

        await expect(writeClaudeMemoryFiles(project, [{ content: 'x', name: 'new.md' }])).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('reports read failures without the home folder path', async () => {
        await createMemoryFolder();

        const error = await loadClaudeMemoryFile(project, 'missing.md').catch((caught) => caught);

        expect(error.code).toBe('ENOENT');
        expect(error.message).not.toContain(homeDirectory);
        expect(error.message).not.toContain(homeDirectory.replace(/\\/gu, '/'));
    });
});

describe('watchClaudeMemory', () => {
    it('starts no watcher for a missing folder', async () => {
        const subscribe = vi.spyOn(parcelWatcher, 'subscribe');
        const close = watchClaudeMemory(project, vi.fn(), vi.fn());
        await close.ready;

        expect(subscribe).not.toHaveBeenCalled();
        close();
    });

    it('watches an empty folder and reports settled direct Markdown children', async () => {
        await createMemoryFolder({ 'MEMORY.md': 'index' });
        const unsubscribe = vi.fn(async () => undefined);
        let handleEvents = null;
        vi.spyOn(parcelWatcher, 'subscribe').mockImplementation(async (_folder, handler) => {
            handleEvents = handler;

            return { unsubscribe };
        });
        const onChange = vi.fn();
        const close = watchClaudeMemory(project, onChange, vi.fn());
        await close.ready;

        handleEvents(null, [
            { path: join(memoryFolder(), 'MEMORY.md'), type: 'update' },
            { path: join(memoryFolder(), 'MEMORY.md'), type: 'update' },
            { path: join(memoryFolder(), 'gone.md'), type: 'delete' },
            { path: join(memoryFolder(), 'notes.txt'), type: 'update' },
            { path: join(memoryFolder(), 'sub', 'deep.md'), type: 'update' },
        ]);
        await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));

        expect(onChange).toHaveBeenCalledWith({ changeKind: 'changed', name: 'MEMORY.md' });
        expect(onChange).toHaveBeenCalledWith({ changeKind: 'removed', name: 'gone.md' });
        close();
        expect(unsubscribe).toHaveBeenCalledOnce();
    });

    it('reports watcher errors without the home folder path', async () => {
        await createMemoryFolder();
        vi.spyOn(parcelWatcher, 'subscribe').mockRejectedValue(new Error(`cannot watch ${memoryFolder()}`));
        const onError = vi.fn();
        const close = watchClaudeMemory(project, vi.fn(), onError);
        await close.ready;

        expect(onError.mock.calls[0][0].message).not.toContain(homeDirectory);
        close();
    });
});

describe('claudeMemoryWatchName', () => {
    it('accepts only direct Markdown children', () => {
        expect(claudeMemoryWatchName('/memory', '/memory/MEMORY.md')).toBe('MEMORY.md');
        expect(claudeMemoryWatchName('/memory', '/memory/sub/a.md')).toBeNull();
        expect(claudeMemoryWatchName('/memory', '/other/a.md')).toBeNull();
    });
});
