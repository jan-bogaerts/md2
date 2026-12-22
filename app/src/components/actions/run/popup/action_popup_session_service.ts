import { actionContextIdentity, type ActionContext } from '../../../../data/action_context';
import type { ActionDefinition } from '../../../../data/action_types';
import type { ActionRunHistoryEntry } from '../../../../data/electron_action_bridge';
import { actionRunSettingsService } from '../../../../services/actions/action_run_settings_service';
import { cardWorktreeOperationEventType, worktreeService } from '../../../../services/project/worktree_service';
import { currentCardExecutionContext } from './action_popup_operations';
import { createActionPopupBindings, worktreeValidationMessage } from './action_popup_runtime';
import type { ActionPopupRuntime } from './action_popup_types';

interface ActionPopupSessionSnapshot {
    action: ActionDefinition;
    context: ActionContext;
    historicalEntries: ActionRunHistoryEntry[] | null;
    identity: string;
    runtime: ActionPopupRuntime;
}

/** Owns the selected action's bindings independently of the mounted popup surface. */
export class ActionPopupSessionService extends EventTarget {
    private snapshot: ActionPopupSessionSnapshot | null = null;
    private assignmentError: string | null = null;

    private readonly onCardOperation = (event: Event) => {
        const current = this.snapshot;
        if (!current?.context.cardInternalId) return;

        const pending = worktreeService.isAssigningCard(current.context.cardInternalId);
        if (pending === current.runtime.assignmentPending) return;

        this.assignmentError = event instanceof CustomEvent ? event.detail.assignmentError : null;
        let context = current.context;
        if (!pending && !this.assignmentError) {
            try {
                context = currentCardExecutionContext(context);
            } catch (error) {
                this.assignmentError = error instanceof Error ? error.message : String(error);
            }
        }
        this.select(current.action, context, undefined, undefined, current.historicalEntries);
    };

    readonly getSnapshot = () => this.snapshot;

    readonly subscribe = (listener: () => void) => {
        this.addEventListener('selectionChanged', listener);
        return () => this.removeEventListener('selectionChanged', listener);
    };

    select(
        action: ActionDefinition,
        context: ActionContext,
        initialRunId?: string,
        initialConversationPath?: string,
        historicalEntries: ActionRunHistoryEntry[] | null = null,
    ) {
        const contextIdentity = actionContextIdentity(context);
        const identity = `${action.id}\u0000${contextIdentity}`;
        const current = this.snapshot;
        const assignmentPending = !!context.cardInternalId && worktreeService.isAssigningCard(context.cardInternalId);
        if (current?.action === action && current.context === context && current.historicalEntries === historicalEntries
            && current.runtime.assignmentPending === assignmentPending) return;

        const sameSelection = current?.identity === identity;
        if (!sameSelection) {
            this.dispose();
            if (context.cardInternalId) {
                worktreeService.addEventListener(cardWorktreeOperationEventType(context.cardInternalId), this.onCardOperation);
            }
        }
        const bindings = sameSelection
            ? current.runtime
            : createActionPopupBindings(action, context, initialRunId, initialConversationPath, historicalEntries);
        bindings.conversationStore.setContext(context);
        bindings.historyStore.configure(action, context, historicalEntries);
        bindings.usageValuesService.setContext(context);
        const settingsStore = context.cardInternalId
            ? actionRunSettingsService.getCardStore(context.cardInternalId, action.id)
            : actionRunSettingsService.getSessionStore(action.id, contextIdentity, context.kind);
        const runValidationError = assignmentPending ? null : this.assignmentError ?? worktreeValidationMessage(action, context);
        const runtime = { ...bindings, assignmentPending, runValidationError, settingsStore };
        this.snapshot = { action, context, historicalEntries, identity, runtime };
        if (!sameSelection) bindings.usageValuesService.start();
        this.dispatchEvent(new Event('selectionChanged'));
    }

    dispose() {
        const cardInternalId = this.snapshot?.context.cardInternalId;
        if (cardInternalId) worktreeService.removeEventListener(cardWorktreeOperationEventType(cardInternalId), this.onCardOperation);
        this.assignmentError = null;
        this.snapshot?.runtime.usageValuesService.stop();
        this.snapshot?.runtime.bindingStore.dispose();
        this.snapshot = null;
    }
}
