import { actionsForContext, diagramContext, type ActionContext } from '../../data/action_context'
import type { ActionRunEvent } from '../../data/action_run_types'
import type { MarkdownFile, ProjectConfig, ProjectReference, StorageService } from '../../data/data_types'
import { generateUuid } from '../../data/uuid'
import { slugifyTitle } from '../../data/card_naming'
import { actionRunRegistry } from '../actions/action_run_registry'
import { actionService } from '../actions/action_service'
import { dataService } from '../data/data_service'
import { dialogService } from '../dialog_service'
import { projectAccessService } from '../project/project_access_service'
import type { DiagramEditSessionService } from './diagram_edit_session_service'
import type { WorkspaceViewService } from '../project/workspace_view_service'
import { getService, register } from '../service_injector'
import {
    diagramIndexPath,
    emptyDiagramIndex,
    isPathInsideDiagramsFolder,
    parseDiagramIndex,
    serializeDiagramIndex,
    USER_CREATED_DIAGRAM_GROUP_KEY,
    type DiagramIndex,
    type DiagramRecord,
} from './diagram_index'
import {
    isDiagramDataPath,
    parseDiagramData,
    serializeDiagramData,
    type DiagramConnectionKindFormatting,
    type DiagramData,
    type DiagramEdgeKind,
    type DiagramFormatting,
    type DiagramLegendEntryFormatting,
    type DiagramNodeRoleFormatting,
    type DiagramRole,
} from './diagram_data'
import {
    diagramScale,
    resolvedConnectionFormatting,
    resolvedNodeFormatting,
    type DiagramFormattingCategory,
    type DiagramScaleField,
    withConnectionKindFormatting,
    withDiagramScale,
    withLegendEntryFormatting,
    withNodeRoleFormatting,
} from './diagram_formatting'
import { layout, type PositionedDiagramData } from './diagram_layout'
import { DEFAULT_DIAGRAM_ZOOM } from './diagram_zoom'
import { createEmptyDiagramData, type EmptyDiagramChoice } from './empty_diagram_factory'
import type { DiagramSelectionIdentity } from './diagram_selection_service'

const DIAGRAM_INDEX_COMMIT_MESSAGE = 'Update diagram view'
const EMPTY_DIAGRAM_COMMIT_MESSAGE = 'Create empty diagram'
const DIAGRAM_COPY_COMMIT_MESSAGE = 'Save edited diagram copy'
const DIAGRAM_FORMATTING_COMMIT_MESSAGE = 'Update diagram formatting'
const MAXIMUM_COPY_PATH_ATTEMPTS = 100
const MAXIMUM_EMPTY_DIAGRAM_PATH_ATTEMPTS = 100
const CURRENT_DIAGRAM_CHANGED_EVENT = 'currentDiagramChanged'
const CURRENT_DIAGRAM_ERROR_CHANGED_EVENT = 'currentDiagramErrorChanged'
const CURRENT_SELECTION_CHANGED_EVENT_PREFIX = 'currentSelectionChanged'
const CURRENT_SELECTED_ITEM_CHANGED_EVENT = 'currentSelectedItemChanged'
const ERROR_CHANGED_EVENT = 'errorChanged'
const INDEX_CHANGED_EVENT = 'indexChanged'
const LEGEND_COLLAPSED_CHANGED_EVENT = 'legendCollapsedChanged'
const LEGEND_POSITION_CHANGED_EVENT = 'legendPositionChanged'
const MENU_CHANGED_EVENT = 'menuChanged'
const POPUP_CHANGED_EVENT = 'popupChanged'
const ROOT_MENU_CHANGED_EVENT = 'rootMenuChanged'
const STATUS_CHANGED_EVENT = 'statusChanged'
const VIEWPORT_SCALE_CHANGED_EVENT = 'viewportScaleChanged'

export interface DiagramPopupState {
    anchorElement: HTMLElement
    context: ActionContext
    id: string
    initialActionId?: string
}

export interface DiagramRootMenuState {
    anchorElement: HTMLElement
}

export interface DiagramMenuState {
    anchorElement: HTMLElement
    diagramId: string
    itemId: string
    itemLabel: string
    left: number
    objectKind: 'edge' | 'node'
    surface: 'current' | 'new'
    submenu: DiagramItemSubmenuState | null
    top: number
}

export type DiagramItemSubmenuKind = 'actions' | 'savedDiagrams'

export interface DiagramItemSubmenuState {
    anchorElement: HTMLElement
    kind: DiagramItemSubmenuKind
}

export type DiagramItemMenuRequest = Omit<DiagramMenuState, 'submenu'>

export interface CurrentDiagramSelection {
    activeDiagramId: string
    itemId: string
    itemLabel: string
    objectKind: 'edge' | 'node'
}

/** Resolves an editor identity to its canonical item in the active persisted diagram. */
export function resolveCurrentDiagramSelection(
    diagram: PositionedDiagramData | null,
    activeDiagramId: string | undefined,
    identity: DiagramSelectionIdentity,
): CurrentDiagramSelection | null {
    if (!diagram || !activeDiagramId || identity.objectKind === 'group') return null

    if (identity.objectKind === 'node') {
        const node = diagram.nodes.find(({ id }) => id === identity.objectId)
        if (!node) return null

        return { activeDiagramId, itemId: node.id, itemLabel: node.label, objectKind: 'node' }
    }

    const edge = diagram.edges.find(({ id }) => id === identity.objectId)
    if (!edge) return null
    const fromLabel = diagram.nodes.find(({ id }) => id === edge.from)?.label ?? edge.from
    const toLabel = diagram.nodes.find(({ id }) => id === edge.to)?.label ?? edge.to
    const itemLabel = edge.label ?? `${fromLabel} to ${toLabel}`

    return { activeDiagramId, itemId: edge.id, itemLabel, objectKind: 'edge' }
}

export interface DiagramLegendPosition {
    left: number
    top: number
}

export interface DiagramLegendState {
    collapsed: boolean
    position: DiagramLegendPosition | null
}

export interface DiagramViewSnapshot {
    currentDiagram: PositionedDiagramData | null
    currentDiagramError: string | null
    error: string | null
    index: DiagramIndex
    legend: DiagramLegendState
    menu: DiagramMenuState | null
    popup: DiagramPopupState | null
    status: 'idle' | 'loading' | 'ready' | 'error'
}

export interface DiagramViewSourceSnapshot {
    diagram: DiagramData
    record: DiagramRecord
}

export interface SaveEditedDiagramCopyRequest {
    content: string
    savedRecord: DiagramRecord | null
    sourceRecord: DiagramRecord
}

interface DiagramProjectBinding {
    config: ProjectConfig
    project: ProjectReference
    storage: StorageService
}

interface DiagramViewDependencies {
    createId: () => string
    createPopupId: () => string
    createTimestamp: () => string
    flushCommits: () => Promise<void>
    getEditSession: () => DiagramEditSessionService
    isReadOnly: () => boolean
    loadActions: () => ReturnType<typeof actionService.getActions>
    reportError: (error: unknown, fallbackMessage: string) => void
    requireWritable: () => void
    scheduleCommit: (file: MarkdownFile, message: string) => void
    scheduleDiagramCommit: (diagramId: string, sourcePath: string, file: MarkdownFile, message: string, onPersisted: () => void) => void
    showDiagrams: () => void
    subscribeRunEvents: (listener: (event: ActionRunEvent) => void) => () => void
}

function initialSnapshot(): DiagramViewSnapshot {
    return {
        currentDiagram: null,
        currentDiagramError: null,
        error: null,
        index: emptyDiagramIndex(),
        legend: { collapsed: false, position: null },
        menu: null,
        popup: null,
        status: 'idle',
    }
}

function normalizeSlashes(path: string) {
    return path.replace(/\\/gu, '/')
}

function normalizedPathKey(path: string) {
    return normalizeSlashes(path).toLowerCase()
}

function currentSelectionChangedEvent(objectKind: CurrentDiagramSelection['objectKind'], itemId: string) {
    return `${CURRENT_SELECTION_CHANGED_EVENT_PREFIX}:${objectKind}:${itemId}`
}

function formattingCategoryChangedEvent(category: DiagramFormattingCategory, value: string) {
    return `currentFormatting:${category}:${encodeURIComponent(value)}`
}

function formattingScaleChangedEvent(field: DiagramScaleField) {
    return `currentFormatting:scale:${field}`
}

function insertAfter(values: readonly string[], existingValue: string, value: string) {
    const existingIndex = values.indexOf(existingValue)
    if (existingIndex < 0) throw new Error(`Diagram collection does not contain source record: ${existingValue}`)

    return [...values.slice(0, existingIndex + 1), value, ...values.slice(existingIndex + 1)]
}

function diagramCopyPath(title: string, diagramsFolder: string, id: string, suffix = '') {
    const normalizedFolder = normalizeSlashes(diagramsFolder).replace(/^\/+|\/+$/gu, '')

    return `${normalizedFolder}/${slugifyTitle(title, '-')}-${id}${suffix}.json`
}

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error)
}

function defaultDependencies(): DiagramViewDependencies {
    return {
        createId: generateUuid,
        createPopupId: generateUuid,
        createTimestamp: () => new Date().toISOString(),
        flushCommits: () => dataService.cards.flushPendingCommits(),
        getEditSession: () => getService<DiagramEditSessionService>('diagramEditSessionService'),
        isReadOnly: () => projectAccessService.getSnapshot(),
        loadActions: () => actionService.getActions(),
        reportError: (error, fallbackMessage) => dialogService.error(error, { fallbackMessage }),
        requireWritable: () => projectAccessService.requireWritable(),
        scheduleCommit: (file, message) => dataService.scheduleFileCommit(file, message),
        scheduleDiagramCommit: (diagramId, sourcePath, file, message, onPersisted) => (
            dataService.scheduleDiagramCommit(diagramId, sourcePath, file, message, onPersisted)
        ),
        showDiagrams: () => getService<WorkspaceViewService>('workspaceViewService').setViewMode('diagrams'),
        subscribeRunEvents: (listener) => actionRunRegistry.subscribeActiveRunEvents(listener),
    }
}

function validateDiagramPaths(index: DiagramIndex, diagramsFolder: string) {
    const outside = Object.values(index.diagrams).find(({ path }) => !isPathInsideDiagramsFolder(path, diagramsFolder))
    if (outside) throw new Error(`Diagram path must stay inside configured diagrams folder: ${outside.path}`)
    const wrongFormat = Object.values(index.diagrams).find(({ path }) => !isDiagramDataPath(path))
    if (wrongFormat) throw new Error(`Diagram path must identify a JSON file: ${wrongFormat.path}`)
}

async function loadDiagram(binding: DiagramProjectBinding, path: string) {
    if (!binding.storage.loadTextFile) throw new Error('Repository text file loading is not available')
    const file = await binding.storage.loadTextFile(binding.project, path)
    const diagram = parseDiagramData(file.content)

    return { diagram, positionedDiagram: layout(diagram) }
}

async function loadActiveDiagram(binding: DiagramProjectBinding, index: DiagramIndex) {
    const diagramId = index.activePath.at(-1)
    if (!diagramId) return { currentDiagram: null, currentDiagramError: null, sourceSnapshot: null }
    try {
        const record = index.diagrams[diagramId]
        const { diagram, positionedDiagram } = await loadDiagram(binding, record.path)

        return {
            currentDiagram: positionedDiagram,
            currentDiagramError: null,
            sourceSnapshot: { diagram, record },
        }
    } catch (error) {
        return { currentDiagram: null, currentDiagramError: errorMessage(error), sourceSnapshot: null }
    }
}

/** A missing index file means an empty index; any other read or parse failure is reported. */
async function loadDiagramIndex(binding: DiagramProjectBinding) {
    if (!binding.storage.loadTextFile) throw new Error('Repository text file loading is not available')
    const indexPath = diagramIndexPath(binding.config.diagramsFolder)
    let content: string
    try {
        content = (await binding.storage.loadTextFile(binding.project, indexPath)).content
    } catch (error) {
        const repositoryFiles = await binding.storage.listRepositoryFiles(binding.project)
        if (repositoryFiles.some((path) => normalizeSlashes(path) === normalizeSlashes(indexPath))) throw error

        return emptyDiagramIndex()
    }

    return parseDiagramIndex(content)
}

/** Ordered diagram IDs from the root of the parent chain down to the requested diagram. */
function pathToDiagram(index: DiagramIndex, diagramId: string) {
    const path: string[] = []
    const seen = new Set<string>()
    let currentId: string | undefined = diagramId
    while (currentId) {
        if (seen.has(currentId)) throw new Error(`Diagram parent cycle detected at ${currentId}`)
        seen.add(currentId)
        path.unshift(currentId)
        currentId = index.diagrams[currentId]?.parent?.diagramId
    }

    return path
}

/** Files a new diagram under its root action or parent item and makes it the active path. */
function addRecord(current: DiagramIndex, record: DiagramRecord): DiagramIndex {
    const diagrams = { ...current.diagrams, [record.id]: record }
    if (!record.parent) {
        const roots = { ...current.roots, [record.actionId]: [...(current.roots[record.actionId] ?? []), record.id] }

        return { ...current, activePath: [record.id], diagrams, roots }
    }
    const { diagramId, itemId } = record.parent
    if (!current.diagrams[diagramId]) throw new Error(`Parent diagram does not exist: ${diagramId}`)
    const parentItems = current.children[diagramId] ?? {}
    const itemActions = parentItems[itemId] ?? {}
    const children = {
        ...current.children,
        [diagramId]: {
            ...parentItems,
            [itemId]: { ...itemActions, [record.actionId]: [...(itemActions[record.actionId] ?? []), record.id] },
        },
    }

    return { ...current, activePath: [...pathToDiagram(current, diagramId), record.id], children, diagrams }
}

/** Adds an edited copy beside its source without navigating away from Current. */
function addCopyRecord(current: DiagramIndex, sourceRecord: DiagramRecord, record: DiagramRecord): DiagramIndex {
    const diagrams = { ...current.diagrams, [record.id]: record }
    if (!sourceRecord.parent) {
        const sourceIds = current.roots[sourceRecord.actionId] ?? []
        const roots = { ...current.roots, [sourceRecord.actionId]: insertAfter(sourceIds, sourceRecord.id, record.id) }

        return { ...current, diagrams, roots }
    }
    const { actionId } = sourceRecord
    const { diagramId, itemId } = sourceRecord.parent
    const parentItems = current.children[diagramId]
    const itemActions = parentItems?.[itemId]
    const sourceIds = itemActions?.[actionId] ?? []
    const children = {
        ...current.children,
        [diagramId]: {
            ...parentItems,
            [itemId]: { ...itemActions, [actionId]: insertAfter(sourceIds, sourceRecord.id, record.id) },
        },
    }

    return { ...current, children, diagrams }
}

/** Owns diagram records, navigation, popup state, JSON loading, and persistence for one project. */
export class DiagramViewService extends EventTarget {
    private binding: DiagramProjectBinding | null = null
    private currentSelection: CurrentDiagramSelection | null = null
    private readonly dependencies: DiagramViewDependencies
    private loadPromise: Promise<void> | null = null
    private navigationToken = 0
    private processedRunIds = new Set<string>()
    private readonly pendingCopyRecordsBySourceId = new Map<string, DiagramRecord>()
    private projectKey: string | null = null
    private rootMenu: DiagramRootMenuState | null = null
    private snapshot = initialSnapshot()
    private sourceSnapshot: DiagramViewSourceSnapshot | null = null
    private unsubscribeRunEvents: (() => void) | null = null
    private viewportScale = DEFAULT_DIAGRAM_ZOOM

    constructor(dependencies: Partial<DiagramViewDependencies> = {}) {
        super()
        this.dependencies = { ...defaultDependencies(), ...dependencies }
    }

    getSnapshot = () => this.snapshot

    getCurrentDiagramSnapshot = () => this.snapshot.currentDiagram

    getCurrentSelectionSnapshot = (objectKind: CurrentDiagramSelection['objectKind'], objectId: string) => (
        this.currentSelection?.objectKind === objectKind && this.currentSelection.itemId === objectId
    )

    getCurrentSelectedItemSnapshot = () => this.currentSelection

    getCurrentDiagramErrorSnapshot = () => this.snapshot.currentDiagramError

    getErrorSnapshot = () => this.snapshot.error

    getIndexSnapshot = () => this.snapshot.index

    getLegendCollapsedSnapshot = () => this.snapshot.legend.collapsed

    getLegendPositionSnapshot = () => this.snapshot.legend.position

    getMenuSnapshot = () => this.snapshot.menu

    getPopupSnapshot = () => this.snapshot.popup

    getRootMenuSnapshot = () => this.rootMenu

    getSourceSnapshot = () => this.sourceSnapshot

    getStatusSnapshot = () => this.snapshot.status

    getViewportScaleSnapshot = () => this.viewportScale

    getFormattingSnapshot = (): DiagramFormatting | undefined => this.sourceSnapshot?.diagram.formatting

    getFormattingScaleSnapshot = (field: DiagramScaleField) => diagramScale(this.getFormattingSnapshot(), field)

    getNodeRoleFormattingSnapshot = (role: DiagramRole) => this.getFormattingSnapshot()?.nodeRoles?.[role]

    getConnectionKindFormattingSnapshot = (kind: DiagramEdgeKind) => this.getFormattingSnapshot()?.connectionKinds?.[kind]

    getNodeFormattingSnapshot = (legendEntryId: string, role: DiagramRole) => (
        resolvedNodeFormatting(this.sourceSnapshot?.diagram, legendEntryId, role)
    )

    getConnectionFormattingSnapshot = (legendEntryId: string, kind: DiagramEdgeKind) => (
        resolvedConnectionFormatting(this.sourceSnapshot?.diagram, legendEntryId, kind)
    )

    subscribeCurrentDiagram = (listener: () => void) => {
        this.addEventListener(CURRENT_DIAGRAM_CHANGED_EVENT, listener)

        return () => this.removeEventListener(CURRENT_DIAGRAM_CHANGED_EVENT, listener)
    }

    subscribeCurrentDiagramError = (listener: () => void) => {
        this.addEventListener(CURRENT_DIAGRAM_ERROR_CHANGED_EVENT, listener)

        return () => this.removeEventListener(CURRENT_DIAGRAM_ERROR_CHANGED_EVENT, listener)
    }

    subscribeCurrentSelection = (
        objectKind: CurrentDiagramSelection['objectKind'],
        objectId: string,
        listener: () => void,
    ) => {
        const eventType = currentSelectionChangedEvent(objectKind, objectId)
        this.addEventListener(eventType, listener)

        return () => this.removeEventListener(eventType, listener)
    }

    subscribeCurrentSelectedItem = (listener: () => void) => {
        this.addEventListener(CURRENT_SELECTED_ITEM_CHANGED_EVENT, listener)

        return () => this.removeEventListener(CURRENT_SELECTED_ITEM_CHANGED_EVENT, listener)
    }

    subscribeError = (listener: () => void) => {
        this.addEventListener(ERROR_CHANGED_EVENT, listener)

        return () => this.removeEventListener(ERROR_CHANGED_EVENT, listener)
    }

    subscribeIndex = (listener: () => void) => {
        this.addEventListener(INDEX_CHANGED_EVENT, listener)

        return () => this.removeEventListener(INDEX_CHANGED_EVENT, listener)
    }

    subscribeLegendCollapsed = (listener: () => void) => {
        this.addEventListener(LEGEND_COLLAPSED_CHANGED_EVENT, listener)

        return () => this.removeEventListener(LEGEND_COLLAPSED_CHANGED_EVENT, listener)
    }

    subscribeLegendPosition = (listener: () => void) => {
        this.addEventListener(LEGEND_POSITION_CHANGED_EVENT, listener)

        return () => this.removeEventListener(LEGEND_POSITION_CHANGED_EVENT, listener)
    }

    subscribeMenu = (listener: () => void) => {
        this.addEventListener(MENU_CHANGED_EVENT, listener)

        return () => this.removeEventListener(MENU_CHANGED_EVENT, listener)
    }

    subscribePopup = (listener: () => void) => {
        this.addEventListener(POPUP_CHANGED_EVENT, listener)

        return () => this.removeEventListener(POPUP_CHANGED_EVENT, listener)
    }

    subscribeRootMenu = (listener: () => void) => {
        this.addEventListener(ROOT_MENU_CHANGED_EVENT, listener)

        return () => this.removeEventListener(ROOT_MENU_CHANGED_EVENT, listener)
    }

    subscribeSource = (listener: () => void) => {
        this.addEventListener('sourceChanged', listener)

        return () => this.removeEventListener('sourceChanged', listener)
    }

    subscribeStatus = (listener: () => void) => {
        this.addEventListener(STATUS_CHANGED_EVENT, listener)

        return () => this.removeEventListener(STATUS_CHANGED_EVENT, listener)
    }

    subscribeViewportScale = (listener: () => void) => {
        this.addEventListener(VIEWPORT_SCALE_CHANGED_EVENT, listener)

        return () => this.removeEventListener(VIEWPORT_SCALE_CHANGED_EVENT, listener)
    }

    subscribeFormattingScale = (field: DiagramScaleField, listener: () => void) => (
        this.subscribe(formattingScaleChangedEvent(field), listener)
    )

    subscribeNodeRoleFormatting = (role: DiagramRole, listener: () => void) => (
        this.subscribe(formattingCategoryChangedEvent('nodeRole', role), listener)
    )

    subscribeConnectionKindFormatting = (kind: DiagramEdgeKind, listener: () => void) => (
        this.subscribe(formattingCategoryChangedEvent('connectionKind', kind), listener)
    )

    subscribeNodeFormatting = (legendEntryId: string, role: DiagramRole, listener: () => void) => {
        const unsubscribeEntry = this.subscribe(formattingCategoryChangedEvent('legendEntry', legendEntryId), listener)
        const unsubscribeDefault = this.subscribe(formattingCategoryChangedEvent('nodeRole', role), listener)

        return () => { unsubscribeEntry(); unsubscribeDefault() }
    }

    subscribeConnectionFormatting = (legendEntryId: string, kind: DiagramEdgeKind, listener: () => void) => {
        const unsubscribeEntry = this.subscribe(formattingCategoryChangedEvent('legendEntry', legendEntryId), listener)
        const unsubscribeDefault = this.subscribe(formattingCategoryChangedEvent('connectionKind', kind), listener)

        return () => { unsubscribeEntry(); unsubscribeDefault() }
    }

    bindProject(binding: DiagramProjectBinding) {
        const projectKey = `${binding.project.id}:${binding.project.branch}`
        if (projectKey !== this.projectKey) this.clear()
        this.binding = binding
        this.projectKey = projectKey
    }

    clear() {
        this.binding = null
        this.loadPromise = null
        this.navigationToken += 1
        this.processedRunIds.clear()
        this.pendingCopyRecordsBySourceId.clear()
        this.projectKey = null
        this.unsubscribeRunEvents?.()
        this.unsubscribeRunEvents = null
        this.setLegendCollapsed(false)
        this.setLegendPosition(null)
        this.setCurrentSelection(null)
        this.setMenu(null)
        this.setPopup(null)
        this.setRootMenu(null)
        this.applySnapshot(initialSnapshot(), null)
    }

    /** Loads the index on first activation; a failed load is retried by the next call. */
    async open() {
        if (!this.binding) throw new Error('Diagram view is not bound to a project')
        this.unsubscribeRunEvents ??= this.dependencies.subscribeRunEvents(this.handleRunEvent)
        this.loadPromise ??= this.load()
        await this.loadPromise
    }

    openRootPopup(anchorElement: HTMLElement) {
        this.requireReady()
        if (this.snapshot.popup?.context.type === 'root') {
            this.closePopup()

            return
        }
        this.setMenu(null)
        this.setRootMenu(null)
        this.setPopup(this.createPopupState(anchorElement, diagramContext('root')))
    }

    openRootMenu(anchorElement: HTMLElement) {
        this.requireReady()
        this.setMenu(null)
        this.setPopup(null)
        this.setRootMenu({ anchorElement })
    }

    closeRootMenu() {
        this.setRootMenu(null)
    }

    openNewRootPopup(anchorElement: HTMLElement) {
        this.requireReady()
        const context = diagramContext('root')
        const rootActions = actionsForContext(this.dependencies.loadActions(), context)
        if (rootActions.length === 0) throw new Error('Cannot open a root diagram action without a configured root action')
        const initialActionId = rootActions.find(({ id }) => (this.snapshot.index.roots[id]?.length ?? 0) === 0)?.id
        this.setRootMenu(null)
        this.setPopup(this.createPopupState(anchorElement, context, initialActionId))
    }

    openChildPopup(actionId: string) {
        this.requireReady()
        const menu = this.snapshot.menu
        if (!menu) throw new Error('Cannot open a child diagram action without a selected item')
        const context = diagramContext('child', menu.diagramId, menu.itemId, menu.itemLabel)
        this.setMenu(null)
        this.setPopup(this.createPopupState(menu.anchorElement, context, actionId))
    }

    openSelectedItemPopup(anchorElement: HTMLElement, selection: CurrentDiagramSelection) {
        this.requireReady()
        const activeDiagramId = this.snapshot.index.activePath.at(-1)
        if (selection.activeDiagramId !== activeDiagramId) {
            throw new Error('Cannot open a child diagram action for a stale persisted parent')
        }
        const persistedParent = resolveCurrentDiagramSelection(this.snapshot.currentDiagram, activeDiagramId, {
            objectId: selection.itemId,
            objectKind: selection.objectKind,
        })
        if (!persistedParent) throw new Error('Cannot open a child diagram action for a missing persisted item')
        const context = diagramContext(
            'child', persistedParent.activeDiagramId, persistedParent.itemId, persistedParent.itemLabel,
        )
        this.setMenu(null)
        this.setRootMenu(null)
        this.setPopup(this.createPopupState(anchorElement, context))
    }

    closePopup() {
        this.setPopup(null)
    }

    collapseLegend() {
        this.setLegendCollapsed(true)
    }

    expandLegend() {
        this.setLegendCollapsed(false)
    }

    moveLegend(position: DiagramLegendPosition) {
        this.setLegendPosition(position)
    }

    openItemMenu(menu: DiagramItemMenuRequest) {
        this.requireReady()
        this.setMenu({ ...menu, submenu: null })
    }

    selectCurrentObject(selection: CurrentDiagramSelection) {
        const diagram = this.snapshot.currentDiagram
        if (!diagram) throw new Error('Cannot select a Current object without an active diagram')
        const activeDiagramId = this.snapshot.index.activePath.at(-1)
        if (selection.activeDiagramId !== activeDiagramId) {
            throw new Error(`Cannot select an object outside the active diagram: ${selection.activeDiagramId}`)
        }
        const collection = selection.objectKind === 'node' ? diagram.nodes : diagram.edges
        if (!collection.some(({ id }) => id === selection.itemId)) {
            throw new Error(`Cannot select missing Current diagram ${selection.objectKind}: ${selection.itemId}`)
        }
        this.setCurrentSelection(selection)
    }

    openItemSubmenu(kind: DiagramItemSubmenuKind, anchorElement: HTMLElement) {
        this.requireReady()
        const menu = this.snapshot.menu
        if (!menu) throw new Error('Cannot open a diagram item submenu without a selected item')
        this.setMenu({ ...menu, submenu: { anchorElement, kind } })
    }

    closeItemSubmenu() {
        const menu = this.snapshot.menu
        if (!menu?.submenu) return
        this.setMenu({ ...menu, submenu: null })
    }

    closeItemMenu() {
        this.setMenu(null)
    }

    setViewportScale(scale: number) {
        if (scale === this.viewportScale) return false

        this.viewportScale = scale
        this.dispatchEvent(new Event(VIEWPORT_SCALE_CHANGED_EVENT))

        return true
    }

    /** Root diagrams in load order, used to re-enter navigation when no active path is stored. */
    getRootDiagrams() {
        const { diagrams, roots } = this.snapshot.index

        return Object.values(roots).flat().map((id) => diagrams[id])
    }

    getSavedChildren(diagramId: string, itemId: string) {
        const actionGroups = this.snapshot.index.children[diagramId]?.[itemId] ?? {}

        return Object.values(actionGroups).flatMap((ids) => ids.map((id) => this.snapshot.index.diagrams[id]))
    }

    async availableDiagramPaths() {
        const { project, storage } = this.requireBinding();
        const files = await storage.listRepositoryFiles(project);

        return new Set(files);
    }

    async navigateToSavedDiagram(diagramId: string) {
        this.requireReady()
        if (!this.snapshot.index.diagrams[diagramId]) throw new Error(`Unknown diagram: ${diagramId}`)
        this.setRootMenu(null)
        await this.applyActivePath(pathToDiagram(this.snapshot.index, diagramId))
    }

    async navigateToCrumb(index: number) {
        this.requireReady()
        if (!Number.isInteger(index) || index < 0 || index >= this.snapshot.index.activePath.length) {
            throw new Error(`Invalid diagram breadcrumb index: ${index}`)
        }
        await this.applyActivePath(this.snapshot.index.activePath.slice(0, index + 1))
    }

    async navigateBack() {
        this.requireReady()
        if (this.snapshot.index.activePath.length <= 1) return
        await this.applyActivePath(this.snapshot.index.activePath.slice(0, -1))
    }

    setFormattingScale(field: DiagramScaleField, value: number) {
        const source = this.requireFormattingSource()
        source.diagram.formatting = withDiagramScale(source.diagram, field, value)
        if (field === 'boxScalePercent' || field === 'spacingScalePercent') {
            this.setCurrentDiagram(layout(source.diagram))
        }
        this.dispatchEvent(new Event(formattingScaleChangedEvent(field)))
        this.scheduleCurrentFormatting(source)
    }

    setNodeRoleFormatting(role: DiagramRole, value: DiagramNodeRoleFormatting) {
        const source = this.requireFormattingSource()
        source.diagram.formatting = withNodeRoleFormatting(source.diagram, role, value)
        this.dispatchEvent(new Event(formattingCategoryChangedEvent('nodeRole', role)))
        this.scheduleCurrentFormatting(source)
    }

    setConnectionKindFormatting(kind: DiagramEdgeKind, value: DiagramConnectionKindFormatting) {
        const source = this.requireFormattingSource()
        source.diagram.formatting = withConnectionKindFormatting(source.diagram, kind, value)
        this.dispatchEvent(new Event(formattingCategoryChangedEvent('connectionKind', kind)))
        this.scheduleCurrentFormatting(source)
    }

    setLegendEntryFormatting(legendEntryId: string, value: DiagramLegendEntryFormatting) {
        const source = this.requireFormattingSource()
        source.diagram.formatting = withLegendEntryFormatting(source.diagram, legendEntryId, value)
        this.dispatchEvent(new Event(formattingCategoryChangedEvent('legendEntry', legendEntryId)))
        this.scheduleCurrentFormatting(source)
    }

    /** Queues canonical edited data and index under one stable copy identity. */
    async queueEditedDiagramCopy(request: SaveEditedDiagramCopyRequest, onPersisted: (record: DiagramRecord) => void) {
        const binding = this.requireBinding()
        this.requireReady()
        const activeSourceRecord = this.sourceSnapshot?.record
        if (!activeSourceRecord || activeSourceRecord.id !== request.sourceRecord.id) {
            throw new Error('Cannot save an edited diagram after its source changed')
        }
        const diagram = parseDiagramData(request.content)
        const title = diagram.meta.title
        const copyRecord = request.savedRecord ?? await this.createCopyRecord(binding, request.sourceRecord, title)
        const currentRecord = request.savedRecord ? this.snapshot.index.diagrams[request.savedRecord.id] : null
        if (request.savedRecord && (!currentRecord || currentRecord.sourceDiagramId !== request.sourceRecord.id)) {
            throw new Error(`Saved diagram copy is not indexed for source ${request.sourceRecord.id}`)
        }
        const path = await this.copyPathForTitle(binding, title, copyRecord.id, request.savedRecord?.path ?? copyRecord.path)
        const record = { ...copyRecord, label: title, path }
        const index = request.savedRecord
            ? { ...this.snapshot.index, diagrams: { ...this.snapshot.index.diagrams, [record.id]: record } }
            : addCopyRecord(this.snapshot.index, request.sourceRecord, record)
        validateDiagramPaths(index, binding.config.diagramsFolder)
        const sourcePath = request.savedRecord?.path ?? record.path
        const file = { content: request.content, path: record.path }
        this.dependencies.scheduleDiagramCommit(record.id, sourcePath, file, DIAGRAM_COPY_COMMIT_MESSAGE, () => {
            this.pendingCopyRecordsBySourceId.delete(request.sourceRecord.id)
            this.setIndex(index)
            onPersisted(record)
        })
        this.scheduleIndexCommit(index)

        return record
    }

    async flushQueuedDiagrams() {
        await this.dependencies.flushCommits()
    }

    /** Persists one empty root diagram and publishes it only after both files flush. */
    async createEmptyDiagram(choice: EmptyDiagramChoice) {
        const binding = this.requireBinding()
        this.requireReady()
        this.dependencies.requireWritable()
        const diagram = createEmptyDiagramData(choice)
        const content = serializeDiagramData(diagram)
        const record = await this.createEmptyDiagramRecord(binding, choice)
        const index = addRecord(this.snapshot.index, record)
        validateDiagramPaths(index, binding.config.diagramsFolder)
        this.dependencies.scheduleCommit({ content, path: record.path }, EMPTY_DIAGRAM_COMMIT_MESSAGE)
        this.scheduleIndexCommit(index)
        await this.dependencies.flushCommits()
        this.navigationToken += 1
        const sourceSnapshot = { diagram, record }
        this.applySnapshot(
            { ...this.snapshot, currentDiagram: layout(diagram), currentDiagramError: null, index, menu: null, popup: null },
            sourceSnapshot,
        )

        return record
    }

    private readonly handleRunEvent = (event: ActionRunEvent) => {
        if (event.type !== 'run' || event.output?.kind !== 'diagram') return
        if (event.context.kind !== 'diagram') return
        if (event.status !== 'completed' && event.status !== 'okButNotAfter') return
        if (this.processedRunIds.has(event.runId)) return
        this.processedRunIds.add(event.runId)
        if (!event.diagramPath) {
            this.dependencies.reportError(new Error('Completed diagram action returned no diagram path'), 'Diagram was not created')

            return
        }

        void this.recordCompletedRun(event).catch((error: unknown) => {
            this.dependencies.reportError(error, 'Diagram output could not be stored')
        })
    }

    private async load() {
        const binding = this.requireBinding()
        this.applySnapshot({ ...initialSnapshot(), legend: this.snapshot.legend, status: 'loading' })
        try {
            const index = await loadDiagramIndex(binding)
            validateDiagramPaths(index, binding.config.diagramsFolder)
            const { sourceSnapshot, ...activeDiagram } = await loadActiveDiagram(binding, index)
            this.applySnapshot(
                { ...activeDiagram, error: null, index, legend: this.snapshot.legend, menu: null, popup: null, status: 'ready' },
                sourceSnapshot,
            )
            await this.restorePendingCreation(binding, index, sourceSnapshot, this.navigationToken)
        } catch (error) {
            this.loadPromise = null
            this.applySnapshot({ ...initialSnapshot(), error: errorMessage(error), legend: this.snapshot.legend, status: 'error' })
            this.dependencies.reportError(error, 'Diagram index could not be loaded')
        }
    }

    private async recordCompletedRun(event: Extract<ActionRunEvent, { type: 'run' }>) {
        const binding = this.requireBinding()
        this.requireReady()
        const diagramPath = normalizeSlashes(event.diagramPath as string)
        if (!isPathInsideDiagramsFolder(diagramPath, binding.config.diagramsFolder)) {
            throw new Error(`Diagram output path must stay inside configured diagrams folder: ${diagramPath}`)
        }
        if (!isDiagramDataPath(diagramPath)) throw new Error(`Diagram output path must identify a JSON file: ${diagramPath}`)
        const { diagram, positionedDiagram } = await loadDiagram(binding, diagramPath)
        const action = this.dependencies.loadActions().find(({ id }) => id === event.rootActionId)
        if (!action) throw new Error(`Diagram action no longer exists: ${event.rootActionId}`)
        const { context } = event
        if (context.type !== 'root' && context.type !== 'child') throw new Error('Diagram action result has invalid context type')
        if (context.type === 'child' && (!context.diagramId || !context.diagramItemId || !context.parentNode)) {
            throw new Error('Child diagram result requires diagram, item, and parent-node values')
        }
        const record: DiagramRecord = {
            actionId: action.id,
            createdAt: this.dependencies.createTimestamp(),
            id: this.dependencies.createId(),
            label: context.type === 'child' ? context.parentNode as string : action.label,
            ...(context.type === 'child' ? {
                parent: {
                    diagramId: context.diagramId as string,
                    itemId: context.diagramItemId as string,
                    itemLabel: context.parentNode as string,
                },
            } : {}),
            path: diagramPath,
        }
        const index = addRecord(this.snapshot.index, record)
        await this.persistIndex(index)
        this.navigationToken += 1
        const sourceSnapshot = { diagram, record }
        this.applySnapshot(
            { ...this.snapshot, currentDiagram: positionedDiagram, currentDiagramError: null, index, menu: null, popup: null },
            sourceSnapshot,
        )
        this.dependencies.showDiagrams()
    }

    private async createCopyRecord(binding: DiagramProjectBinding, sourceRecord: DiagramRecord, title: string) {
        const pendingRecord = this.pendingCopyRecordsBySourceId.get(sourceRecord.id)
        if (pendingRecord) return pendingRecord

        const repositoryPaths = new Set((await binding.storage.listRepositoryFiles(binding.project)).map(normalizedPathKey))
        Object.values(this.snapshot.index.diagrams).forEach(({ path }) => repositoryPaths.add(normalizedPathKey(path)))
        for (let attempt = 0; attempt < MAXIMUM_COPY_PATH_ATTEMPTS; attempt += 1) {
            const id = this.dependencies.createId()
            const path = diagramCopyPath(title, binding.config.diagramsFolder, id)
            if (this.snapshot.index.diagrams[id] || repositoryPaths.has(normalizedPathKey(path))) continue

            const record: DiagramRecord = {
                actionId: sourceRecord.actionId,
                createdAt: this.dependencies.createTimestamp(),
                id,
                label: title,
                ...(sourceRecord.parent ? { parent: sourceRecord.parent } : {}),
                path,
                sourceDiagramId: sourceRecord.id,
            }
            this.pendingCopyRecordsBySourceId.set(sourceRecord.id, record)

            return record
        }

        throw new Error(`Could not generate a collision-free copy path for diagram ${sourceRecord.id}`)
    }

    private async copyPathForTitle(binding: DiagramProjectBinding, title: string, id: string, currentPath: string | null) {
        const preferredPath = diagramCopyPath(title, binding.config.diagramsFolder, id)
        if (normalizedPathKey(preferredPath) === normalizedPathKey(currentPath ?? '')) return preferredPath
        const occupied = new Set((await binding.storage.listRepositoryFiles(binding.project)).map(normalizedPathKey))
        Object.values(this.snapshot.index.diagrams).forEach(({ path }) => occupied.add(normalizedPathKey(path)))
        for (let attempt = 0; attempt < MAXIMUM_COPY_PATH_ATTEMPTS; attempt += 1) {
            const suffix = attempt === 0 ? '' : `-${attempt + 1}`
            const path = diagramCopyPath(title, binding.config.diagramsFolder, id, suffix)
            if (normalizedPathKey(path) === normalizedPathKey(currentPath ?? '') || !occupied.has(normalizedPathKey(path))) return path
        }

        throw new Error(`Could not generate a collision-free copy path for diagram ${id}`)
    }

    private async createEmptyDiagramRecord(binding: DiagramProjectBinding, choice: EmptyDiagramChoice) {
        const repositoryPaths = new Set((await binding.storage.listRepositoryFiles(binding.project)).map(normalizedPathKey))
        Object.values(this.snapshot.index.diagrams).forEach(({ path }) => repositoryPaths.add(normalizedPathKey(path)))
        const normalizedFolder = normalizeSlashes(binding.config.diagramsFolder).replace(/^\/+|\/+$/gu, '')
        for (let attempt = 0; attempt < MAXIMUM_EMPTY_DIAGRAM_PATH_ATTEMPTS; attempt += 1) {
            const id = this.dependencies.createId()
            const path = `${normalizedFolder}/${choice.id}-${id}.json`
            if (this.snapshot.index.diagrams[id] || repositoryPaths.has(normalizedPathKey(path))) continue

            return {
                actionId: USER_CREATED_DIAGRAM_GROUP_KEY,
                createdAt: this.dependencies.createTimestamp(),
                id,
                label: choice.title,
                pendingImplementation: true,
                path,
            }
        }

        throw new Error(`Could not generate a collision-free path for new ${choice.label} diagram`)
    }

    /** Shows the requested path once its JSON resolves, discarding results of superseded navigations. */
    private async applyActivePath(activePath: string[]) {
        const binding = this.requireBinding()
        const index = { ...this.snapshot.index, activePath }
        const targetRecord = index.diagrams[activePath.at(-1) ?? '']
        const session = this.dependencies.getEditSession()
        if (session.read.getDirtySnapshot() && session.read.getSessionSnapshot()?.sourceDiagramId !== targetRecord?.id) {
            throw new Error('Save or discard current diagram changes before opening another diagram')
        }
        this.navigationToken += 1
        const token = this.navigationToken
        const { sourceSnapshot, ...activeDiagram } = await loadActiveDiagram(binding, index)
        if (token !== this.navigationToken) return
        if (session.read.getDirtySnapshot() && session.read.getSessionSnapshot()?.sourceDiagramId !== targetRecord?.id) {
            throw new Error('Save or discard current diagram changes before opening another diagram')
        }

        this.applySnapshot({ ...this.snapshot, ...activeDiagram, index, menu: null }, sourceSnapshot)
        this.scheduleIndexCommit(index)
        await this.restorePendingCreation(binding, index, sourceSnapshot, token)
    }

    private async restorePendingCreation(
        binding: DiagramProjectBinding,
        index: DiagramIndex,
        sourceSnapshot: DiagramViewSourceSnapshot | null,
        token: number,
    ) {
        if (!sourceSnapshot) return
        const { record: sourceRecord } = sourceSnapshot
        if (!sourceRecord.pendingImplementation || sourceRecord.parent || this.dependencies.isReadOnly()) return
        const session = this.dependencies.getEditSession()
        if (session.read.getSessionSnapshot()?.sourceDiagramId === sourceRecord.id) return
        const savedRecord = (index.roots[sourceRecord.actionId] ?? [])
            .map((id) => index.diagrams[id])
            .filter(({ sourceDiagramId }) => sourceDiagramId === sourceRecord.id)
            .at(-1) ?? null
        try {
            const savedDiagram = savedRecord ? (await loadDiagram(binding, savedRecord.path)).diagram : null
            if (token !== this.navigationToken) return
            if (savedDiagram && savedDiagram.meta.type !== sourceSnapshot.diagram.meta.type) {
                throw new Error(`Saved diagram copy has a different type: ${savedRecord?.id}`)
            }
            session.restoreCreation(sourceRecord.id, savedDiagram, savedRecord)
        } catch (error) {
            if (token !== this.navigationToken) return
            this.applySnapshot({ ...this.snapshot, currentDiagram: null, currentDiagramError: errorMessage(error) }, null)
            this.dependencies.reportError(error, 'Diagram edit could not be restored')
        }
    }

    /** Queues the index in the shared commit batch and waits for it to reach the repository. */
    private async persistIndex(index: DiagramIndex) {
        this.scheduleIndexCommit(index)
        await this.dependencies.flushCommits()
    }

    private scheduleIndexCommit(index: DiagramIndex) {
        const binding = this.requireBinding()
        const file = { content: serializeDiagramIndex(index), path: diagramIndexPath(binding.config.diagramsFolder) }
        this.dependencies.scheduleCommit(file, DIAGRAM_INDEX_COMMIT_MESSAGE)
    }

    private requireBinding() {
        if (!this.binding) throw new Error('Diagram view is not bound to a project')

        return this.binding
    }

    private requireFormattingSource() {
        this.requireReady()
        if (!this.sourceSnapshot) throw new Error('Cannot format without an active diagram')

        return this.sourceSnapshot
    }

    private scheduleCurrentFormatting(source: DiagramViewSourceSnapshot) {
        const content = serializeDiagramData(source.diagram)
        this.dependencies.scheduleCommit({ content, path: source.record.path }, DIAGRAM_FORMATTING_COMMIT_MESSAGE)
    }

    private requireReady() {
        if (this.snapshot.status !== 'ready') throw new Error('Diagram view is not ready')
    }

    private setCurrentDiagram(currentDiagram: PositionedDiagramData | null) {
        if (this.snapshot.currentDiagram === currentDiagram) return

        this.snapshot.currentDiagram = currentDiagram
        this.dispatchEvent(new Event(CURRENT_DIAGRAM_CHANGED_EVENT))
    }

    private setCurrentSelection(selection: CurrentDiagramSelection | null) {
        const previousSelection = this.currentSelection
        if (
            previousSelection?.objectKind === selection?.objectKind
            && previousSelection?.activeDiagramId === selection?.activeDiagramId
            && previousSelection?.itemId === selection?.itemId
            && previousSelection?.itemLabel === selection?.itemLabel
        ) return
        this.currentSelection = selection
        if (previousSelection) {
            this.dispatchEvent(new Event(currentSelectionChangedEvent(previousSelection.objectKind, previousSelection.itemId)))
        }
        if (selection) this.dispatchEvent(new Event(currentSelectionChangedEvent(selection.objectKind, selection.itemId)))
        this.dispatchEvent(new Event(CURRENT_SELECTED_ITEM_CHANGED_EVENT))
    }

    private setCurrentDiagramError(currentDiagramError: string | null) {
        if (this.snapshot.currentDiagramError === currentDiagramError) return

        this.snapshot.currentDiagramError = currentDiagramError
        this.dispatchEvent(new Event(CURRENT_DIAGRAM_ERROR_CHANGED_EVENT))
    }

    private setError(error: string | null) {
        if (this.snapshot.error === error) return

        this.snapshot.error = error
        this.dispatchEvent(new Event(ERROR_CHANGED_EVENT))
    }

    private setIndex(index: DiagramIndex) {
        if (this.snapshot.index === index) return

        this.snapshot.index = index
        this.dispatchEvent(new Event(INDEX_CHANGED_EVENT))
    }

    private setLegendCollapsed(collapsed: boolean) {
        if (this.snapshot.legend.collapsed === collapsed) return

        this.snapshot.legend.collapsed = collapsed
        this.dispatchEvent(new Event(LEGEND_COLLAPSED_CHANGED_EVENT))
    }

    private setLegendPosition(position: DiagramLegendPosition | null) {
        const currentPosition = this.snapshot.legend.position
        if (currentPosition === position) return
        if (currentPosition && position && currentPosition.left === position.left && currentPosition.top === position.top) return

        this.snapshot.legend.position = position
        this.dispatchEvent(new Event(LEGEND_POSITION_CHANGED_EVENT))
    }

    private setMenu(menu: DiagramMenuState | null) {
        if (this.snapshot.menu === menu) return

        this.snapshot.menu = menu
        this.dispatchEvent(new Event(MENU_CHANGED_EVENT))
    }

    private setPopup(popup: DiagramPopupState | null) {
        if (this.snapshot.popup === popup) return

        this.snapshot.popup = popup
        this.dispatchEvent(new Event(POPUP_CHANGED_EVENT))
    }

    private createPopupState(anchorElement: HTMLElement, context: ActionContext, initialActionId?: string) {
        return {
            anchorElement,
            context,
            id: this.dependencies.createPopupId(),
            ...(initialActionId ? { initialActionId } : {}),
        }
    }

    private setRootMenu(rootMenu: DiagramRootMenuState | null) {
        if (this.rootMenu === rootMenu) return

        this.rootMenu = rootMenu
        this.dispatchEvent(new Event(ROOT_MENU_CHANGED_EVENT))
    }

    private setStatus(status: DiagramViewSnapshot['status']) {
        if (this.snapshot.status === status) return

        this.snapshot.status = status
        this.dispatchEvent(new Event(STATUS_CHANGED_EVENT))
    }

    private applySnapshot(snapshot: DiagramViewSnapshot, sourceSnapshot: DiagramViewSourceSnapshot | null = this.sourceSnapshot) {
        const activeDiagramChanged = sourceSnapshot?.record.id !== this.sourceSnapshot?.record.id
        const sourceChanged = sourceSnapshot !== this.sourceSnapshot
        this.sourceSnapshot = sourceSnapshot
        if (activeDiagramChanged) this.resetViewportScale()
        if (sourceChanged) this.setCurrentSelection(null)
        if (sourceChanged) this.dispatchEvent(new Event('sourceChanged'))
        this.setCurrentDiagram(snapshot.currentDiagram)
        this.setCurrentDiagramError(snapshot.currentDiagramError)
        this.setError(snapshot.error)
        this.setIndex(snapshot.index)
        this.setLegendCollapsed(snapshot.legend.collapsed)
        this.setLegendPosition(snapshot.legend.position)
        this.setMenu(snapshot.menu)
        this.setPopup(snapshot.popup)
        this.setStatus(snapshot.status)
    }

    private resetViewportScale() {
        if (this.viewportScale === DEFAULT_DIAGRAM_ZOOM) return

        this.viewportScale = DEFAULT_DIAGRAM_ZOOM
        this.dispatchEvent(new Event(VIEWPORT_SCALE_CHANGED_EVENT))
    }

    private subscribe(eventType: string, listener: EventListener) {
        this.addEventListener(eventType, listener)

        return () => this.removeEventListener(eventType, listener)
    }
}

export const diagramViewService = register('diagramViewService', new DiagramViewService())
