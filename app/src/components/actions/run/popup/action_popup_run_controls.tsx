import ArrowUpwardOutlined from '@mui/icons-material/ArrowUpwardOutlined';
import SkipNextOutlined from '@mui/icons-material/SkipNextOutlined';
import StopOutlined from '@mui/icons-material/StopOutlined';
import { Box, Button, IconButton, Tooltip } from '@mui/material';
import CalendarOutline from 'mdi-material-ui/CalendarOutline';
import Play from 'mdi-material-ui/Play';
import { useEffect, useRef, useSyncExternalStore, type MouseEvent } from 'react';
import type { ActionContext } from '../../../../data/action_context';
import type { ActionDefinition } from '../../../../data/action_types';
import { useActionRunSelector, useBoundRunId, useRunSelector } from '../../../hooks/use_action_runs';
import { usePendingActionScheduleForCardAndAction } from '../../../hooks/use_pending_action_schedule';
import { isBrowsingHistoricalConversation } from '../../conversation/state/action_conversation_store';
import {
    advancePopupForEachRecord,
    cancelPopupAction,
    currentActionForEach,
    currentActionItemPromptDraft,
    currentActionPromptDraft,
    finishPopupAction,
    runPopupAction,
} from './action_popup_operations';
import { actionPopupRunDisabled } from './action_popup_run_disabled';
import { useActionRunSettings } from '../../shared/use_action_run_settings';
import { ActionPopupFinishButton } from './action_popup_finish_button';
import type { ActionPopupRuntime } from './action_popup_types';

interface ActionPopupRunControlsProps {
    action: ActionDefinition;
    assignmentContext: ActionContext;
    runtime: ActionPopupRuntime;
}

/** Owns prompt readiness, run operations, and scheduling controls at their rendering boundary. */
export function ActionPopupRunControls(props: ActionPopupRunControlsProps) {
    const { action, assignmentContext, runtime } = props;
    const {
        bindingStore, conversationStore, focusRequest, historyStore, inputStore, resultStore, runValidationError, scheduleStore,
        settingsStore,
    } = runtime;
    const primaryButtonRef = useRef<HTMLButtonElement>(null);
    const settings = useActionRunSettings(action, settingsStore);
    const scheduled = usePendingActionScheduleForCardAndAction(assignmentContext.cardInternalId, action.id);
    const boundRunId = useBoundRunId(bindingStore);
    const runStatus = useRunSelector(boundRunId, (run) => run?.status ?? 'idle');
    const sessionActive = runStatus === 'queued' || runStatus === 'running' || runStatus === 'waitingForInput';
    const agentActive = useRunSelector(boundRunId, (run) => {
        const active = run?.status === 'queued' || run?.status === 'running' || run?.status === 'waitingForInput';

        return !!active && run?.activeActionType === 'agent';
    });
    const interactionReady = useRunSelector(boundRunId, (run) => !!run?.interactionReady);
    const liveConversationId = useRunSelector(boundRunId, (run) => run?.conversation?.id ?? null);
    const nextRunAvailable = useActionRunSelector(action.id, assignmentContext, (run) => (
        run?.status === 'waitingForInput'
        && run.activeActionType === 'agent'
        && run.conversation?.forEach?.stepByStep === true
    ));
    const nextInteractionReady = useActionRunSelector(action.id, assignmentContext, (run) => !!run?.interactionReady);
    const nextPendingInteraction = useActionRunSelector(action.id, assignmentContext, (run) => (
        !!run?.question || (run?.approvals.length ?? 0) > 0
    ));
    const nextConversationId = useActionRunSelector(
        action.id, assignmentContext, (run) => run?.conversation?.id ?? null,
    );
    const conversationSnapshot = useSyncExternalStore(
        conversationStore.subscribe,
        conversationStore.getSnapshot,
        conversationStore.getSnapshot,
    );
    useSyncExternalStore(inputStore.subscribe, inputStore.getSnapshot, inputStore.getSnapshot);
    const promptDraft = currentActionPromptDraft(
        action, assignmentContext, bindingStore, conversationStore, false, agentActive ? '' : undefined,
    );
    const forEach = currentActionForEach(action.id, inputStore, conversationStore);
    const runPromptDraft = !sessionActive && action.type === 'agent' && forEach
        ? currentActionItemPromptDraft(action, assignmentContext, bindingStore, conversationStore)
        : promptDraft;
    const promptEmpty = useSyncExternalStore(promptDraft.subscribe, promptDraft.getEmptySnapshot, promptDraft.getEmptySnapshot);
    const runPromptEmpty = useSyncExternalStore(
        runPromptDraft.subscribe,
        runPromptDraft.getEmptySnapshot,
        runPromptDraft.getEmptySnapshot,
    );
    const editorSnapshot = useSyncExternalStore(
        promptDraft.subscribeEditor,
        promptDraft.getEditorSnapshot,
        promptDraft.getEditorSnapshot,
    );
    const scheduleOpen = useSyncExternalStore(
        scheduleStore.subscribe,
        scheduleStore.getOpenSnapshot,
        scheduleStore.getOpenSnapshot,
    );
    const browsingHistory = isBrowsingHistoricalConversation(
        liveConversationId ? { id: liveConversationId } : null,
        conversationSnapshot.selectedConversation,
        sessionActive,
    );
    const orphanWaiting = !sessionActive && conversationSnapshot.selectedConversation?.status === 'waitingForInput';
    const running = runStatus === 'queued' || runStatus === 'running';
    const waitingForAgentInput = (runStatus === 'waitingForInput' && agentActive) || orphanWaiting;
    const promptHasText = !promptEmpty;
    const runPromptHasText = !runPromptEmpty;
    const hasDisplayedConversation = !!liveConversationId || !!conversationSnapshot.selectedConversation;
    const showStop = running || (runStatus === 'waitingForInput' && !agentActive);
    const showFinish = waitingForAgentInput;
    const showNext = nextRunAvailable;
    const nextBrowsingHistory = isBrowsingHistoricalConversation(
        nextConversationId ? { id: nextConversationId } : null,
        conversationSnapshot.selectedConversation,
        nextRunAvailable,
    );
    const showSchedule = (!sessionActive && !orphanWaiting) || (waitingForAgentInput && promptHasText);
    const scheduleAvailable = showSchedule && settings.backendAvailable;
    const showAgentSend = (!sessionActive && !orphanWaiting && action.type === 'agent')
        || (waitingForAgentInput && promptHasText)
        || (agentActive && interactionReady && runPromptHasText);
    const showCommandRun = !orphanWaiting && !hasDisplayedConversation && action.type === 'command';
    const showStopControl = showStop && !showAgentSend;
    const primaryButtonVisible = showAgentSend || showCommandRun;
    const runState = {
        agentActive,
        interactionReady,
        runDisabledMessage: settings.runDisabledMessage,
        runStatus,
    };
    const assignmentBlocked = runtime.assignmentPending || (!!assignmentContext.cardInternalId && !!runValidationError);
    const runDisabled = assignmentBlocked || browsingHistory || actionPopupRunDisabled(
        action,
        runState,
        runPromptDraft.getSnapshot(),
        editorSnapshot.preparationStatus,
    );
    const operationInput = {
        action,
        bindingStore,
        context: assignmentContext,
        conversationStore,
        historyStore,
        inputStore,
        resultStore,
        runValidationError,
        settings,
        settingsStore,
    };
    const handlePrimaryRun = async () => {
        if (browsingHistory) return;

        promptDraft.requestFlush();
        if (runPromptDraft !== promptDraft) runPromptDraft.requestFlush();
        await runPopupAction(operationInput);
    };
    const handleCancel = () => {
        if (browsingHistory) return;

        void cancelPopupAction(bindingStore, conversationStore);
    };
    const handleFinish = () => {
        if (browsingHistory) return;

        void finishPopupAction(bindingStore, conversationStore);
    };
    const handleNext = () => {
        if (browsingHistory) return;

        void advancePopupForEachRecord(bindingStore, conversationStore);
    };
    const handleToggleSchedule = (event: MouseEvent<HTMLButtonElement>) => scheduleStore.toggle(event.currentTarget);

    useEffect(() => {
        if (!scheduleAvailable) scheduleStore.close();

        return () => scheduleStore.close();
    }, [scheduleAvailable, scheduleStore]);

    // Not a layout effect: runs after the popup paper takes focus on mount, so the selection rule wins.
    useEffect(() => {
        const preparationStatus = editorSnapshot.preparationStatus;
        if (preparationStatus === 'loading') return;
        if (!focusRequest.consume()) return;
        if (preparationStatus === 'failed') return;

        if (!promptEmpty && primaryButtonVisible && !runDisabled) primaryButtonRef.current?.focus();
        else promptDraft.requestFocus();
    }, [editorSnapshot.preparationStatus, focusRequest, primaryButtonVisible, promptDraft, promptEmpty, runDisabled]);

    return (
        <Box
            data-footer-controls
            sx={{ alignItems: 'center', display: 'flex', flexShrink: 0, gap: 1, justifyContent: 'flex-end', minWidth: 64 }}
        >
            {showNext ? (
                <Tooltip title="Next">
                    <span>
                        <IconButton
                            aria-label="Next"
                            disabled={
                                nextBrowsingHistory || nextPendingInteraction || !nextInteractionReady || !settings.backendAvailable
                            }
                            onClick={handleNext}
                            size="small"
                        >
                            <SkipNextOutlined sx={{ fontSize: 18 }} />
                        </IconButton>
                    </span>
                </Tooltip>
            ) : null}
            {showFinish ? (
                <ActionPopupFinishButton
                    disabled={browsingHistory || !settings.backendAvailable || (sessionActive && !interactionReady)}
                    onFinish={handleFinish}
                    onStop={handleCancel}
                />
            ) : null}
            {showSchedule ? (
                <Tooltip title="Schedule">
                    <span>
                        <IconButton
                            aria-expanded={scheduleOpen}
                            aria-haspopup="dialog"
                            aria-label="Schedule"
                            disabled={!settings.backendAvailable}
                            onClick={handleToggleSchedule}
                            size="small"
                            sx={{ color: scheduled ? 'warning.main' : undefined }}
                        >
                            <CalendarOutline sx={{ fontSize: 18 }} />
                        </IconButton>
                    </span>
                </Tooltip>
            ) : null}
            {showStopControl ? (
                <Tooltip title="Stop">
                    <span>
                        <IconButton
                            aria-label="Stop"
                            disabled={browsingHistory || !settings.backendAvailable}
                            onClick={handleCancel}
                            size="small"
                        >
                            <StopOutlined sx={{ fontSize: 18 }} />
                        </IconButton>
                    </span>
                </Tooltip>
            ) : null}
            {showAgentSend ? (
                <Tooltip title="Send. Ctrl+Enter.">
                    <span>
                        <IconButton
                            aria-label="Send"
                            color="primary"
                            disabled={runDisabled}
                            onClick={handlePrimaryRun}
                            ref={primaryButtonRef}
                            size="small"
                        >
                            <ArrowUpwardOutlined sx={{ fontSize: 18 }} />
                        </IconButton>
                    </span>
                </Tooltip>
            ) : showCommandRun ? (
                <Tooltip title="Run">
                    <Button
                        disabled={runDisabled}
                        onClick={handlePrimaryRun}
                        ref={primaryButtonRef}
                        size="small"
                        startIcon={<Play sx={{ fontSize: '13px !important' }} />}
                        sx={{ height: 34, px: 2 }}
                        variant="contained"
                    >
                        Run
                    </Button>
                </Tooltip>
            ) : null}
        </Box>
    );
}
