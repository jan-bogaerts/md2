const { resolveAgentExecution } = require('../actions/agent/agent_execution');
const { resolveAgentAccount, resolveAgentAccounts } = require('../actions/agent/agent_accounts.mjs');
const { findAgentProfile } = require('../actions/agent/agent_profiles.mjs');
const { selectedAgentAccountId } = require('../actions/agent/agent_selection.mjs');
const { CardStateTracker } = require('../actions/card/card_state_tracker');
const { ConversationViewEvents } = require('../actions/activity/conversation_view_events');
const { resolveProjectPaths } = require('../project/project_paths');

const INTEGRATION_ACTIVITY_LABEL = 'Integrate into project';
const WORKTREE_REMOVAL_MODES = new Set(['files', 'folder', 'unregister']);
const SEARCH_AGENT_PROMPT_PREFIX = 'Return only a single JavaScript-compatible regular expression pattern (no explanation, no surrounding text or markdown) that matches the following search request:\n\n';

function watchErrorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

function cardIntegrationTracking(request) {
    const hasCardInternalId = Object.hasOwn(request, 'cardInternalId');
    const hasProjectFolder = Object.hasOwn(request, 'projectFolder');
    if (!hasCardInternalId && !hasProjectFolder) return null;
    if (typeof request.cardInternalId !== 'string' || request.cardInternalId.length === 0) {
        throw new Error('Missing worktree integration cardInternalId');
    }
    if (typeof request.projectFolder !== 'string') throw new Error('Missing worktree integration projectFolder');

    return { cardInternalId: request.cardInternalId, projectFolder: request.projectFolder };
}

function worktreeIntegrationMetadata(request) {
    const tracking = cardIntegrationTracking(request);
    const deleteBranch = request.deleteBranch === true;
    if (request.deleteBranch !== undefined && typeof request.deleteBranch !== 'boolean') {
        throw new Error('Invalid worktree integration deleteBranch value');
    }
    if (deleteBranch && (typeof request.branchName !== 'string' || request.branchName.length === 0)) {
        throw new Error('Missing worktree integration branchName');
    }

    return { ...(tracking ?? {}), branchName: request.branchName ?? null, deleteBranch };
}

function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

function isGitPath(uncommittedProjectWrites, rootPath, repositoryPath) {
    return uncommittedProjectWrites.gitPaths(rootPath, [repositoryPath]).length > 0;
}

/** Splits one persistence request using active project-folder configuration. */
function partitionPersistenceRequest(uncommittedProjectWrites, rootPath, request) {
    const gitFiles = [];
    const localFiles = [];
    for (const file of request.files ?? []) {
        const target = isGitPath(uncommittedProjectWrites, rootPath, file.path) ? gitFiles : localFiles;
        target.push(file);
    }
    const gitMoves = [];
    const localMoves = [];
    for (const move of request.moves ?? []) {
        const localOnly = !isGitPath(uncommittedProjectWrites, rootPath, move.fromPath)
            && !isGitPath(uncommittedProjectWrites, rootPath, move.toPath);
        const target = localOnly ? localMoves : gitMoves;
        target.push(move);
    }
    const gitPaths = uncommittedProjectWrites.gitPaths(rootPath, request.paths ?? []);
    const gitRequest = {
        branch: request.branch,
        files: gitFiles,
        ...(typeof request.message === 'string' ? { message: request.message } : {}),
        ...(gitMoves.length > 0 ? { moves: gitMoves } : {}),
        ...(gitPaths.length > 0 ? { paths: gitPaths } : {}),
    };
    const localRequest = {
        branch: request.branch,
        files: localFiles,
        ...(localMoves.length > 0 ? { moves: localMoves } : {}),
    };

    return {
        gitRequest,
        hasGitChanges: gitFiles.length > 0 || gitMoves.length > 0 || gitPaths.length > 0,
        hasLocalChanges: localFiles.length > 0 || localMoves.length > 0,
        localRequest,
    };
}

async function loadAgentModelCatalog(dependencies, request) {
    const { agentModelCatalogService, desktopConfigStore, readDesktopConfig } = dependencies;
    if (!agentModelCatalogService) throw new Error('Agent model catalog service is not available');
    if (!request || typeof request.agent !== 'string' || request.agent.length === 0) throw new Error('Missing catalog agent');
    if (request.refresh !== undefined && typeof request.refresh !== 'boolean') throw new Error('Invalid catalog refresh value');
    if (request.accountId !== undefined && typeof request.accountId !== 'string') throw new Error('Invalid catalog account ID');
    const { agentAccounts, agentProfiles, agentSelection } = readDesktopConfig(desktopConfigStore);
    const profile = request.profile === undefined ? findAgentProfile(agentProfiles, request.agent) : request.profile;
    if (!profile || profile.name !== request.agent) throw new Error('Catalog profile does not match its agent');
    const defaultAccountId = selectedAgentAccountId(agentSelection, request.agent);
    const account = resolveAgentAccount(
        resolveAgentAccounts(agentAccounts, 'desktop config'),
        request.agent,
        request.accountId,
        defaultAccountId,
    );

    return await agentModelCatalogService.load(profile, account, request.refresh === true);
}

/** Aligns usage polling with the configured accounts once an account was added, removed, or moved. */
function reconcileUsageAccounts(dependencies) {
    const { agentUsagePollService, desktopConfigStore, readDesktopConfig } = dependencies;
    if (!agentUsagePollService) return;
    const { agentAccounts, agentProfiles } = readDesktopConfig(desktopConfigStore);
    agentUsagePollService.reconcileAccounts(agentProfiles, agentAccounts);
}

/** Runs an account operation, then lets usage polling follow the resulting account configuration. */
async function changeAgentAccounts(dependencies, operation) {
    const result = await operation(requireAgentAccountService(dependencies.agentAccountService));
    reconcileUsageAccounts(dependencies);

    return result;
}

function createLocalBridgeDispatch(dependencies) {
    const {
        actionRunnerService,
        actionSchedulerService,
        actionWorktreeRunService,
        agentAccountService,
        agentExecutableAvailability,
        agentModelCatalogService,
        agentRunnerService,
        agentUsagePollService,
        claudeRuntimeService,
        antigravityRuntimeService,
        codexRuntimeService,
        desktopConfigStore,
        diffService,
        localGitService,
        mergeConflictService,
        openPath,
        openProjectFolder,
        openProjectSubFolder,
        openWorktreeFolder,
        projectOperationCoordinator,
        projectStatsWorkerService,
        readDesktopConfig,
        saveDesktopConfig,
        showItemInFolder,
        uncommittedProjectWrites,
        updateAntigravityCli,
        updateCodexCli,
        usageMetricsService,
        worktreeService,
    } = dependencies;
    let currentLocalProject = null;
    let projectServicesReady = false;
    let closeCardStateWatcher = null;
    const conversationViewEvents = new ConversationViewEvents();
    const cardStateTracker = new CardStateTracker({
        readCardFile: async (path) => {
            if (!currentLocalProject) return null;
            try {
                const file = await localGitService.loadFile(currentLocalProject, path);

                return typeof file?.content === 'string' ? file.content : null;
            } catch {
                // The file can be gone or unreadable by the time the settled event is handled;
                // that is the same as having no status to compare against.
                return null;
            }
        },
    });

    /** Folder paths of the current project's valid registered worktrees. */
    function validWorktreeRoots() {
        return worktreeService.getRecords(currentLocalProject)
            .filter(({ valid }) => valid)
            .map(({ path: worktreePath }) => worktreePath);
    }

    /** Runs the two consumers of one backend-detected card state transition, scheduler first. */
    async function reportCardStateTransition(transition) {
        if (!transition || !actionRunnerService) return;
        if (actionSchedulerService) await actionSchedulerService.handleCardStateChange(transition.cardInternalId, transition.state);
        actionRunnerService.handleCardStateChange(transition.cardInternalId, transition.state);
    }

    async function handleWatchedCardChange(event) {
        try {
            const transition = await cardStateTracker.observeChange(event);
            await reportCardStateTransition(transition);
        } catch (error) {
            // Card state detection must never take the project watcher down with it.
            console.error('Card state change detection failed', error);
        }
    }

    /**
     * Watches the project for card state transitions from the backend itself, rather than through
     * a renderer: detection has to keep working with no window attached, and it must run once no
     * matter how many windows are open.
     */
    async function startCardStateDetection(project, projectFolder) {
        if (closeCardStateWatcher) closeCardStateWatcher();
        closeCardStateWatcher = null;
        // The starting status of every card is recorded before any event is handled, so the first
        // status an agent writes after activation reads as a transition, not as a first sighting.
        cardStateTracker.reset();
        try {
            const { files } = await localGitService.loadProject(project, projectFolder);
            cardStateTracker.seed(files);
        } catch (error) {
            console.error('Card state seeding failed', error);
        }
        closeCardStateWatcher = localGitService.watchProject(
            project,
            // The returned promise is what lets a test await one settled event; the watcher ignores it.
            (event) => handleWatchedCardChange(event),
            (error) => console.error('Card state watcher failed', error),
        );
    }

    function isCurrentProject(project) {
        return !!currentLocalProject
            && currentLocalProject.branch === project.branch
            && currentLocalProject.id === project.id
            && currentLocalProject.rootPath === project.rootPath;
    }

    async function activateProject(project) {
        if (isCurrentProject(project) && projectServicesReady) return;

        const conflictSession = mergeConflictService?.getInternalSession();
        const sameConflictProject = conflictSession
            && conflictSession.projectBranch === project.branch
            && conflictSession.projectRoot === project.rootPath;
        if (conflictSession && !sameConflictProject) {
            if (!currentLocalProject || currentLocalProject.rootPath !== conflictSession.projectRoot) {
                const conflictProject = {
                    branch: conflictSession.projectBranch,
                    id: conflictSession.projectId,
                    rootPath: conflictSession.projectRoot,
                };
                await worktreeService.startProject(conflictProject);
            }
            await worktreeService.abortConflict({ sessionId: conflictSession.id });
        }

        // The project config is read here, once, and the resolved paths are handed to each service.
        // The runner starts before the scheduler: a schedule reconciled by the scheduler can fire a
        // timer immediately, and firing calls into the runner.
        const projectConfig = await localGitService.loadProjectConfig(project);
        const projectPaths = resolveProjectPaths(projectConfig);
        uncommittedProjectWrites.configure(project.rootPath, {
            includeProjectFolderInGit: projectConfig?.includeProjectFolderInGit ?? true,
            projectFolder: projectPaths.projectFolder,
        });
        projectServicesReady = false;
        currentLocalProject = project;
        await startCardStateDetection(project, projectPaths.projectFolder);
        if (actionRunnerService) await actionRunnerService.startProject(project, projectPaths, projectConfig?.states);
        await worktreeService.startProject(project);
        if (actionSchedulerService) await actionSchedulerService.startProject(project, projectPaths, projectConfig);
        // Account usage polls run in this folder: Claude's per-folder trust question blocks a poll
        // started anywhere it has never run, which is why the poll waits for a project at all.
        if (agentUsagePollService) {
            const { agentAccounts, agentProfiles } = readDesktopConfig(desktopConfigStore);
            agentUsagePollService.startProject(project, agentProfiles, agentAccounts);
        }
        projectServicesReady = true;
    }

    const onAgentModelCatalogChanged = (callback) => {
        const handleCatalog = (event) => callback(event.detail);
        agentModelCatalogService.addEventListener('catalog', handleCatalog);
        for (const catalog of agentModelCatalogService.catalogs.values()) callback(catalog);

        return () => agentModelCatalogService.removeEventListener('catalog', handleCatalog);
    };

    const dataBridge = {
        calculateActivityStats: (project, paths, calculationId) => {
            if (!isCurrentProject(project)) throw new Error('Stats calculation project is not active');
            if (!projectStatsWorkerService) throw new Error('Stats worker is not available');

            return projectStatsWorkerService.calculate(project.rootPath, paths, calculationId);
        },
        cancelActivityStatsCalculation: (calculationId) => {
            if (!projectStatsWorkerService) return undefined;

            return projectStatsWorkerService.cancel(calculationId);
        },
        checkoutBranch: async (project, branch) => {
            const checkedOutProject = await localGitService.checkoutBranch(project, branch);
            await activateProject(checkedOutProject);

            return currentLocalProject;
        },
        cancelActionSchedule: (project, actionsFolder, scheduleId) => {
            if (actionSchedulerService) return actionSchedulerService.cancelActionSchedule(scheduleId);

            return localGitService.cancelActionSchedule(project, actionsFolder, scheduleId);
        },
        commit: async (request) => {
            const rootPath = currentLocalProject?.rootPath;
            if (!rootPath) throw new Error('No active local project');
            const pendingPaths = uncommittedProjectWrites.pendingPaths(rootPath);
            // Usage metrics never get a commit of their own; pending rows join the batch commit.
            const usageMetricsPath = usageMetricsService.repositoryPath(currentLocalProject?.rootPath);
            const desktopPaths = uncommittedProjectWrites.gitPaths(
                rootPath,
                [...pendingPaths, ...(usageMetricsPath ? [usageMetricsPath] : [])],
            );
            const paths = [...new Set([...(request.paths ?? []), ...desktopPaths])];
            const persistenceRequest = paths.length > 0 ? { ...request, paths } : request;
            const { gitRequest, hasGitChanges, hasLocalChanges, localRequest } = partitionPersistenceRequest(
                uncommittedProjectWrites,
                rootPath,
                persistenceRequest,
            );
            if (localRequest.files.length > 0 || localRequest.moves) {
                await localGitService.writeFiles(localRequest, currentLocalProject);
            }
            if (hasGitChanges || !hasLocalChanges) await localGitService.commit(gitRequest, currentLocalProject);
            uncommittedProjectWrites.acknowledge(rootPath, pendingPaths);

            return [];
        },
        deleteFile: async (request) => {
            if (actionRunnerService) await actionRunnerService.cancelCompactsForPath(request.path);
            return localGitService.deleteFile(request, currentLocalProject);
        },
        deleteFolder: async (request) => {
            if (actionRunnerService) await actionRunnerService.cancelCompactsForPath(request.path);
            return localGitService.deleteFolder(request, currentLocalProject);
        },
        getActiveProject: () => currentLocalProject,
        hasPendingPush: (project) => localGitService.hasPendingPush(project),
        hasTrackedProjectFolderFiles: (project, projectFolder) => localGitService.hasTrackedProjectFolderFiles(project, projectFolder),
        listBranches: (project) => localGitService.listBranches(project),
        listAgentConversationReferences: (project, projectFolder) => (
            localGitService.listAgentConversationReferences(project, projectFolder)
        ),
        listClaudeMemoryFiles: (project) => localGitService.listClaudeMemoryFiles(project),
        listRepositoryFiles: (project) => localGitService.listRepositoryFiles(project),
        listTopLevelFolders: (project) => localGitService.listTopLevelFolders(project),
        loadActionFiles: (project, actionsFolder) => localGitService.loadActionFiles(project, actionsFolder),
        loadActionSchedules: (project, actionsFolder) => localGitService.loadActionSchedules(project, actionsFolder),
        loadAgentConversation: async (reference) => {
            const conversation = await localGitService.loadAgentConversation(currentLocalProject, reference);

            return agentRunnerService.resolveHistoricalConversation(conversation);
        },
        loadActivityConversations: async (activityPath) => {
            const conversations = await localGitService.loadActivityConversations(currentLocalProject, activityPath);

            return conversations.map((conversation) => agentRunnerService.resolveHistoricalConversation(conversation));
        },
        loadAgentAvailability: () => {
            const { agentProfiles } = readDesktopConfig(desktopConfigStore);

            return agentExecutableAvailability(agentProfiles);
        },
        loadDesktopConfig: () => readDesktopConfig(desktopConfigStore),
        loadAgentModelCatalog: (request) => loadAgentModelCatalog(dependencies, request),
        onAgentModelCatalogChanged,
        loadClaudeMemoryFile: (project, name) => localGitService.loadClaudeMemoryFile(project, name),
        loadFile: (project, path) => localGitService.loadFile(project, path),
        loadTextFile: (project, path) => localGitService.loadTextFile(project, path),
        loadProjectAsset: (project, path) => localGitService.loadProjectAsset(project, path),
        loadImageFile: (filePath) => localGitService.loadImageFile(filePath),
        loadLocalJsonFile: (filePath) => localGitService.loadLocalJsonFile(filePath),
        initializeLocalProject: (rootPath) => localGitService.initializeLocalProject(rootPath),
        loadProject: async (project, workingFolder, excludedRootFolder) => {
            await activateProject(project);
            if (excludedRootFolder === undefined) return localGitService.loadProject(project, workingFolder);

            return localGitService.loadProject(project, workingFolder, excludedRootFolder);
        },
        loadProjectConfig: (project) => localGitService.loadProjectConfig(project),
        loadProjectRoot: async (project, workingFolder) => {
            await activateProject(project);

            return localGitService.loadProjectRoot(project, workingFolder);
        },
        moveFiles: async (request) => {
            const rootPath = currentLocalProject?.rootPath;
            if (!rootPath) throw new Error('No active local project');
            const { gitRequest, hasGitChanges, localRequest } = partitionPersistenceRequest(
                uncommittedProjectWrites,
                rootPath,
                { ...request, files: [] },
            );
            if (localRequest.moves) await localGitService.writeFiles(localRequest, currentLocalProject);
            if (hasGitChanges) await localGitService.moveFiles(gitRequest, currentLocalProject);
        },
        openProjectFolder: async () => {
            if (!openProjectFolder) throw new Error('Project folder picker is not available');

            const rootPath = await openProjectFolder();
            if (!rootPath) return null;

            return localGitService.resolveLocalProject(rootPath);
        },
        addWorktree: (project, folderPath) => worktreeService.add(project, folderPath),
        prepareWorktree: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree preparation request');

            return worktreeService.prepare(request.project, request.worktreeBranch, request.branchName);
        },
        commitWorktree: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree commit request');

            return worktreeService.commit(request.project, request.worktreeBranch, request.message);
        },
        discardWorktreeChanges: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree discard request');

            return worktreeService.discard(request.project, request.worktreeBranch);
        },
        deleteLocalBranch: (project, branchName) => worktreeService.deleteBranch(project, branchName),
        integrateWorktree: async (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree integration request');
            const metadata = worktreeIntegrationMetadata(request);
            // Inside the project lock nothing else writes into the primary worktree until branch cleanup and history are done.
            return projectOperationCoordinator.run(request.project.rootPath, async () => {
                await uncommittedProjectWrites.commit(request.project.rootPath);
                const integration = await worktreeService.integrate(request.project, request.worktreeBranch, metadata);
                if (integration.status !== 'completed') return integration;
                const progress = await finalizeIntegrationRepository(
                    request.project,
                    request.worktreeBranch,
                    metadata,
                    false,
                );
                const activityPath = await recordIntegrationActivity(request.project, integration, progress, false);

                return { ...(activityPath ? { activityPath } : {}), status: 'completed' };
            });
        },
        commitPrimaryChanges: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing primary changes commit request');

            return projectOperationCoordinator.run(
                request.project.rootPath,
                () => worktreeService.commitReviewedPrimaryChanges(request.project, request.paths, request.message),
            );
        },
        trashPrimaryChange: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing primary change trash request');

            return projectOperationCoordinator.run(
                request.project.rootPath,
                () => worktreeService.trashPrimaryChange(request.project, request.path),
            );
        },
        abortMergeConflict: (request) => worktreeService.abortConflict(request),
        continueMergeConflict: async (request) => {
            const session = mergeConflictService.getInternalSession();
            if (!session) throw new Error('No active merge conflict session');
            const result = await projectOperationCoordinator.run(session.projectRoot, async () => {
                await uncommittedProjectWrites.commit(session.projectRoot);
                const outcome = await worktreeService.continueConflict(request);
                if (outcome.status !== 'completed') return { activityPath: null, outcome };
                const progress = await finalizeIntegrationRepository(
                    { branch: session.projectBranch, id: session.projectId, rootPath: session.projectRoot },
                    session.worktreeBranch,
                    outcome.session.metadata,
                    true,
                    request,
                );
                const completedSession = outcome.session;
                const activityPath = await recordIntegrationActivity(
                    { branch: completedSession.projectBranch, id: completedSession.projectId, rootPath: completedSession.projectRoot },
                    outcome,
                    progress,
                    true,
                    request,
                );

                return { activityPath, outcome };
            });
            const { activityPath, outcome } = result;
            if (outcome.status === 'conflict') return outcome;
            worktreeService.completeConflict(request);
            if (outcome.status === 'noChanges') return outcome;
            const completedSession = outcome.session;

            return {
                ...(activityPath ? { activityPath } : {}),
                ...(completedSession.metadata.cardInternalId ? { cardInternalId: completedSession.metadata.cardInternalId } : {}),
                ...(completedSession.metadata.deleteBranch ? { branchDeleted: true } : {}),
                status: 'completed',
            };
        },
        getMergeConflictSession: () => mergeConflictService.verify(),
        launchMergeConflictResolver: (request) => mergeConflictService.launchResolver(request),
        markMergeConflictResolved: (request) => mergeConflictService.markResolved(request),
        onMergeConflictSessionChanged: (callback) => {
            const handleChanged = (event) => callback(event.detail);
            mergeConflictService.addEventListener('changed', handleChanged);
            callback(mergeConflictService.getSnapshot());

            return () => mergeConflictService.removeEventListener('changed', handleChanged);
        },
        rescanMergeConflict: (request) => mergeConflictService.rescan(request),
        parkWorktree: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree parking request');

            return worktreeService.park(request.project, request.worktreeBranch);
        },
        pullWorktree: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree pull request');

            return worktreeService.pull(request.project, request.worktreeBranch);
        },
        pull: (project) => worktreeService.pullPrimary(project),
        push: async (project) => {
            await localGitService.push(project);
            await worktreeService.refreshLocal();
        },
        pushWorktree: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree push request');

            return worktreeService.push(request.project, request.worktreeBranch);
        },
        rebaseWorktree: (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree rebase request');

            return worktreeService.rebase(request.project, request.worktreeBranch);
        },
        onWorktreesChanged: (callback) => worktreeService.subscribe(callback),
        refreshWorktrees: (project) => worktreeService.refreshRemote(project),
        resolveProject: (project) => localGitService.resolveLocalProject(project.rootPath),
        saveActionSchedules: (project, actionsFolder, schedules) => localGitService.saveActionSchedules(project, actionsFolder, schedules),
        saveProjectConfig: async (project, config) => {
            await localGitService.saveProjectConfig(project, config);
            // Reload paths and states on the next activation, without interrupting running actions here.
            if (isCurrentProject(project)) projectServicesReady = false;
        },
        saveLocalJsonFile: (file) => localGitService.saveLocalJsonFile(file),
        saveProjectFolderGitInclusion: async (project, config, removeTrackedFiles) => {
            await localGitService.saveProjectFolderGitInclusion(project, config, removeTrackedFiles);
            uncommittedProjectWrites.configure(project.rootPath, config);
            if (isCurrentProject(project)) projectServicesReady = false;
        },
        saveDesktopConfig: (values) => saveDesktopConfig(desktopConfigStore, values),
        selectProjectSubFolder: (rootPath) => {
            if (!openProjectSubFolder) throw new Error('Project folder picker is not available');
            if (typeof rootPath !== 'string' || rootPath.length === 0) throw new Error('Missing repository root path');

            return openProjectSubFolder(rootPath);
        },
        selectWorktreeFolder: () => {
            if (!openWorktreeFolder) throw new Error('Worktree folder picker is not available');

            return openWorktreeFolder();
        },
        showInFileExplorer: async (request) => showItemInFolder(
            await localGitService.resolveExistingProjectEntry(currentLocalProject, request.path),
        ),
        removeWorktree: (project, folderPath, mode) => {
            if (!WORKTREE_REMOVAL_MODES.has(mode)) throw new Error(`Unknown worktree removal mode: ${String(mode)}`);

            return worktreeService.remove(project, folderPath, mode);
        },
        stopAgent: (runId) => agentRunnerService.stop(runId),
        watchProject: (project, callback) => localGitService.watchProject(
            project,
            (event) => {
                if (actionSchedulerService) void actionSchedulerService.handleProjectChange(event);
                callback(event);
            },
            (error) => callback({ error: watchErrorMessage(error) }),
        ),
        watchClaudeMemory: (project, callback) => localGitService.watchClaudeMemory(
            project,
            callback,
            (error) => callback({ error: watchErrorMessage(error) }),
        ),
        writeFiles: async (request) => {
            const project = currentLocalProject;
            if (request.files.length || request.moves?.length) await localGitService.writeFiles(request, project);
            const claudeMemoryFiles = request?.claudeMemoryFiles ?? [];
            if (claudeMemoryFiles.length > 0) await localGitService.writeClaudeMemoryFiles(project, claudeMemoryFiles);
        },
    };

    async function finalizeIntegrationRepository(project, worktreeBranch, metadata, activeConflict, conflictRequest = null) {
        let progress = metadata;
        if (progress.deleteBranch) {
            try {
                if (activeConflict) {
                    if (!progress.worktreeParked) {
                        await worktreeService.parkConflict(project);
                        progress = { ...progress, ...mergeConflictService.updateMetadata(conflictRequest, { worktreeParked: true }) };
                    }
                    if (!progress.branchDeleted) {
                        await worktreeService.deleteBranchConflict(project, progress.branchName);
                        progress = { ...progress, ...mergeConflictService.updateMetadata(conflictRequest, { branchDeleted: true }) };
                    }
                } else {
                    await worktreeService.park(project, worktreeBranch);
                    await worktreeService.deleteBranch(project, progress.branchName);
                }
            } catch (error) {
                throw new Error(`Worktree integrated, but branch cleanup failed: ${errorMessage(error)}`, { cause: error });
            }
        }

        return progress;
    }

    async function recordIntegrationActivity(project, integration, progress, activeConflict, conflictRequest = null) {
        if (!integration || typeof integration.commit !== 'string' || typeof integration.branch !== 'string') {
            throw new Error('Worktree integration returned no commit metadata');
        }
        const tracking = progress.cardInternalId && typeof progress.projectFolder === 'string'
            ? { cardInternalId: progress.cardInternalId, projectFolder: progress.projectFolder }
            : null;
        if (!tracking) return null;
        const origin = { cardInternalId: tracking.cardInternalId, kind: 'card' };
        if (progress.activityTracked) {
            return localGitService.resolveActivityPath(project.rootPath, tracking.projectFolder, origin).relativePath;
        }
        try {
            const commitMetadata = await localGitService.resolveCommitMetadata(project.rootPath, integration.commit);
            const commit = { ...commitMetadata, branch: integration.branch };
            const record = {
                commits: [commit],
                completedAt: commitMetadata.committedAt,
                label: INTEGRATION_ACTIVITY_LABEL,
                origin,
                type: 'system',
            };
            const result = await localGitService.appendSystemActivityNow(project, tracking.projectFolder, origin, record);
            if (activeConflict) mergeConflictService.updateMetadata(conflictRequest, { activityTracked: true });

            return result.relativePath;
        } catch (error) {
            throw new Error(`Worktree integrated, but card history tracking failed: ${errorMessage(error)}`, { cause: error });
        }
    }

    const actionBridge = {
        advanceActionForEachRecord: (runId) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.advanceForEachRecord(runId);
        },
        acquireReleaseCardLocks: (cardInternalIds) => (
            actionWorktreeRunService.acquireReleaseCardLocks(currentLocalProject, cardInternalIds)
        ),
        answerActionApproval: (runId, requestId, decision) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.answerAgentApproval(runId, requestId, decision);
        },
        answerActionQuestion: (runId, requestId, answers) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.answerAgentQuestion(runId, requestId, answers);
        },
        dismissActionQuestions: (runId, requestId) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.dismissAgentQuestions(runId, requestId);
        },
        deleteActionQueuedPrompt: (runId, promptId, revision) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.deleteQueuedAgentPrompt(runId, promptId, revision);
        },
        deleteSchedule: (scheduleId) => {
            if (!actionSchedulerService) throw new Error('Action scheduler is not available');

            return actionSchedulerService.deleteSchedule(scheduleId);
        },
        editActionQueuedPrompt: (runId, promptId, revision, content) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.editQueuedAgentPrompt(runId, promptId, revision, content);
        },
        enqueueActionPrompt: (runId, content, submissionId) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return submissionId
                ? actionRunnerService.enqueueAgentPrompt(runId, content, submissionId)
                : actionRunnerService.enqueueAgentPrompt(runId, content);
        },
        generateDiff: async (request) => {
            const result = await diffService.generateDiff(currentLocalProject, request);

            return { ...result, repositoryRoot: currentLocalProject.rootPath };
        },
        generateWorktreeFileDiff: async (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree file diff request');

            return diffService.generateWorktreeFileDiff(currentLocalProject, request, worktreeService);
        },
        listCommitChanges: async (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing commit changes request');

            return diffService.listCommitChanges(currentLocalProject, request);
        },
        loadActionRunHistory: async (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            const projectFolder = actionRunnerService.requireProjectFolder();
            const historyRequest = { ...request, projectFolder };

            return localGitService.loadActionRunHistory(currentLocalProject, historyRequest);
        },
        listWorktreeChanges: async (request) => {
            if (!request || typeof request !== 'object') throw new Error('Missing worktree changes request');

            return diffService.listWorktreeChanges(currentLocalProject, request, worktreeService);
        },
        listActiveActionRuns: () => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.listActiveRuns();
        },
        listActiveSchedules: () => {
            if (!actionSchedulerService) throw new Error('Action scheduler is not available');

            return actionSchedulerService.listActiveSchedules();
        },
        loadActionRunRecoverySnapshot: (rendererRunIds) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.loadRunRecoverySnapshot(rendererRunIds);
        },
        loadCardActivity: async (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');
            if (!request || typeof request.cardInternalId !== 'string' || request.cardInternalId.length === 0) {
                throw new Error('Missing card activity cardInternalId');
            }
            const projectFolder = actionRunnerService.requireProjectFolder();
            const worktrees = worktreeService.getRecords(currentLocalProject);

            return localGitService.loadCardActivity(currentLocalProject, projectFolder, request.cardInternalId, worktrees);
        },
        loadAgentAvailability: () => {
            const { agentProfiles } = readDesktopConfig(desktopConfigStore);

            return agentExecutableAvailability(agentProfiles);
        },
        cancelActionRun: (runId) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.cancel(runId);
        },
        loadAgentModelCatalog: (request) => loadAgentModelCatalog(dependencies, request),
        onAgentModelCatalogChanged,
        answerActionInput: (runId, response) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.answerInput(runId, response);
        },
        closeWaitingActionConversation: async (reference, status) => {
            if (actionRunnerService) {
                const conversation = await localGitService.loadAgentConversation(currentLocalProject, reference);
                await actionRunnerService.cancelCompactsForConversation(conversation.id);
            }
            const closedConversation = await localGitService.closeWaitingActivityConversation(currentLocalProject, reference, status);
            if (actionSchedulerService) await actionSchedulerService.handleConversationClosed(closedConversation.id, status);

            return closedConversation;
        },
        dismissWaitingActionConversationQuestions: (reference) => (
            localGitService.dismissWaitingActivityConversationQuestions(currentLocalProject, reference)
        ),
        updateActionConversationViewed: async (reference, viewed) => {
            const conversation = await localGitService.updateActivityConversationViewed(currentLocalProject, reference, viewed);
            // Announced only once the file holds the new value, so no window can show a state the file lacks.
            conversationViewEvents.emit({ conversationId: conversation.id, viewed: conversation.viewed });

            return conversation;
        },
        updateActionConversationForEach: (reference, forEach) => (
            localGitService.updateActivityConversationForEach(currentLocalProject, reference, forEach)
        ),
        onActionConversationViewed: (callback) => conversationViewEvents.subscribe(callback),
        updateCardActionSettings: async (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            const projectFolder = actionRunnerService.requireProjectFolder();
            await localGitService.updateCardActionSettings(
                currentLocalProject,
                projectFolder,
                request?.cardInternalId,
                request?.actionId,
                request?.settings,
            );
        },
        finishActionRun: (runId) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.finishAgentRun(runId);
        },
        onActionRun: (callback) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.subscribe(callback);
        },
        openInEditor: async (request) => {
            const { editorCommand } = readDesktopConfig(desktopConfigStore);
            const worktreeRoots = validWorktreeRoots();

            return diffService.openInEditor(currentLocalProject, request, { editorCommand, worktreeRoots });
        },
        openLocalFileWithSystem: (request) => {
            const worktreeRoots = validWorktreeRoots();

            return diffService.openWithSystemApplication(currentLocalProject, request, { openPath, worktreeRoots });
        },
        prepareActionPrompt: (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.prepareActionPrompt(request);
        },
        readFileAtCommit: (request) => localGitService.readFileAtCommit(currentLocalProject, request),
        releaseReleaseCardLocks: (leaseId) => actionWorktreeRunService.releaseReleaseCardLocks(leaseId),
        registerActionSchedule: (request) => {
            if (!actionSchedulerService) throw new Error('Action scheduler is not available');

            return actionSchedulerService.registerActionSchedule(request);
        },
        registerSequenceSchedule: (request) => {
            if (!actionSchedulerService) throw new Error('Action scheduler is not available');

            return actionSchedulerService.registerSequenceSchedule(request);
        },
        reserveActionConversation: (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.reserveConversation(request);
        },
        restartActionRun: (runId, request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.restart(runId, request);
        },
        runSearchRegexpAgent: async (input, callback) => {
            if (typeof input !== 'string' || input.length === 0) throw new Error('Missing regular expression search input');

            if (!currentLocalProject) throw new Error('No project is selected for agent search');
            const resolved = resolveAgentExecution(
                readDesktopConfig(desktopConfigStore), {}, false,
            );
            const projectConfig = await localGitService.loadProjectConfig(currentLocalProject);
            const projectFolder = typeof projectConfig?.projectFolder === 'string' ? projectConfig.projectFolder : '';
            const configuredReleasesFolder = typeof projectConfig?.releasesFolder === 'string' ? projectConfig.releasesFolder : 'history';
            const releasesFolder = projectFolder.length > 0
                ? `${projectFolder.replace(/[\\/]$/u, '')}/${configuredReleasesFolder.replace(/^[\\/]/u, '')}`
                : configuredReleasesFolder;
            const request = {
                ...(resolved.account ? { account: resolved.account } : {}),
                agent: resolved.agent,
                agentTaskTrackingEnabled: resolved.agentTaskTrackingEnabled,
                activityOrigin: { kind: 'project' },
                activityProject: currentLocalProject,
                command: resolved.command,
                executionSettings: resolved.executionSettings,
                prompt: `${SEARCH_AGENT_PROMPT_PREFIX}${input}`,
                projectFolder,
                releasesFolder,
                title: 'Search RegExp',
            };
            const result = await agentRunnerService.run(currentLocalProject, request, callback);

            return result.stdout;
        },
        sendActionMessage: (runId, content) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.sendAgentMessage(runId, content);
        },
        compactActionConversation: (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');
            return actionRunnerService.compactConversation(request);
        },
        splitActionConversation: (reference, messageId) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.splitConversation(reference, messageId);
        },
        startAction: (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.start(request);
        },
        startUnattendedAction: (request) => {
            if (!actionRunnerService) throw new Error('Action runner is not available');

            return actionRunnerService.start(request, { interactive: false });
        },
    };

    const codexRuntimeBridge = {
        consumeCodexRateLimitResetCredit: (accountId, creditId, idempotencyKey) => {
            if (!agentUsagePollService) throw new Error('Agent usage poll service is not available');

            return agentUsagePollService.consumeCodexResetCredit(accountId, creditId, idempotencyKey);
        },
        getCodexRateLimits: (accountId) => codexRuntimeService?.getSnapshot(accountId) ?? null,
        onCodexRateLimits: (callback) => {
            if (!codexRuntimeService) throw new Error('Codex runtime service is not available');

            return codexRuntimeService.subscribe(callback);
        },
        onCodexUpdateRequired: (callback) => {
            if (!codexRuntimeService) throw new Error('Codex runtime service is not available');

            return codexRuntimeService.subscribeUpdateRequired(callback);
        },
        updateCodexCli: async () => {
            if (!updateCodexCli) throw new Error('Codex CLI update is not available');

            await updateCodexCli();
        },
    };

    const claudeRuntimeBridge = {
        getClaudeRateLimits: (accountId) => claudeRuntimeService?.getSnapshot(accountId) ?? null,
        onClaudeRateLimits: (callback) => {
            if (!claudeRuntimeService) throw new Error('Claude runtime service is not available');

            return claudeRuntimeService.subscribe(callback);
        },
    };
    const antigravityRuntimeBridge = {
        updateAntigravityCli: async () => { await updateAntigravityCli(); },
        getAntigravityRateLimits: (accountId) => antigravityRuntimeService?.getSnapshot(accountId) ?? null,
        onAntigravityRateLimits: (callback) => {
            if (!antigravityRuntimeService) throw new Error('Antigravity runtime service is not available');

            return antigravityRuntimeService.subscribe(callback);
        },
    };

    const agentAccountBridge = {
        addAgentAccount: (agent) => changeAgentAccounts(dependencies, (service) => service.addAccount(agent)),
        listAgentAccounts: () => requireAgentAccountService(agentAccountService).listAccounts(),
        loadAgentAccountStatus: (accountId) => requireAgentAccountService(agentAccountService).loadStatus(accountId),
        loginAgentAccount: (accountId) => requireAgentAccountService(agentAccountService).login(accountId),
        removeAgentAccount: (accountId) => changeAgentAccounts(dependencies, (service) => service.removeAccount(accountId)),
        renameAgentAccount: (accountId, name) => requireAgentAccountService(agentAccountService).renameAccount(accountId, name),
        reselectAgentAccountDirectory: (accountId) => (
            changeAgentAccounts(dependencies, (service) => service.reselectDirectory(accountId))
        ),
    };

    const methods = { ...dataBridge, ...actionBridge, ...claudeRuntimeBridge, ...antigravityRuntimeBridge, ...codexRuntimeBridge };
    // Account operations open desktop dialogs and login windows, so only the local renderer may call them.
    const localMethods = { ...methods, ...agentAccountBridge };

    return {
        actionBridge,
        agentAccountBridge,
        claudeRuntimeBridge,
        antigravityRuntimeBridge,
        codexRuntimeBridge,
        dataBridge,
        invoke: (method, params = []) => invokeMethod(methods, method, params),
        invokeLocal: (method, params = []) => invokeMethod(localMethods, method, params),
    };
}

function requireAgentAccountService(agentAccountService) {
    if (!agentAccountService) throw new Error('Agent account service is not available');

    return agentAccountService;
}

function invokeMethod(methods, method, params) {
    const handler = methods[method];
    if (!handler) throw new Error(`Unknown remote-control method: ${method}`);
    if (!Array.isArray(params)) throw new Error('Remote-control params must be an array');

    return handler(...params);
}

module.exports = { createLocalBridgeDispatch };
