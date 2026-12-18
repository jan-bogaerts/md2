import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { ACTIVE_REBASE_LINKED_WORKTREE_ERROR } from '../../../shared/worktree_errors.mjs';

const require = createRequire(import.meta.url);
const { runGit } = require('./git_commands');
const { MergeConflictService } = require('./merge_conflict_service');
const { WorktreeService, parseWorktreeList } = require('./worktree_service');
const { checkoutOwnershipService } = require('./checkout_ownership_service');

async function createRepository() {
    const folderPath = await realpath(await mkdtemp(join(tmpdir(), 'md2-worktree-sync-')));
    const primaryPath = join(folderPath, 'primary');
    const linkedPath = join(folderPath, 'linked');
    await mkdir(primaryPath);
    await runGit(primaryPath, ['init', '-b', 'main']);
    await runGit(primaryPath, ['config', 'user.email', 'test@example.com']);
    await runGit(primaryPath, ['config', 'user.name', 'MD2 Test']);
    await writeFile(join(primaryPath, 'base.txt'), 'base\n');
    await runGit(primaryPath, ['add', 'base.txt']);
    await runGit(primaryPath, ['commit', '-m', 'Initial commit']);
    await runGit(primaryPath, ['worktree', 'add', '-b', 'feature', linkedPath, 'main']);

    return { folderPath, linkedPath, primaryPath };
}

async function commitLinkedChange(linkedPath) {
    await writeFile(join(linkedPath, 'feature.txt'), 'feature\n');
    await runGit(linkedPath, ['add', 'feature.txt']);
    await runGit(linkedPath, ['commit', '-m', 'Feature change']);
}

function createStore() {
    const values = new Map();

    return {
        delete: (key) => values.delete(key),
        get: (key) => values.get(key),
        set: (key, value) => values.set(key, value),
    };
}

function createService(options = {}) {
    const mergeConflictService = options.mergeConflicts
        ? new MergeConflictService({ configProvider: () => ({ mergeConflictResolverCommand: '' }), runGit, store: createStore() })
        : null;

    return new WorktreeService({
        clearTimeout: () => {},
        mergeConflictService,
        runGit: options.runGit ?? runGit,
        setTimeout: () => 1,
        trashItem: options.trashItem,
    });
}

function createFailedCleanGitRunner(cleanError, statusOutput) {
    let cleanFailed = false;

    return vi.fn(async (rootPath, argumentsValue) => {
        if (argumentsValue[0] === 'clean' && argumentsValue[1] === '-fd') {
            cleanFailed = true;
            throw cleanError;
        }
        if (cleanFailed && argumentsValue[0] === 'status' && argumentsValue[1] === '--porcelain') return statusOutput;

        return runGit(rootPath, argumentsValue);
    });
}

describe('WorktreeService refresh publication', () => {
    it('does not notify listeners when a scheduled refresh produces equivalent state', async () => {
        const service = createService();
        const project = { branch: 'main', id: 'project', rootPath: 'C:\\project' };
        const primaryStatus = { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false };
        const record = {
            branch: 'feature', error: null, parkingBranch: 'md2/parking/feature', path: 'C:\\feature',
            status: primaryStatus, valid: true,
        };
        service.project = project;
        service.projectGeneration = 1;
        vi.spyOn(service, 'primaryRepositoryStatus').mockResolvedValue({ ...primaryStatus });
        vi.spyOn(service, 'readWorktreeRecords').mockResolvedValue([{ ...record, status: { ...record.status } }]);
        const listener = vi.fn();
        service.subscribe(listener);

        await service.refreshLocal();
        await service.refreshLocal();

        expect(listener).toHaveBeenCalledTimes(2);
    });
});

describe('WorktreeService linked worktree mutations', () => {
    it('creates a linked worktree and prepares its parking branch', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        const addedPath = join(repository.folderPath, 'added');

        try {
            await service.startProject(project);
            await service.add(project, addedPath);

            const addedRecord = service.getRecords(project).find((record) => record.path === addedPath);
            expect(addedRecord).toBeDefined();
            expect(await runGit(addedPath, ['branch', '--show-current'])).toBe(addedRecord.parkingBranch);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('removes a clean checkout without deleting its branch', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            await service.remove(project, repository.linkedPath);

            expect(service.getRecords(project)).toEqual([]);
            expect(await runGit(repository.primaryPath, ['branch', '--list', 'feature'])).toBe('feature');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('rejects adding a folder that already holds files, leaving Git untouched', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        const occupiedPath = join(repository.folderPath, 'occupied');
        await mkdir(occupiedPath);
        await writeFile(join(occupiedPath, 'existing.txt'), 'existing\n');

        try {
            await service.startProject(project);

            await expect(service.add(project, occupiedPath)).rejects.toThrow(/Linked worktree folder is not empty/u);
            expect(await listWorktreePaths(repository.primaryPath)).not.toContain(occupiedPath);
            expect(await readdir(occupiedPath)).toEqual(['existing.txt']);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('completes discard when failed clean leaves no tracked or untracked changes', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const cleanError = new Error('git clean could not remove ignored residue');
        const mockedRunGit = createFailedCleanGitRunner(cleanError, '');
        const service = createService({ runGit: mockedRunGit });

        try {
            await service.startProject(project);
            const refreshAfterMutation = vi.spyOn(service, 'refreshAfterMutation');

            await expect(service.discard(project, 'feature')).resolves.toBeUndefined();

            const cleanCallIndex = mockedRunGit.mock.calls.findIndex(([, argumentsValue]) => argumentsValue[0] === 'clean');
            expect(mockedRunGit.mock.calls[cleanCallIndex + 1]).toEqual([repository.linkedPath, ['status', '--porcelain']]);
            expect(refreshAfterMutation).toHaveBeenCalledOnce();
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('rethrows failed clean when tracked or untracked changes remain', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const cleanError = new Error('git clean failed');
        const mockedRunGit = createFailedCleanGitRunner(cleanError, '?? remaining.txt');
        const service = createService({ runGit: mockedRunGit });

        try {
            await service.startProject(project);
            const refreshAfterMutation = vi.spyOn(service, 'refreshAfterMutation');

            await expect(service.discard(project, 'feature')).rejects.toBe(cleanError);

            const cleanCallIndex = mockedRunGit.mock.calls.findIndex(([, argumentsValue]) => argumentsValue[0] === 'clean');
            expect(mockedRunGit.mock.calls[cleanCallIndex + 1]).toEqual([repository.linkedPath, ['status', '--porcelain']]);
            expect(refreshAfterMutation).not.toHaveBeenCalled();
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

describe('WorktreeService detached linked worktree guards', () => {
    it.each(['rebase-merge', 'rebase-apply'])('rejects preparation during active %s state without changing the checkout', async (stateName) => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            const record = service.getRecords(project)[0];
            const originalHead = await runGit(repository.linkedPath, ['rev-parse', 'HEAD']);
            await writeFile(join(repository.linkedPath, 'keep.txt'), 'keep\n');
            await runGit(repository.linkedPath, ['checkout', '--detach']);
            const statePath = await runGit(repository.linkedPath, ['rev-parse', '--path-format=absolute', '--git-path', stateName]);
            await mkdir(statePath);
            vi.spyOn(service, 'resolveBranch').mockResolvedValue({ index: 1, record });
            const runGitSpy = vi.spyOn(service, 'runGit');

            await expect(service.prepare(project, 'feature', 'prepared-branch')).rejects.toMatchObject({
                code: ACTIVE_REBASE_LINKED_WORKTREE_ERROR,
                message: `Linked worktree is currently being rebased: ${repository.linkedPath}. Finish or abort the rebase, then retry.`,
            });

            expect(await runGit(repository.linkedPath, ['branch', '--show-current'])).toBe('');
            expect(await runGit(repository.linkedPath, ['rev-parse', 'HEAD'])).toBe(originalHead);
            expect(await readFile(join(repository.linkedPath, 'keep.txt'), 'utf8')).toBe('keep\n');
            await expect(stat(statePath)).resolves.toMatchObject({});
            expect(runGitSpy.mock.calls.some(([, argumentsValue]) => argumentsValue[0] === 'switch')).toBe(false);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('keeps a genuinely detached checkout as an uncoded preparation error', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            const record = service.getRecords(project)[0];
            await runGit(repository.linkedPath, ['checkout', '--detach']);
            vi.spyOn(service, 'resolveBranch').mockResolvedValue({ index: 1, record });

            const preparation = service.prepare(project, 'feature', 'prepared-branch');
            await expect(preparation).rejects.toThrow(`Linked worktree has detached HEAD: ${repository.linkedPath}`);
            await expect(preparation).rejects.not.toHaveProperty('code');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

async function listWorktreePaths(primaryPath) {
    const output = await runGit(primaryPath, ['worktree', 'list', '--porcelain']);

    return parseWorktreeList(output).map((worktree) => resolve(worktree.path));
}

async function folderExists(folderPath) {
    try {
        return (await stat(folderPath)).isDirectory();
    } catch {
        return false;
    }
}

describe('WorktreeService removal modes', () => {
    it('force-removes a dirty checkout and deletes its folder in folder mode', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        await writeFile(join(repository.linkedPath, 'untracked.txt'), 'agent output\n');
        await writeFile(join(repository.linkedPath, 'base.txt'), 'modified\n');

        try {
            await service.startProject(project);
            await service.remove(project, repository.linkedPath, 'folder');

            expect(service.getRecords(project)).toEqual([]);
            expect(await listWorktreePaths(repository.primaryPath)).not.toContain(repository.linkedPath);
            expect(await folderExists(repository.linkedPath)).toBe(false);
            expect(await runGit(repository.primaryPath, ['branch', '--list', 'feature'])).toBe('feature');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('leaves an empty folder behind in files mode', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        await writeFile(join(repository.linkedPath, 'untracked.txt'), 'agent output\n');

        try {
            await service.startProject(project);
            await service.remove(project, repository.linkedPath, 'files');

            expect(await listWorktreePaths(repository.primaryPath)).not.toContain(repository.linkedPath);
            expect(await folderExists(repository.linkedPath)).toBe(true);
            expect(await readdir(repository.linkedPath)).toEqual([]);
            expect(await runGit(repository.primaryPath, ['branch', '--list', 'feature'])).toBe('feature');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('keeps folder and files in unregister mode and leaves no dangling .git link', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        await writeFile(join(repository.linkedPath, 'untracked.txt'), 'agent output\n');

        try {
            await service.startProject(project);
            await service.remove(project, repository.linkedPath, 'unregister');

            expect(await listWorktreePaths(repository.primaryPath)).not.toContain(repository.linkedPath);
            expect((await readdir(repository.linkedPath)).sort()).toEqual(['base.txt', 'untracked.txt']);
            expect(await folderExists(join(repository.linkedPath, '.git'))).toBe(false);
            await expect(stat(join(repository.linkedPath, '.git'))).rejects.toThrow();
            expect(await runGit(repository.primaryPath, ['branch', '--list', 'feature'])).toBe('feature');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('prunes the stale registration of a worktree folder that is gone from disk', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            await rm(repository.linkedPath, { force: true, recursive: true });
            await service.refreshLocal();

            const [record] = service.getRecords(project);
            expect(record).toMatchObject({ parkingBranch: null, path: repository.linkedPath, valid: false });

            await service.remove(project, repository.linkedPath, 'folder');
            expect(service.getRecords(project)).toEqual([]);
            expect(await listWorktreePaths(repository.primaryPath)).not.toContain(repository.linkedPath);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

describe('WorktreeService record reading', () => {
    it('keeps healthy records when another worktree folder is missing', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        const healthyPath = join(repository.folderPath, 'healthy');

        try {
            await service.startProject(project);
            await service.add(project, healthyPath);
            await rm(repository.linkedPath, { force: true, recursive: true });
            await service.refreshLocal();

            const records = service.getRecords(project);
            const broken = records.find(({ path: recordPath }) => recordPath === repository.linkedPath);
            const healthy = records.find(({ path: recordPath }) => recordPath === healthyPath);
            expect(records).toHaveLength(2);
            expect(broken).toMatchObject({ parkingBranch: null, valid: false });
            expect(broken.error).toMatch(/prunable/u);
            expect(healthy).toMatchObject({ error: null, valid: true });
            expect(healthy.parkingBranch).toMatch(/^md2\/parking\//u);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

async function commitConflictingChanges(repository) {
    await writeFile(join(repository.linkedPath, 'base.txt'), 'linked\n');
    await runGit(repository.linkedPath, ['add', 'base.txt']);
    await runGit(repository.linkedPath, ['commit', '-m', 'Linked conflict']);
    await writeFile(join(repository.primaryPath, 'base.txt'), 'primary\n');
}

describe('WorktreeService merge conflict lifecycle', () => {
    it('completes when agent already continued explicit rebase', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ mergeConflicts: true });

        try {
            await service.startProject(project);
            await commitConflictingChanges(repository);
            await runGit(repository.primaryPath, ['add', 'base.txt']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Primary conflict']);
            await service.refreshLocal();

            const outcome = await service.rebase(project, 'feature');
            expect(outcome).toMatchObject({ status: 'conflict', session: { conflictedPaths: ['base.txt'], operation: 'rebase', phase: 'rebase' } });
            await expect(service.push(project, 'feature')).rejects.toThrow('active merge conflict session');

            await writeFile(join(repository.linkedPath, 'base.txt'), 'resolved\n');
            await service.mergeConflictService.markResolved({ path: 'base.txt', sessionId: outcome.session.id });
            await runGit(repository.linkedPath, ['-c', 'core.editor=true', 'rebase', '--continue']);
            await service.mergeConflictService.rescan({ sessionId: outcome.session.id });
            const completed = await service.continueConflict({ sessionId: outcome.session.id });

            expect(completed).toEqual({ status: 'completed' });
            expect(service.mergeConflictService.getSnapshot()).toBeNull();
            expect(await runGit(repository.linkedPath, ['status', '--porcelain'])).toBe('');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('pauses preliminary integration rebase and abort restores both worktrees to checkpoints', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ mergeConflicts: true });

        try {
            await service.startProject(project);
            await commitConflictingChanges(repository);
            await runGit(repository.primaryPath, ['add', 'base.txt']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Primary conflict']);
            await service.refreshLocal();
            const linkedCheckpoint = await runGit(repository.linkedPath, ['rev-parse', 'HEAD']);

            const outcome = await service.integrate(project, 'feature', { cardInternalId: 'card-1', deleteBranch: true, projectFolder: 'design' });
            expect(outcome).toMatchObject({ status: 'conflict', session: { conflictedPaths: ['base.txt'], operation: 'integrate', phase: 'rebase' } });
            const primaryCheckpoint = service.mergeConflictService.getInternalSession().checkpointCommit;

            await service.abortConflict({ sessionId: outcome.session.id });

            expect(service.mergeConflictService.getSnapshot()).toBeNull();
            expect(await runGit(repository.primaryPath, ['rev-parse', 'HEAD'])).toBe(primaryCheckpoint);
            expect(await runGit(repository.linkedPath, ['rev-parse', 'HEAD'])).toBe(linkedCheckpoint);
            expect(await runGit(repository.primaryPath, ['status', '--porcelain'])).toBe('');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('restores checkpoints when agent completed rebase before abort', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ mergeConflicts: true });

        try {
            await service.startProject(project);
            await commitConflictingChanges(repository);
            await runGit(repository.primaryPath, ['add', 'base.txt']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Primary conflict']);
            await service.refreshLocal();
            const linkedCheckpoint = await runGit(repository.linkedPath, ['rev-parse', 'HEAD']);
            const outcome = await service.integrate(project, 'feature', { cardInternalId: 'card-1', projectFolder: 'design' });
            const primaryCheckpoint = service.mergeConflictService.getInternalSession().checkpointCommit;
            await writeFile(join(repository.linkedPath, 'base.txt'), 'resolved\n');
            await service.mergeConflictService.markResolved({ path: 'base.txt', sessionId: outcome.session.id });
            await runGit(repository.linkedPath, ['-c', 'core.editor=true', 'rebase', '--continue']);
            await runGit(repository.primaryPath, ['merge', '--no-ff', '-m', 'Agent integration', 'feature']);
            const rescanned = await service.mergeConflictService.rescan({ sessionId: outcome.session.id });

            expect(rescanned).toMatchObject({ conflictedPaths: [], phase: 'rebase' });
            await service.abortConflict({ sessionId: outcome.session.id });

            expect(service.mergeConflictService.getSnapshot()).toBeNull();
            expect(await runGit(repository.primaryPath, ['rev-parse', 'HEAD'])).toBe(primaryCheckpoint);
            expect(await runGit(repository.linkedPath, ['rev-parse', 'HEAD'])).toBe(linkedCheckpoint);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('keeps agent-continued integration durable until controlled finalization succeeds', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ mergeConflicts: true });

        try {
            await service.startProject(project);
            await commitConflictingChanges(repository);
            await runGit(repository.primaryPath, ['add', 'base.txt']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Primary conflict']);
            await service.refreshLocal();
            const outcome = await service.integrate(project, 'feature', { cardInternalId: 'card-1', projectFolder: 'design' });
            await writeFile(join(outcome.session.repositoryRoot, 'base.txt'), 'resolved\n');
            await service.mergeConflictService.markResolved({ path: 'base.txt', sessionId: outcome.session.id });
            await runGit(repository.linkedPath, ['-c', 'core.editor=true', 'rebase', '--continue']);
            const rescanned = await service.mergeConflictService.rescan({ sessionId: outcome.session.id });

            expect(rescanned).toMatchObject({ conflictedPaths: [], phase: 'rebase' });
            const completed = await service.continueConflict({ sessionId: outcome.session.id });

            expect(completed).toMatchObject({ branch: 'main', status: 'completed', session: { phase: 'finalize' } });
            expect(service.mergeConflictService.getSnapshot()).toMatchObject({ phase: 'finalize' });
            service.completeConflict({ sessionId: outcome.session.id });
            expect(service.mergeConflictService.getSnapshot()).toBeNull();
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('accepts integration already completed by agent and retains finalization metadata', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ mergeConflicts: true });

        try {
            await service.startProject(project);
            await commitConflictingChanges(repository);
            await runGit(repository.primaryPath, ['add', 'base.txt']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Primary conflict']);
            await service.refreshLocal();
            const outcome = await service.integrate(project, 'feature', { cardInternalId: 'card-1', projectFolder: 'design' });
            await writeFile(join(repository.linkedPath, 'base.txt'), 'resolved\n');
            await service.mergeConflictService.markResolved({ path: 'base.txt', sessionId: outcome.session.id });
            await runGit(repository.linkedPath, ['-c', 'core.editor=true', 'rebase', '--continue']);
            await runGit(repository.primaryPath, ['merge', '--no-ff', '-m', 'Agent integration', 'feature']);
            const agentCommit = await runGit(repository.primaryPath, ['rev-parse', 'HEAD']);
            await service.mergeConflictService.rescan({ sessionId: outcome.session.id });

            const completed = await service.continueConflict({ sessionId: outcome.session.id });

            expect(completed).toMatchObject({ branch: 'main', commit: agentCommit, status: 'completed', session: { phase: 'finalize' } });
            expect(service.mergeConflictService.getSnapshot()).toMatchObject({ phase: 'finalize' });
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('commits an already-resolved squash conflict without rerunning the squash merge', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ mergeConflicts: true });

        try {
            await service.startProject(project);
            await commitConflictingChanges(repository);
            await runGit(repository.primaryPath, ['add', 'base.txt']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Primary conflict']);
            await service.refreshLocal();
            const checkpointCommit = await runGit(repository.primaryPath, ['rev-parse', 'HEAD']);
            const worktreeCheckpointCommit = await runGit(repository.linkedPath, ['rev-parse', 'HEAD']);
            await expect(runGit(repository.primaryPath, ['merge', '--squash', 'feature'])).rejects.toThrow();
            const session = await service.mergeConflictService.create({
                checkpointCommit,
                metadata: {},
                operation: 'integrate',
                phase: 'squash',
                projectBranch: project.branch,
                projectId: project.id,
                projectRoot: project.rootPath,
                repositoryRoot: project.rootPath,
                worktree: 1,
                worktreeBranch: 'feature',
                worktreeCheckpointCommit,
                worktreeRoot: repository.linkedPath,
            });
            await writeFile(join(repository.primaryPath, 'base.txt'), 'resolved\n');
            await service.mergeConflictService.markResolved({ path: 'base.txt', sessionId: session.id });

            const completed = await service.continueConflict({ sessionId: session.id });

            expect(completed).toMatchObject({ branch: 'main', status: 'completed', session: { phase: 'finalize' } });
            expect(await runGit(repository.primaryPath, ['show', 'HEAD:base.txt'])).toBe('resolved');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

function createEmptyIntegrationHarness(baseBehind) {
    const project = { branch: 'main', rootPath: resolve('primary') };
    const record = { branch: 'feature', path: resolve('linked'), status: { baseAhead: 1, baseBehind, dirty: false }, valid: true };
    const session = { operation: 'integrate', phase: 'squash', projectBranch: project.branch, projectRoot: project.rootPath, repositoryRoot: project.rootPath };
    const mergeConflictService = {
        assertMutationAllowed: vi.fn(),
        listConflictedPaths: vi.fn(async () => []),
        requireSession: vi.fn(() => session),
    };
    const service = new WorktreeService({ mergeConflictService, runGit: vi.fn(async () => '') });
    service.project = project;
    service.records = [record];
    service.enqueueScopedMutation = vi.fn(async (_roots, operation) => operation());
    service.requireRepositoryMatch = vi.fn();
    service.readPrimaryChanges = vi.fn(async () => []);
    service.revalidateRecord = vi.fn()
        .mockResolvedValueOnce(record)
        .mockResolvedValue({ ...record, status: { ...record.status, baseAhead: 0, baseBehind: 0 } });
    service.refreshAfterMutation = vi.fn();
    service.synchronizeRecord = vi.fn();

    return { project, record, service };
}

describe('WorktreeService integration synchronization', () => {
    it('refreshes without merging when rebase removes all outgoing commits', async () => {
        const { project, record, service } = createEmptyIntegrationHarness(1);

        await expect(service.integrate(project, record.branch)).resolves.toEqual({ status: 'noChanges' });
        expect(service.executeGit).toHaveBeenCalledWith(record.path, ['rebase', 'main']);
        expect(service.executeGit).not.toHaveBeenCalledWith(project.rootPath, ['merge', '--squash', record.branch]);
        expect(service.refreshAfterMutation).toHaveBeenCalledOnce();
        expect(service.synchronizeRecord).not.toHaveBeenCalled();
    });

    it('leaves both branches intact when outgoing commits cancel each other out', async () => {
        const { project, record, service } = createEmptyIntegrationHarness(0);

        await expect(service.integrate(project, record.branch)).resolves.toEqual({ status: 'noChanges' });
        expect(service.executeGit).toHaveBeenCalledWith(project.rootPath, ['merge', '--squash', record.branch]);
        expect(service.executeGit).toHaveBeenLastCalledWith(project.rootPath, ['diff', '--cached', '--name-only']);
        expect(service.refreshAfterMutation).toHaveBeenCalledOnce();
        expect(service.synchronizeRecord).not.toHaveBeenCalled();
    });

    it('returns no changes when resolving a squash conflict leaves nothing staged', async () => {
        const { project, record, service } = createEmptyIntegrationHarness(0);
        service.requireConflictCheckout = vi.fn();
        service.resolveConflictWorktree = vi.fn(async () => record);

        await expect(service.continueConflict({ sessionId: 'session-1' })).resolves.toEqual({ status: 'noChanges' });
        expect(service.executeGit).toHaveBeenLastCalledWith(project.rootPath, ['diff', '--cached', '--name-only']);
        expect(service.refreshAfterMutation).toHaveBeenCalledOnce();
        expect(service.synchronizeRecord).not.toHaveBeenCalled();
    });

    it('reports later primary changes without creating a checkpoint commit', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            await commitLinkedChange(repository.linkedPath);
            await writeFile(join(repository.primaryPath, 'later.txt'), 'later\n');
            const previousCommit = await runGit(repository.primaryPath, ['rev-parse', 'HEAD']);

            const outcome = await service.integrate(project, 'feature');

            expect(outcome).toEqual({
                changes: [{ path: 'later.txt', tracked: false, onDisk: true, kind: 'untracked' }],
                status: 'dirtyPrimary',
            });
            expect(await runGit(repository.primaryPath, ['rev-parse', 'HEAD'])).toBe(previousCommit);
            expect(await runGit(repository.primaryPath, ['status', '--porcelain'])).toContain('later.txt');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('moves linked branch to squash commit before publishing integration state', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        const states = [];
        service.subscribe((state) => states.push(state));

        try {
            await service.startProject(project);
            await commitLinkedChange(repository.linkedPath);
            await service.refreshLocal();
            const readAllRecords = vi.spyOn(service, 'readWorktreeRecords');
            const revalidateRecord = vi.spyOn(service, 'revalidateRecord');

            const integration = await service.integrate(project, 'feature');
            const linkedCommit = await runGit(repository.linkedPath, ['rev-parse', 'HEAD']);
            const linkedBranch = await runGit(repository.linkedPath, ['branch', '--show-current']);
            const finalRecord = states.at(-1).records[0];

            expect(linkedBranch).toBe('feature');
            expect(linkedCommit).toBe(integration.commit);
            expect(finalRecord.branch).toBe('feature');
            expect(finalRecord.status.baseAhead).toBe(0);
            expect(finalRecord.status.baseBehind).toBe(0);
            expect(readAllRecords).toHaveBeenCalledOnce();
            expect(revalidateRecord).toHaveBeenCalledOnce();
            await expect(service.integrate(project, 'feature')).resolves.toEqual({ status: 'noChanges' });
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('moves linked branch to project head and republishes after later activity commit', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();
        const states = [];
        service.subscribe((state) => states.push(state));

        try {
            await service.startProject(project);
            await commitLinkedChange(repository.linkedPath);
            await service.refreshLocal();
            await service.integrate(project, 'feature');
            await writeFile(join(repository.primaryPath, 'activity.json'), '{}\n');
            await runGit(repository.primaryPath, ['add', 'activity.json']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Record activity']);

            await service.synchronize(project, 'feature');

            const projectCommit = await runGit(repository.primaryPath, ['rev-parse', 'HEAD']);
            const linkedCommit = await runGit(repository.linkedPath, ['rev-parse', 'HEAD']);
            const finalRecord = states.at(-1).records[0];
            expect(linkedCommit).toBe(projectCommit);
            expect(finalRecord.status.baseAhead).toBe(0);
            expect(finalRecord.status.baseBehind).toBe(0);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('preserves linked branch when later synchronization finds uncommitted changes', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            await commitLinkedChange(repository.linkedPath);
            await service.refreshLocal();
            await service.integrate(project, 'feature');
            await writeFile(join(repository.primaryPath, 'activity.json'), '{}\n');
            await runGit(repository.primaryPath, ['add', 'activity.json']);
            await runGit(repository.primaryPath, ['commit', '-m', 'Record activity']);
            await writeFile(join(repository.linkedPath, 'uncommitted.txt'), 'keep\n');

            await expect(service.synchronize(project, 'feature')).rejects.toThrow('Linked worktree has uncommitted changes');

            expect(await runGit(repository.linkedPath, ['branch', '--show-current'])).toBe('feature');
            expect(await runGit(repository.linkedPath, ['status', '--porcelain'])).toContain('uncommitted.txt');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

describe('WorktreeService local branch deletion', () => {
    it('force-deletes a valid local branch after its worktree is parked', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            const readAllRecords = vi.spyOn(service, 'readWorktreeRecords');
            await service.park(project, 'feature');
            await service.deleteBranch(project, 'feature');

            expect(await runGit(repository.primaryPath, ['branch', '--list', 'feature'])).toBe('');
            expect(readAllRecords).not.toHaveBeenCalled();
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('rejects project, parking, and checked-out branches', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);
            const parkingBranch = service.getRecords(project)[0].parkingBranch;

            await expect(service.deleteBranch(project, 'main')).rejects.toThrow('Project branch cannot be deleted');
            await expect(service.deleteBranch(project, parkingBranch)).rejects.toThrow('Parking branch cannot be deleted');
            await expect(service.deleteBranch(project, 'feature')).rejects.toThrow('Branch is checked out by a worktree');
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('rejects invalid and missing local branch names', async () => {
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService();

        try {
            await service.startProject(project);

            await expect(service.deleteBranch(project, 'bad name')).rejects.toThrow();
            await expect(service.deleteBranch(project, 'missing')).rejects.toThrow();
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});

describe('WorktreeService selected record validation', () => {
    async function createSelectedRecordHarness(options = {}) {
        const folderPath = await realpath(await mkdtemp(join(tmpdir(), 'md2-selected-record-')));
        const primaryPath = join(folderPath, 'primary');
        const selectedPath = join(folderPath, 'selected');
        const otherPath = join(folderPath, 'other');
        await mkdir(primaryPath);
        await mkdir(selectedPath);
        const project = { branch: 'main', id: primaryPath, rootPath: primaryPath };
        const gitCommonDirectory = options.foreignRepository ? '.' : primaryPath;
        const runGit = vi.fn(async (rootPath, argumentsValue) => {
            const [command, option] = argumentsValue;
            if (command === 'rev-parse' && option === '--git-common-dir') return rootPath === primaryPath ? primaryPath : gitCommonDirectory;
            if (command === 'branch') return `${options.actualBranch ?? 'selected'}\n`;
            if (command === 'status') return '';
            if (command === 'rev-list') return '0\t0';
            if (command === 'for-each-ref') return '';
            throw new Error(`Unexpected mocked Git command: ${argumentsValue.join(' ')}`);
        });
        const service = new WorktreeService({ clearTimeout: () => {}, runGit, setTimeout: () => 1 });
        service.project = project;
        const status = { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false };
        service.records = [
            { branch: 'other', error: null, parkingBranch: null, path: otherPath, status, valid: true },
            { branch: 'selected', error: null, parkingBranch: null, path: selectedPath, status, valid: true },
        ];
        const cleanup = () => rm(folderPath, { force: true, recursive: true });

        return { cleanup, project, runGit, selectedPath, service };
    }

    it('validates only the selected checkout without listing worktrees', async () => {
        const test = await createSelectedRecordHarness();
        try {
            const record = await test.service.requireSelectedRecord(test.project, 'selected');

            expect(record).toMatchObject({ branch: 'selected', path: test.selectedPath });
            const inspectedRoots = new Set(test.runGit.mock.calls.map(([rootPath]) => rootPath));
            expect(inspectedRoots).toEqual(new Set([test.project.rootPath, test.selectedPath]));
            expect(test.runGit.mock.calls.some(([, argumentsValue]) => argumentsValue[0] === 'worktree')).toBe(false);
        } finally {
            await test.cleanup();
        }
    });

    it('rejects a branch without an existing record', async () => {
        const test = await createSelectedRecordHarness();
        try {
            await expect(test.service.requireSelectedRecord(test.project, 'missing')).rejects.toThrow('Assigned worktree branch "missing" is unavailable');
            expect(test.runGit).not.toHaveBeenCalled();
        } finally {
            await test.cleanup();
        }
    });

    it('rejects a checkout of another repository', async () => {
        const test = await createSelectedRecordHarness({ foreignRepository: true });
        try {
            await expect(test.service.requireSelectedRecord(test.project, 'selected')).rejects.toThrow('belongs to another repository');
        } finally {
            await test.cleanup();
        }
    });

    it('rejects a checkout whose branch changed', async () => {
        const test = await createSelectedRecordHarness({ actualBranch: 'external' });
        try {
            await expect(test.service.requireSelectedRecord(test.project, 'selected')).rejects.toThrow('Assigned worktree branch changed to external, expected selected');
        } finally {
            await test.cleanup();
        }
    });

    it('rejects a checkout owned by another sequence', async () => {
        const test = await createSelectedRecordHarness();
        const release = checkoutOwnershipService.acquire(test.selectedPath, 'other-sequence', true);
        try {
            await expect(test.service.requireSelectedRecord(test.project, 'selected')).rejects.toThrow('Checkout is owned by a sequence');
        } finally {
            release();
            await test.cleanup();
        }
    });
});

async function createFocusedMutationHarness(options = {}) {
    const repository = await createRepository();
    const { folderPath, primaryPath } = repository;
    const selectedPath = repository.linkedPath;
    const unrelatedPath = join(folderPath, 'unrelated');
    await runGit(primaryPath, ['worktree', 'add', '-b', 'unrelated', unrelatedPath, 'main']);
    const project = { branch: 'main', id: primaryPath, rootPath: primaryPath };
    const status = { ahead: 0, baseAhead: 0, baseBehind: 0, behind: 0, dirty: false, hasUpstream: false };
    const selected = { branch: 'selected', error: null, parkingBranch: null, path: selectedPath, status, valid: true };
    const unrelated = { branch: 'unrelated', error: null, parkingBranch: null, path: unrelatedPath, status, valid: true };
    let primaryCommitted = false;
    const runGitMock = vi.fn(async (rootPath, argumentsValue) => {
        const [command, option] = argumentsValue;
        if (command === 'rev-parse' && option === '--git-common-dir') return primaryPath;
        if (command === 'rev-parse' && option === '--git-dir') return `.git/worktrees/${rootPath === selectedPath ? 'selected' : 'unrelated'}`;
        if (command === 'rev-parse' && option === 'HEAD') return 'selected-head';
        if (command === 'branch' && option === '--show-current') return `${rootPath === primaryPath ? 'main' : 'selected'}\n`;
        if (command === 'status') {
            if (rootPath === primaryPath) return options.primaryDirty && !primaryCommitted ? ' M primary.txt' : '';
            if (rootPath === selectedPath) return options.selectedDirty ? ' M selected.txt' : '';
            return '';
        }
        if (command === 'rev-list') return '0\t0';
        if (command === 'for-each-ref') return '';
        if (command === 'check-ref-format') return '';
        if (command === 'show-ref') {
            if (options.branchExists) return '';
            const error = new Error('Missing branch');
            error.code = 1;
            throw error;
        }
        if (command === 'switch') return '';
        if (command === 'add') return '';
        if (command === 'commit') {
            primaryCommitted = true;
            return '';
        }
        if (command === 'rebase') {
            if (options.rebaseConflict) throw new Error('Rebase conflict');
            return '';
        }
        if (command === 'worktree' && option === 'list') {
            const selectedBranch = options.preparedBranch ?? 'selected';
            return [
                `worktree ${primaryPath}`, 'HEAD primary-head', 'branch refs/heads/main', '',
                `worktree ${selectedPath}`, 'HEAD selected-head', `branch refs/heads/${selectedBranch}`, '',
                `worktree ${unrelatedPath}`, 'HEAD unrelated-head', 'branch refs/heads/unrelated', '',
            ].join('\n');
        }
        throw new Error(`Unexpected mocked Git command: ${argumentsValue.join(' ')}`);
    });
    const service = new WorktreeService({ clearTimeout: () => {}, runGit: runGitMock, setTimeout: () => 1 });
    service.project = project;
    service.records = [selected, unrelated];

    return {
        cleanup: () => rm(folderPath, { force: true, recursive: true }),
        primaryPath,
        project,
        runGit: runGitMock,
        selectedPath,
        service,
        unrelatedPath,
    };
}

describe('WorktreeService focused assignment and update commands', () => {
    it.each([
        { branchExists: true, expectedSwitch: ['switch', 'card-branch'], label: 'existing' },
        { branchExists: false, expectedSwitch: ['switch', '-c', 'card-branch', 'main'], label: 'new' },
    ])('prepares an $label card branch without inspecting unrelated worktrees', async ({ branchExists, expectedSwitch }) => {
        const test = await createFocusedMutationHarness({ branchExists, preparedBranch: 'card-branch' });
        try {
            await test.service.prepare(test.project, 'selected', 'card-branch');

            expect(test.runGit).toHaveBeenCalledWith(test.selectedPath, expectedSwitch);
            expect(test.runGit.mock.calls.some(([rootPath]) => rootPath === test.unrelatedPath)).toBe(false);
            expect(test.runGit.mock.calls.filter(([, argumentsValue]) => argumentsValue[0] === 'worktree')).toHaveLength(1);
        } finally {
            await test.cleanup();
        }
    });

    it('rejects dirty selected worktree after one validation and before assignment mutation', async () => {
        const test = await createFocusedMutationHarness({ selectedDirty: true });
        try {
            await expect(test.service.prepare(test.project, 'selected', 'card-branch')).rejects.toThrow('uncommitted changes');

            expect(test.runGit.mock.calls.filter(([, argumentsValue]) => argumentsValue[0] === 'status')).toHaveLength(1);
            expect(test.runGit.mock.calls.some(([, argumentsValue]) => argumentsValue[0] === 'switch')).toBe(false);
            expect(test.runGit.mock.calls.some(([rootPath]) => rootPath === test.unrelatedPath)).toBe(false);
        } finally {
            await test.cleanup();
        }
    });

    it('rebases and refreshes only selected worktree when primary HEAD stays unchanged', async () => {
        const test = await createFocusedMutationHarness();
        try {
            await expect(test.service.rebase(test.project, 'selected')).resolves.toEqual({ status: 'completed' });

            expect(test.runGit).toHaveBeenCalledWith(test.selectedPath, ['rebase', 'main']);
            expect(test.runGit.mock.calls.some(([rootPath]) => rootPath === test.unrelatedPath)).toBe(false);
            expect(test.runGit.mock.calls.some(([, argumentsValue]) => argumentsValue[0] === 'add')).toBe(false);
        } finally {
            await test.cleanup();
        }
    });

    it('checkpoints dirty primary HEAD and refreshes every worktree comparison status', async () => {
        const test = await createFocusedMutationHarness({ primaryDirty: true });
        try {
            await expect(test.service.rebase(test.project, 'selected')).resolves.toEqual({ status: 'completed' });

            expect(test.runGit).toHaveBeenCalledWith(test.primaryPath, ['add', '-A']);
            expect(test.runGit).toHaveBeenCalledWith(test.primaryPath, ['commit', '-m', 'Save project changes before worktree synchronization']);
            expect(test.runGit.mock.calls.some(([rootPath]) => rootPath === test.unrelatedPath)).toBe(true);
        } finally {
            await test.cleanup();
        }
    });

    it('publishes selected conflict state without inspecting unrelated worktrees', async () => {
        const test = await createFocusedMutationHarness({ rebaseConflict: true });
        const session = { id: 'conflict-session' };
        vi.spyOn(test.service, 'createConflictSession').mockResolvedValue(session);
        try {
            await expect(test.service.rebase(test.project, 'selected')).resolves.toEqual({ session, status: 'conflict' });

            expect(test.runGit.mock.calls.some(([rootPath]) => rootPath === test.unrelatedPath)).toBe(false);
            expect(test.runGit.mock.calls.filter(([, argumentsValue]) => argumentsValue[0] === 'rebase')).toHaveLength(1);
        } finally {
            await test.cleanup();
        }
    });
});

async function withPrimaryRepository(options, run) {
    const repository = await createRepository();
    const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
    const service = createService(options);
    try {
        await service.startProject(project);
        await run({ project, repository, service });
    } finally {
        service.stopProject();
        await rm(repository.folderPath, { force: true, recursive: true });
    }
}

async function prepareMixedPrimaryChanges({ primaryPath }) {
    await writeFile(join(primaryPath, 'gone.txt'), 'gone\n');
    await writeFile(join(primaryPath, 'old name.txt'), 'renamed\n');
    await runGit(primaryPath, ['add', 'gone.txt', 'old name.txt']);
    await runGit(primaryPath, ['commit', '-m', 'Add files']);
    await writeFile(join(primaryPath, 'base.txt'), 'changed\n');
    await rm(join(primaryPath, 'gone.txt'));
    await runGit(primaryPath, ['mv', 'old name.txt', 'new name.txt']);
    await mkdir(join(primaryPath, 'folder', 'nested'), { recursive: true });
    await writeFile(join(primaryPath, 'folder', 'nested', 'one.txt'), 'one\n');
    await writeFile(join(primaryPath, 'folder', 'two.txt'), 'two\n');
}

async function expectMixedPrimaryChanges({ project, repository, service }) {
    await prepareMixedPrimaryChanges(repository);

    const changes = await service.readPrimaryChanges(project);

    expect(changes).toEqual(expect.arrayContaining([
        { path: 'base.txt', tracked: true, onDisk: true, kind: 'modified' },
        { path: 'gone.txt', tracked: true, onDisk: false, kind: 'deleted' },
        { path: 'new name.txt', originalPath: 'old name.txt', tracked: true, onDisk: true, kind: 'renamed' },
        { path: 'folder/nested/one.txt', tracked: false, onDisk: true, kind: 'untracked' },
        { path: 'folder/two.txt', tracked: false, onDisk: true, kind: 'untracked' },
    ]));
    expect(changes).toHaveLength(5);
}

async function expectListedPathsCommitted({ project, repository, service }) {
    await writeFile(join(repository.primaryPath, 'base.txt'), 'changed\n');
    await writeFile(join(repository.primaryPath, 'listed.txt'), 'listed\n');
    await writeFile(join(repository.primaryPath, 'unlisted.txt'), 'unlisted\n');

    await service.commitReviewedPrimaryChanges(project, ['base.txt', 'listed.txt'], ' Save review ');

    expect(await runGit(repository.primaryPath, ['log', '-1', '--format=%s'])).toBe('Save review');
    expect(await runGit(repository.primaryPath, ['show', '--name-only', '--format=', 'HEAD'])).toBe('base.txt\nlisted.txt');
    expect(await service.readPrimaryChanges(project)).toEqual([
        { path: 'unlisted.txt', tracked: false, onDisk: true, kind: 'untracked' },
    ]);
}

async function expectUnknownCommitPathRejected({ project, repository, service }) {
    await writeFile(join(repository.primaryPath, 'listed.txt'), 'listed\n');
    const previousCommit = await runGit(repository.primaryPath, ['rev-parse', 'HEAD']);

    await expect(service.commitReviewedPrimaryChanges(project, ['listed.txt', 'base.txt'], 'Save'))
        .rejects.toThrow('Primary worktree changed; review the file list again');
    expect(await runGit(repository.primaryPath, ['rev-parse', 'HEAD'])).toBe(previousCommit);
}

describe('WorktreeService primary change review', () => {
    it('lists modified, deleted, renamed and new-folder files per entry', async () => {
        await withPrimaryRepository({}, expectMixedPrimaryChanges);
    }, 30_000);

    it('commits only the listed paths with the reviewed message', async () => {
        await withPrimaryRepository({}, expectListedPathsCommitted);
    }, 30_000);

    it('rejects committing a path that is not a current dirty entry', async () => {
        await withPrimaryRepository({}, expectUnknownCommitPathRejected);
    }, 30_000);

    it('trashes a listed file and returns the refreshed list', async () => {
        const trashItem = vi.fn((filePath) => rm(filePath));
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ trashItem });

        try {
            await service.startProject(project);
            await writeFile(join(repository.primaryPath, 'base.txt'), 'changed\n');
            await writeFile(join(repository.primaryPath, 'scratch.txt'), 'scratch\n');

            const trackedChanges = await service.trashPrimaryChange(project, 'base.txt');
            const untrackedChanges = await service.trashPrimaryChange(project, 'scratch.txt');

            expect(trashItem).toHaveBeenCalledWith(join(repository.primaryPath, 'base.txt'));
            expect(trackedChanges).toEqual(expect.arrayContaining([
                { path: 'base.txt', tracked: true, onDisk: false, kind: 'deleted' },
                { path: 'scratch.txt', tracked: false, onDisk: true, kind: 'untracked' },
            ]));
            expect(trackedChanges).toHaveLength(2);
            expect(untrackedChanges).toEqual([{ path: 'base.txt', tracked: true, onDisk: false, kind: 'deleted' }]);
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);

    it('rejects trashing a path that is not a current dirty entry', async () => {
        const trashItem = vi.fn();
        const repository = await createRepository();
        const project = { branch: 'main', id: repository.primaryPath, rootPath: repository.primaryPath };
        const service = createService({ trashItem });

        try {
            await service.startProject(project);

            await expect(service.trashPrimaryChange(project, 'base.txt'))
                .rejects.toThrow('Primary worktree changed; review the file list again');
            expect(trashItem).not.toHaveBeenCalled();
        } finally {
            service.stopProject();
            await rm(repository.folderPath, { force: true, recursive: true });
        }
    }, 30_000);
});
