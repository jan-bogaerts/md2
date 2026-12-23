import { actionContextIdentity, cardContext, projectContext, type ActionContext } from '../data/action_context'
import type { AgentConversation } from '../data/data_types'
import { actionService } from './actions/action_service'
import type { CardCommit } from './actions/card_commit_history'
import {
    dataService,
    type DataService,
} from './data/data_service'
import { mobileBackDismissService, type MobileBackDismissService } from './mobile_back_dismiss_service'
import { dialogService } from './dialog_service'
import { cardSequenceDraftService } from '../components/actions/run/sequence/card_sequence_draft_service';
import { getService, register } from './service_injector'
import type { DiagramViewService } from './diagrams/diagram_view_service';
import type { DiagramEditSessionService } from './diagrams/diagram_edit_session_service';
import type { DiagramSaveService } from './diagrams/diagram_save_service';
import type { EmptyDiagramChoice } from './diagrams/empty_diagram_factory';
import type { DiagramRecord } from './diagrams/diagram_index';
import { projectAccessService } from './project/project_access_service';
import type { JsonDataDocument } from './json/json_data_document'

const CARD_POPUPS_CHANGED_EVENT = 'changed'
const CARD_POPUP_FOCUS_REQUESTED_EVENT_PREFIX = 'focusRequested:'
const MOBILE_BACK_DISMISS_REGISTRATION_PREFIX = 'card-popup-back-dismiss'

interface CardPopupEntryBase {
    anchorElement: HTMLElement
    fallbackAnchorElement: HTMLElement
    id: string
}

export interface CardActionPopupEntry extends CardPopupEntryBase {
    context: ActionContext
    kind: 'action'
    requestedActionId: string | null
    requestedConversationPath: string | null
    requestedRunId: string | null
}

export type CardDetailsDiffSelection =
    | { cardInternalId: string, commit: CardCommit, kind: 'commit' }
    | { kind: 'worktree' }

export interface CardDetailsPopupEntry extends CardPopupEntryBase {
    cardInternalId: string
    diffSelection: CardDetailsDiffSelection | null
    diagramId?: string;
    kind: 'card-details'
}

export interface CardSequencePopupEntry extends CardPopupEntryBase {
    kind: 'sequence';
}

export interface JsonDataPopupEntry extends CardPopupEntryBase {
    document: JsonDataDocument
    kind: 'json-data'
}

export type CardPopupEntry = CardActionPopupEntry | CardDetailsPopupEntry | CardSequencePopupEntry | JsonDataPopupEntry;

function projectKey(service: DataService) {
    const project = service.getState().project

    return project ? `${project.id}:${project.branch}` : null
}

function createFallbackAnchor(anchorElement: HTMLElement) {
    const bounds = anchorElement.getBoundingClientRect()
    const fallbackAnchorElement = document.createElement('span')
    fallbackAnchorElement.setAttribute('aria-hidden', 'true')
    fallbackAnchorElement.dataset.cardPopupAnchor = 'true'
    Object.assign(fallbackAnchorElement.style, {
        height: `${bounds.height}px`,
        left: `${bounds.left}px`,
        pointerEvents: 'none',
        position: 'fixed',
        top: `${bounds.top}px`,
        visibility: 'hidden',
        width: `${bounds.width}px`,
    })
    document.body.append(fallbackAnchorElement)

    return fallbackAnchorElement
}

/** Owns ordered action and card-details popup entries across card component lifetimes. */
export class CardPopupService extends EventTarget {
    private readonly dataService: DataService
    private readonly mobileBackDismissService: MobileBackDismissService
    private entries: CardPopupEntry[] = []
    private mobileBackDismissEnabled = false
    private mobileBackDismissRegistrationIds: string[] = []
    private nextMobileBackDismissRegistrationId = 1
    private diagramOwner: { entryId: string; cardInternalId: string; sourceId: string; path: string; linked: boolean } | null = null;
    private transitioning = false;
    private nextId = 1
    private currentProjectKey: string | null

    constructor(dataServiceInstance: DataService, mobileBackDismissServiceInstance: MobileBackDismissService) {
        super()
        this.dataService = dataServiceInstance
        this.mobileBackDismissService = mobileBackDismissServiceInstance
        this.currentProjectKey = projectKey(this.dataService)
        this.dataService.addEventListener('changed', this.handleDataServiceChanged)
    }

    getSnapshot() {
        return this.entries
    }

    setMobileBackDismissEnabled(enabled: boolean) {
        if (enabled === this.mobileBackDismissEnabled) return

        this.mobileBackDismissEnabled = enabled
        this.reconcileMobileBackDismissRegistrations()
    }

    toggleAction(context: ActionContext, anchorElement: HTMLElement) {
        const contextIdentity = actionContextIdentity(context)
        const existing = this.entries.find((entry) => (
            entry.kind === 'action' && actionContextIdentity(entry.context) === contextIdentity
        ))
        if (existing) {
            this.close(existing.id)
            return
        }
        if (context.kind !== 'project' && !context.cardInternalId) {
            throw new Error('Cannot open a card action popup without a card internal ID')
        }

        const entry: CardActionPopupEntry = {
            anchorElement,
            context: { ...context },
            fallbackAnchorElement: createFallbackAnchor(anchorElement),
            id: `card-action-popup-${this.nextId}`,
            kind: 'action',
            requestedActionId: null,
            requestedConversationPath: null,
            requestedRunId: null,
        }
        this.nextId += 1
        this.setEntries([...this.entries, entry])
    }

    openAction(context: ActionContext, actionId: string, anchorElement: HTMLElement) {
        if (!context.cardInternalId) throw new Error('Cannot open a card action popup without a card internal ID')
        if (!actionId) throw new Error('Cannot open a card action popup without an action ID')

        const contextIdentity = actionContextIdentity(context)
        const existing = this.entries.find((entry) => (
            entry.kind === 'action' && actionContextIdentity(entry.context) === contextIdentity
        ))
        existing?.fallbackAnchorElement.remove()
        const entry: CardActionPopupEntry = {
            anchorElement,
            context: { ...context },
            fallbackAnchorElement: createFallbackAnchor(anchorElement),
            id: `card-action-popup-${this.nextId}`,
            kind: 'action',
            requestedActionId: actionId,
            requestedConversationPath: null,
            requestedRunId: null,
        }
        this.nextId += 1
        this.setEntries([...this.entries.filter((candidate) => candidate.id !== existing?.id), entry])
    }

    closeAction(context: ActionContext) {
        const contextIdentity = actionContextIdentity(context)
        this.removeEntries((entry) => (
            entry.kind === 'action' && actionContextIdentity(entry.context) === contextIdentity
        ))
    }

    openActionRun(context: ActionContext, actionId: string, runId: string, anchorElement: HTMLElement) {
        if (!context.cardInternalId) throw new Error('Cannot open a card action run without a card internal ID')
        if (!actionId) throw new Error('Cannot open a card action run without an action ID')
        if (!runId) throw new Error('Cannot open a card action run without a run ID')

        const contextIdentity = actionContextIdentity(context)
        const existing = this.entries.find((entry) => (
            entry.kind === 'action' && actionContextIdentity(entry.context) === contextIdentity
        ))
        existing?.fallbackAnchorElement.remove()
        const entry: CardActionPopupEntry = {
            anchorElement,
            context: { ...context },
            fallbackAnchorElement: createFallbackAnchor(anchorElement),
            id: `card-action-popup-${this.nextId}`,
            kind: 'action',
            requestedActionId: actionId,
            requestedConversationPath: null,
            requestedRunId: runId,
        }
        this.nextId += 1
        this.setEntries([...this.entries.filter((candidate) => candidate.id !== existing?.id), entry])
    }

    /** Opens exact persisted conversation using current card data and stable card identity. */
    openPersistedConversation(conversation: AgentConversation, anchorElement: HTMLElement) {
        const actionId = conversation.actionId
        if (!actionId || !actionService.getActionById(actionId)) {
            dialogService.warning(`Action no longer exists for pinned conversation: ${conversation.title}`, {title: 'Pinned conversation unavailable'})
            return false
        }

        const config = this.dataService.getConfig()
        if (!config) {
            dialogService.warning('Project configuration is not loaded.', { title: 'Pinned conversation unavailable' })
            return false
        }

        let context: ActionContext
        if (conversation.cardInternalId) {
            const snapshot = this.dataService.getState().snapshot
            const cards = [...(snapshot?.activeCards ?? []), ...(snapshot?.backgroundCards ?? [])]
            const card = cards.find(({ header }) => header.internalId === conversation.cardInternalId)
            if (!card) {
                dialogService.warning(`Card no longer exists for pinned conversation: ${conversation.title}`, {title: 'Pinned conversation unavailable'})
                return false
            }
            context = cardContext(card, config.cardTypes)
        } else {
            context = projectContext()
        }

        const contextIdentity = actionContextIdentity(context)
        const existing = this.entries.find((entry) => (
            entry.kind === 'action' && actionContextIdentity(entry.context) === contextIdentity
        ))
        existing?.fallbackAnchorElement.remove()
        const entry: CardActionPopupEntry = {
            anchorElement,
            context,
            fallbackAnchorElement: createFallbackAnchor(anchorElement),
            id: `card-action-popup-${this.nextId}`,
            kind: 'action',
            requestedActionId: actionId,
            requestedConversationPath: conversation.path,
            requestedRunId: null,
        }
        this.nextId += 1
        this.setEntries([...this.entries.filter((candidate) => candidate.id !== existing?.id), entry])

        return true
    }

    toggleCardDetails(cardInternalId: string, anchorElement: HTMLElement) {
        if (!cardInternalId) throw new Error('Cannot open card details without a card internal ID')

        const existing = this.findCardDetails(cardInternalId)
        if (existing) {
            this.close(existing.id)
            return
        }

        this.openCardDetails(cardInternalId, anchorElement, null)
    }

    showCardDetails(cardInternalId: string, anchorElement: HTMLElement) {
        if (!cardInternalId) throw new Error('Cannot open card details without a card internal ID')

        const existing = this.findCardDetails(cardInternalId)
        if (existing) {
            this.activate(existing.id)
            return
        }

        this.openCardDetails(cardInternalId, anchorElement, null)
    }

    hasDiagram() {
        return !!this.diagramOwner || this.transitioning;
    }

    async openDiagram(entryId: string, target: string | EmptyDiagramChoice) {
        if (this.transitioning) return;
        this.transitioning = true;
        try {
            const diagramViewService = getService<DiagramViewService>('diagramViewService');
            const diagramEditSessionService = getService<DiagramEditSessionService>('diagramEditSessionService');
            const diagramSaveService = getService<DiagramSaveService>('diagramSaveService');
            projectAccessService.requireWritable();
            const { cardInternalId } = this.requireCardDetails(entryId);
            const card = this.dataService.cards.requireCardByInternalId(cardInternalId);
            if (!card.isActive) throw new Error('Cannot edit diagrams on a read-only card.');
            const previousOwner = this.diagramOwner;
            if (previousOwner?.entryId === entryId && previousOwner.path === target) return;
            await diagramViewService.open();
            if (this.diagramOwner || diagramEditSessionService.read.getSessionSnapshot()) await this.finishDiagram();
            this.requireCardDetails(entryId);
            projectAccessService.requireWritable();
            let record: DiagramRecord;
            if (typeof target === 'string') {
                const linked = Object.values(diagramViewService.getIndexSnapshot().diagrams).find(item => item.path === target);
                if (!linked) throw new Error(`Diagram unavailable: ${target}`);
                await diagramViewService.navigateToSavedDiagram(linked.id);
                if (diagramViewService.getSourceSnapshot()?.record.id !== linked.id) throw new Error(`Diagram unavailable: ${target}`);
                record = linked;
                if (diagramEditSessionService.read.getSessionSnapshot()?.sourceDiagramId !== linked.id) diagramEditSessionService.start();
            } else {
                record = await diagramViewService.createEmptyDiagram(target);
            }
            const entry = this.requireCardDetails(entryId);
            this.diagramOwner = { cardInternalId, entryId, linked: typeof target === 'string', path: record.path, sourceId: record.id };
            if (typeof target !== 'string') {
                try {
                    this.ensureDiagramLink();
                } catch (error) {
                    dialogService.error(error, { fallbackMessage: 'Diagram link will retry when leaving the editor' });
                }
                diagramEditSessionService.startCreation(record.id);
            }
            diagramSaveService.addEventListener(diagramSaveService.persistedEvent, this.handleDiagramSaved);
            this.replaceEntry({ ...entry, diagramId: record.id, diffSelection: null });
            if (typeof target !== 'string') await this.dataService.cards.flushPendingCommits();
        } catch (error) {
            dialogService.error(error, { fallbackMessage: 'Card diagram could not be opened or saved' });
        } finally {
            this.transitioning = false;
        }
    }

    private ensureDiagramLink() {
        const owner = this.diagramOwner;
        if (!owner || owner.linked) return;
        this.dataService.cards.linkDiagram(owner.cardInternalId, owner.path);
        owner.linked = true;
    }

    private readonly handleDiagramSaved = (event: Event) => {
        try {
            this.updateDiagramLink((event as CustomEvent<DiagramRecord>).detail);
        } catch (error) {
            dialogService.error(error, { fallbackMessage: 'Diagram link could not be saved' });
        }
    };

    private updateDiagramLink(record: DiagramRecord) {
        const owner = this.diagramOwner;
        if (!owner || record.sourceDiagramId !== owner.sourceId || record.path === owner.path) return;
        this.ensureDiagramLink();
        this.dataService.cards.linkDiagram(owner.cardInternalId, record.path, owner.path);
        owner.path = record.path;
    }

    private async finishDiagram() {
        const owner = this.diagramOwner;
        const diagramEditSessionService = getService<DiagramEditSessionService>('diagramEditSessionService');
        const diagramSaveService = getService<DiagramSaveService>('diagramSaveService');
        this.ensureDiagramLink();
        await diagramSaveService.flushEdits();
        if (!owner) {
            diagramEditSessionService.discard();
            return;
        }
        const saved = diagramEditSessionService.read.getSavedRecordSnapshot();
        if (saved) this.updateDiagramLink(saved);
        await this.dataService.cards.flushPendingCommits();
        if (diagramEditSessionService.read.getDirtySnapshot()) throw new Error('Diagram changed while saving. Retry before leaving.');
        const entry = this.requireCardDetails(owner.entryId);
        diagramSaveService.removeEventListener(diagramSaveService.persistedEvent, this.handleDiagramSaved);
        this.diagramOwner = null;
        this.replaceEntry({ ...entry, diagramId: undefined });
        diagramEditSessionService.discard();
    }

    async exitDiagram() {
        if (this.transitioning) return false;
        if (!this.diagramOwner) return true;
        this.transitioning = true;
        try {
            await this.finishDiagram();
            return true;
        } catch (error) {
            dialogService.error(error, { fallbackMessage: 'Diagram could not be saved' });
            return false;
        } finally {
            this.transitioning = false;
        }
    }

    private async afterDiagramExit(action: () => void) {
        if (await this.exitDiagram()) action();
    }

    openWorktreeDiff(cardInternalId: string, anchorElement: HTMLElement) {
        if (this.hasDiagram()) {
            void this.afterDiagramExit(() => this.showWorktreeDiff(cardInternalId, anchorElement));
            return;
        }
        this.showWorktreeDiff(cardInternalId, anchorElement);
    }

    private showWorktreeDiff(cardInternalId: string, anchorElement: HTMLElement) {
        if (!cardInternalId) throw new Error('Cannot open worktree diff without a card internal ID')

        const existing = this.findCardDetails(cardInternalId)
        if (!existing) {
            this.openCardDetails(cardInternalId, anchorElement, { kind: 'worktree' })
            return
        }

        const updatedEntry = { ...existing, diffSelection: { kind: 'worktree' } as const }
        this.setEntries([
            ...this.entries.filter((entry) => entry.id !== existing.id),
            updatedEntry,
        ])
    }

    selectDiff(id: string, diffSelection: CardDetailsDiffSelection) {
        if (this.hasDiagram()) {
            void this.afterDiagramExit(() => this.showDiff(id, diffSelection));
            return;
        }
        this.showDiff(id, diffSelection);
    }

    private showDiff(id: string, diffSelection: CardDetailsDiffSelection) {
        const entry = this.requireCardDetails(id)
        this.replaceEntry({ ...entry, diffSelection })
    }

    clearDiff(id: string) {
        const entry = this.requireCardDetails(id)
        if (!entry.diffSelection) return

        this.replaceEntry({ ...entry, diffSelection: null })
    }

    openSequence(anchorElement: HTMLElement) {
        const existing = this.entries.find(({ kind }) => kind === 'sequence');
        if (existing) {
            this.activate(existing.id);
            return;
        }
        cardSequenceDraftService.open();
        const entry: CardSequencePopupEntry = { anchorElement, fallbackAnchorElement: createFallbackAnchor(anchorElement), id: `card-sequence-popup-${this.nextId}`, kind: 'sequence' };
        this.nextId += 1;
        this.setEntries([...this.entries, entry]);
    }

    /** Opens or activates the popup of one document instance; equal paths of different instances stay separate. */
    openJsonData(document: JsonDataDocument, anchorElement: HTMLElement) {
        const existing = this.entries.find((entry) => entry.kind === 'json-data' && entry.document === document)
        if (existing) {
            this.activate(existing.id)
            return existing
        }

        const entry: JsonDataPopupEntry = {
            anchorElement,
            document,
            fallbackAnchorElement: createFallbackAnchor(anchorElement),
            id: `json-data-popup-${this.nextId}`,
            kind: 'json-data',
        }
        this.nextId += 1
        this.setEntries([...this.entries, entry])

        return entry
    }

    close(id: string) {
        this.removeEntries(entry => entry.id === id);
    }

    closeCardDetailsByInternalId(cardInternalId: string) {
        this.removeEntries((entry) => entry.kind === 'card-details' && entry.cardInternalId === cardInternalId)
    }

    closeCardDetails() {
        this.removeEntries((entry) => entry.kind === 'card-details')
    }

    closeJsonDataDocument(document: JsonDataDocument) {
        this.removeEntries((entry) => entry.kind === 'json-data' && entry.document === document)
    }

    activate(id: string) {
        const entryIndex = this.entries.findIndex((entry) => entry.id === id)
        if (entryIndex < 0 || entryIndex === this.entries.length - 1) return

        const entry = this.entries[entryIndex]
        this.setEntries([...this.entries.filter((candidate) => candidate.id !== id), entry])
    }

    /** Rotates the popup stack and requests focus for the new top popup; returns false with fewer than two popups. */
    cycle(offset: 1 | -1) {
        if (this.entries.length < 2) return false

        const [firstEntry, ...remainingEntries] = this.entries
        const lastEntry = this.entries[this.entries.length - 1]
        this.setEntries(offset === 1
            ? [...remainingEntries, firstEntry]
            : [lastEntry, ...this.entries.slice(0, -1)])
        const topEntry = this.entries[this.entries.length - 1]
        this.dispatchEvent(new Event(`${CARD_POPUP_FOCUS_REQUESTED_EVENT_PREFIX}${topEntry.id}`))

        return true
    }

    clear() {
        this.removeEntries(() => true)
    }

    private readonly handleDataServiceChanged = () => {
        const nextProjectKey = projectKey(this.dataService)
        if (nextProjectKey === this.currentProjectKey) return

        this.currentProjectKey = nextProjectKey
        if (this.diagramOwner) {
            const saves = getService<DiagramSaveService>('diagramSaveService');
            saves.removeEventListener(saves.persistedEvent, this.handleDiagramSaved);
            this.diagramOwner = null;
        }
        this.removeMatchingEntries(() => true);
    }

    private readonly closeTopPopup = () => {
        const topEntry = this.entries.at(-1)
        if (!topEntry) return

        this.close(topEntry.id)
    }

    private findCardDetails(cardInternalId: string) {
        return this.entries.find((entry): entry is CardDetailsPopupEntry => (
            entry.kind === 'card-details' && entry.cardInternalId === cardInternalId
        ))
    }

    private openCardDetails(
        cardInternalId: string,
        anchorElement: HTMLElement,
        diffSelection: CardDetailsDiffSelection | null,
    ) {
        const entry: CardDetailsPopupEntry = {
            anchorElement,
            cardInternalId,
            diffSelection,
            fallbackAnchorElement: createFallbackAnchor(anchorElement),
            id: `card-details-popup-${this.nextId}`,
            kind: 'card-details',
        }
        this.nextId += 1
        this.setEntries([...this.entries, entry])
    }

    private removeEntries(shouldRemove: (entry: CardPopupEntry) => boolean) {
        const removedEntries = this.entries.filter(shouldRemove)
        if (removedEntries.length === 0) return
        if (removedEntries.some(entry => entry.kind === 'card-details' && (this.transitioning || entry.id === this.diagramOwner?.entryId))) {
            void this.afterDiagramExit(() => this.removeMatchingEntries(shouldRemove));
            return;
        }
        this.removeMatchingEntries(shouldRemove);
    }

    private removeMatchingEntries(shouldRemove: (entry: CardPopupEntry) => boolean) {
        const removedEntries = this.entries.filter(shouldRemove);

        if (removedEntries.some(({ kind }) => kind === 'sequence')) cardSequenceDraftService.close();
        removedEntries.forEach(({ fallbackAnchorElement }) => fallbackAnchorElement.remove())
        this.setEntries(this.entries.filter((entry) => !shouldRemove(entry)))
    }

    private replaceEntry(replacement: CardPopupEntry) {
        this.setEntries(this.entries.map((entry) => entry.id === replacement.id ? replacement : entry))
    }

    private requireCardDetails(id: string) {
        const entry = this.entries.find((candidate): candidate is CardDetailsPopupEntry => (
            candidate.id === id && candidate.kind === 'card-details'
        ))
        if (!entry) throw new Error(`Card details popup does not exist: ${id}`)

        return entry
    }

    private setEntries(entries: CardPopupEntry[]) {
        this.entries = entries
        this.reconcileMobileBackDismissRegistrations()
        this.dispatchEvent(new Event(CARD_POPUPS_CHANGED_EVENT))
    }

    private reconcileMobileBackDismissRegistrations() {
        const requiredRegistrationCount = this.mobileBackDismissEnabled ? this.entries.length : 0
        const obsoleteRegistrationIds = this.mobileBackDismissRegistrationIds.slice(requiredRegistrationCount)
        this.mobileBackDismissRegistrationIds = this.mobileBackDismissRegistrationIds.slice(0, requiredRegistrationCount)
        obsoleteRegistrationIds.forEach((registrationId) => this.mobileBackDismissService.unregister(registrationId))

        const missingRegistrationCount = requiredRegistrationCount - this.mobileBackDismissRegistrationIds.length
        const newRegistrationIds = Array.from({ length: missingRegistrationCount }, () => {
            const registrationId = `${MOBILE_BACK_DISMISS_REGISTRATION_PREFIX}-${this.nextMobileBackDismissRegistrationId}`
            this.nextMobileBackDismissRegistrationId += 1
            this.mobileBackDismissService.register(registrationId, this.closeTopPopup)

            return registrationId
        })
        this.mobileBackDismissRegistrationIds = [...this.mobileBackDismissRegistrationIds, ...newRegistrationIds]
    }
}

export const cardPopupService = register(
    'cardPopupService',
    new CardPopupService(dataService, mobileBackDismissService),
)

export function subscribeCardPopups(onStoreChange: () => void) {
    cardPopupService.addEventListener(CARD_POPUPS_CHANGED_EVENT, onStoreChange)

    return () => cardPopupService.removeEventListener(CARD_POPUPS_CHANGED_EVENT, onStoreChange)
}

/** Subscribes to focus requests for one popup entry. */
export function subscribeCardPopupFocusRequest(entryId: string, listener: () => void) {
    const eventType = `${CARD_POPUP_FOCUS_REQUESTED_EVENT_PREFIX}${entryId}`
    cardPopupService.addEventListener(eventType, listener)

    return () => cardPopupService.removeEventListener(eventType, listener)
}
