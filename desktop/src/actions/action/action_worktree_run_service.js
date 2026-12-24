const path = require('node:path');
const crypto = require('node:crypto');
const { checkoutOwnershipService } = require('../../git/checkout_ownership_service');
const { ActionCancellationError } = require('./action_cancellation_error');

function requireActionContext(context) {
    if (!context || typeof context !== 'object') throw new Error('Missing action context');

    return context;
}

function worktreeIndex(context) {
    if (context.worktree === undefined) return null;
    if (typeof context.worktree !== 'string' || !/^[1-9]\d*$/u.test(context.worktree)) {
        throw new Error(`Invalid worktree index: ${String(context.worktree)}`);
    }

    const index = Number.parseInt(context.worktree, 10);
    if (!Number.isSafeInteger(index)) throw new Error(`Invalid worktree index: ${context.worktree}`);

    return index;
}

class ActionWorktreeRunService {
    constructor(dependencies) {
        this.mergeConflictService = dependencies.mergeConflictService ?? null;
        this.runLockStates = new Map();
        this.releaseLockLeases = new Map();
        this.worktreeService = dependencies.worktreeService;
    }

    async execute(primaryProject, action, contextValue, runner) {
        const context = requireActionContext(contextValue);
        const resolution = await this.resolve(primaryProject, action, context);
        const result = await runner(resolution.runProject);

        return ActionWorktreeRunService.addRunMetadata(
            result,
            resolution.runProject,
            resolution.runWorktree,
        );
    }

    /** Track one card run while keeping release exclusive. */
    async runWithCardLock(primaryProject, contextValue, operation, options = {}) {
        const context = requireActionContext(contextValue);
        const cardKey = ActionWorktreeRunService.cardKey(primaryProject, context);
        // A sequence run locks its leased checkout without resolving its branch again.
        const rootPath = context.sequenceCheckoutPath ?? (context.worktreeBranch
            ? (await this.worktreeService.resolveBranch(primaryProject, context.worktreeBranch)).record.path
            : primaryProject.rootPath);
        const release = checkoutOwnershipService.acquire(rootPath, context.sequenceId ?? crypto.randomUUID(), false);
        try {
            if (cardKey === null) return await operation();

            return await this.withRunClaim(cardKey, options, operation);
        } finally {
            release();
        }
    }

    async resolve(primaryProject, action, context, { forPrompt = false } = {}) {
        if (context.kind === 'merge-conflict') {
            if (!this.mergeConflictService) throw new Error('Merge conflict action checkout is not available');
            if (typeof context.conflictSessionId !== 'string' || context.conflictSessionId.length === 0) {
                throw new Error('Merge conflict action requires active session binding');
            }
            const session = this.mergeConflictService.requireSession({ sessionId: context.conflictSessionId });
            await this.worktreeService.requireConflictCheckout(session);
            const branch = session.repositoryRoot === session.projectRoot ? session.projectBranch : session.worktreeBranch;

            return {
                runProject: { branch, id: session.repositoryRoot, rootPath: session.repositoryRoot },
                runWorktree: session.worktree,
            };
        }
        const hasWorktreeAssignment = context.worktree !== undefined || !!context.worktreeError;
        if (!hasWorktreeAssignment && !action.needsWorkTree) {
            checkoutOwnershipService.assertAvailable(primaryProject.rootPath, context.sequenceId);
            return { runProject: primaryProject, runWorktree: null };
        }
        if (context.worktreeError) throw new Error(context.worktreeError);
        if (context.kind !== 'card' && context.kind !== 'project') {
            const reason = action.needsWorkTree
                ? 'when needsWorkTree is set'
                : 'for worktree run';
            throw new Error(`Action "${action.label}" requires card or project context ${reason}`);
        }

        const index = worktreeIndex(context);
        if (index === null) throw new Error(`Action "${action.label}" requires a worktree assignment`);
        if (context.sequenceCheckoutPath) return this.resolveSequenceCheckout(primaryProject, context, index);

        // A rebase can temporarily detach HEAD. Preparing text only needs the assigned path.
        const resolution = forPrompt
            ? this.worktreeService.resolveCachedBranch(primaryProject, context.worktreeBranch)
            : await this.worktreeService.resolveBranch(primaryProject, context.worktreeBranch);
        const { record } = resolution;
        if (!forPrompt) checkoutOwnershipService.assertAvailable(record.path, context.sequenceId);

        return {
            runProject: { ...primaryProject, branch: record.branch, id: record.path, rootPath: record.path },
            runWorktree: resolution.index,
        };
    }

    /** A sequence run uses its leased checkout directly; only that checkout's current branch is checked. */
    async resolveSequenceCheckout(primaryProject, context, index) {
        const checkoutPath = context.sequenceCheckoutPath;
        checkoutOwnershipService.assertAvailable(checkoutPath, context.sequenceId);
        const branch = (await this.worktreeService.runGit(checkoutPath, ['branch', '--show-current'])).trim();
        if (branch !== context.worktreeBranch) {
            throw new Error(`Sequence checkout is on ${branch || 'detached HEAD'}, expected ${context.worktreeBranch}: ${checkoutPath}`);
        }

        return {
            runProject: { ...primaryProject, branch, id: checkoutPath, rootPath: checkoutPath },
            runWorktree: index,
        };
    }

    async withRunClaim(cardKey, options, operation) {
        const request = this.acquireRunClaim(cardKey, options);

        try {
            return await operation();
        } finally {
            this.releaseRunClaim(cardKey, request);
        }
    }

    acquireRunClaim(cardKey, options) {
        const signal = options.signal;
        if (signal?.aborted) throw new ActionCancellationError('Action cancelled');

        const state = this.runLockStates.get(cardKey) ?? { activeRuns: new Set(), releaseRequest: null };
        if (state.releaseRequest) throw new Error('Cannot start action while card release is in progress');
        const request = {};
        state.activeRuns.add(request);
        this.runLockStates.set(cardKey, state);

        return request;
    }

    acquireReleaseCardLocks(primaryProject, cardInternalIds) {
        if (!Array.isArray(cardInternalIds) || cardInternalIds.length === 0) throw new Error('Release card IDs are required');
        const cardKeys = [...new Set(cardInternalIds)]
            .map((cardInternalId) => {
                if (typeof cardInternalId !== 'string' || cardInternalId.length === 0) {
                    throw new Error('Release card internal ID is required');
                }

                return ActionWorktreeRunService.cardKey(primaryProject, { cardInternalId });
            })
            .sort();
        const busyKey = cardKeys.find((cardKey) => {
            const state = this.runLockStates.get(cardKey);

            return !!state?.releaseRequest || (state?.activeRuns.size ?? 0) > 0;
        });
        if (busyKey) throw new Error('Cannot complete release while a target card has a running action');

        const requests = cardKeys.map((cardKey) => {
            const request = {};
            this.runLockStates.set(cardKey, { activeRuns: new Set(), releaseRequest: request });

            return { cardKey, request };
        });
        const leaseId = crypto.randomUUID();
        this.releaseLockLeases.set(leaseId, requests);

        return leaseId;
    }

    releaseReleaseCardLocks(leaseId) {
        const requests = this.releaseLockLeases.get(leaseId);
        if (!requests) throw new Error('Unknown release card lock lease');
        this.releaseLockLeases.delete(leaseId);
        for (const { cardKey, request } of requests) {
            const state = this.runLockStates.get(cardKey);
            if (!state || state.releaseRequest !== request) throw new Error('Invalid release card lock');
            this.runLockStates.delete(cardKey);
        }
    }

    releaseRunClaim(cardKey, request) {
        const state = this.runLockStates.get(cardKey);
        if (!state) throw new Error('Missing action run lock state');
        if (!state.activeRuns.delete(request)) throw new Error('Invalid active action run claim');
        if (state.activeRuns.size === 0) this.runLockStates.delete(cardKey);
    }

    static cardKey(primaryProject, context) {
        if (typeof context.cardInternalId !== 'string' || context.cardInternalId.length === 0) return null;

        const repositoryKey = path.resolve(primaryProject.rootPath).toLowerCase();

        return `${repositoryKey}\0${context.cardInternalId}`;
    }

    static addRunMetadata(result, project, runWorktree) {
        return { ...result, branch: project.branch, runWorktree, repositoryRoot: project.rootPath };
    }
}

module.exports = { ActionWorktreeRunService, worktreeIndex };
