import { describe, expect, it } from 'vitest'
import type { AgentConversation } from '../../../../data/data_types'
import type { ActionRunHistoryEntry, CommitReference } from '../../../../data/electron_action_bridge'
import { scopedActionUsage } from './action_usage_summary_data'

function conversation(id: string, totalTokens?: number): AgentConversation {
    return {
        actionId: 'implement',
        cardInternalId: 'card-1',
        cardPath: 'design/F-1.md',
        completedAt: 'now',
        entries: [],
        hasExplicitTitle: true,
        id,
        path: `logs/${id}.json`,
        providerSessions: [],
        startedAt: 'now',
        status: 'completed',
        title: id,
        viewed: true,
        ...(totalTokens === undefined ? {} : {
            usage: {
                cachedInputTokens: 0,
                inputTokens: totalTokens,
                outputTokens: 0,
                reasoningTokens: 0,
                totalTokens,
            },
        }),
    }
}

function commit(commitHash: string, insertions: number, deletions: number): CommitReference {
    return {
        actionId: 'implement',
        actionName: 'Implement',
        branch: 'main',
        commit: commitHash.padEnd(40, commitHash[0]),
        committedAt: 'now',
        deletions,
        filePaths: [],
        filesChanged: 1,
        insertions,
        repositoryRoot: 'C:/project',
    }
}

function historyEntry(rootConversationId: string, commits: CommitReference[]): ActionRunHistoryEntry {
    return {
        commits,
        completedAt: 'now',
        rootConversationId,
        startedAt: 'before',
        status: 'completed',
        type: 'agent',
    }
}

describe('scopedActionUsage', () => {
    it('keeps project action totals within the selected action and project scope', () => {
        const projectConversation = { ...conversation('project-1', 10), cardInternalId: null, cardPath: null }
        const otherAction = { ...conversation('other-action', 50), actionId: 'review', cardInternalId: null, cardPath: null }
        const cardConversation = conversation('card-1', 90)
        const liveConversation = { ...conversation('project-live', 15), cardInternalId: null, cardPath: null }

        const result = scopedActionUsage(
            [projectConversation, otherAction, cardConversation, liveConversation],
            { ...liveConversation, usage: { cachedInputTokens: 2, inputTokens: 13, outputTokens: 5, reasoningTokens: 0, totalTokens: 20 } },
            projectConversation,
            [],
            'implement',
            null,
        )

        expect(result.actionCard.tokens.totalTokens).toBe(30)
        expect(result.conversation?.tokens.totalTokens).toBe(10)
    })

    it('deduplicates live conversation by id in action/card totals', () => {
        const persistedConversation = conversation('conversation-1', 10)
        const liveConversation = conversation('conversation-1', 15)

        const result = scopedActionUsage(
            [persistedConversation, conversation('conversation-2', 20)],
            liveConversation,
            liveConversation,
            [],
            'implement',
            'card-1',
        )

        expect(result.actionCard.tokens.totalTokens).toBe(35)
        expect(result.conversation?.tokens.totalTokens).toBe(15)
    })

    it('sums completed file-change patches and returns zero for missing usage', () => {
        const displayedConversation = conversation('conversation-1')
        displayedConversation.entries = [
            {
                content: 'completed', deletions: 2, id: 'file-1', insertions: 3, kind: 'event',
                providerItemId: 'file-1', status: 'completed', timestamp: 'now', type: 'fileChange',
            },
            {
                content: 'pending', deletions: 8, id: 'file-2', insertions: 9, kind: 'event',
                providerItemId: 'file-2', status: 'inProgress', timestamp: 'later', type: 'fileChange',
            },
        ]

        const result = scopedActionUsage(
            [displayedConversation, conversation('conversation-2')],
            null,
            displayedConversation,
            [],
            'implement',
            'card-1',
        )

        expect(result.actionCard.changes).toEqual({ complete: true, deletions: 2, insertions: 3 })
        expect(result.conversation?.changes).toEqual({ complete: true, deletions: 2, insertions: 3 })
        expect(result.actionCard.tokens.totalTokens).toBe(0)
    })

    it('sums root, parallel child, and nested child file changes from one canonical conversation', () => {
        const displayedConversation = conversation('conversation-1')
        displayedConversation.entries = [
            {
                content: 'root', deletions: 1, id: 'root-file', insertions: 2, kind: 'event',
                providerItemId: 'file-1', status: 'completed', timestamp: 'first', type: 'fileChange',
            },
            {
                content: 'first child', deletions: 3, id: 'first-child-file', insertions: 5, kind: 'event',
                parentItemId: 'activity-one', providerItemId: 'thread-child-one:file-1',
                status: 'completed', timestamp: 'second', type: 'fileChange',
            },
            {
                content: 'second child', deletions: 7, id: 'second-child-file', insertions: 11, kind: 'event',
                parentItemId: 'activity-two', providerItemId: 'thread-child-two:file-1',
                status: 'completed', timestamp: 'third', type: 'fileChange',
            },
            {
                content: 'nested child', deletions: 13, id: 'nested-child-file', insertions: 17, kind: 'event',
                parentItemId: 'thread-child-one:activity-nested', providerItemId: 'thread-grandchild:file-1',
                status: 'completed', timestamp: 'fourth', type: 'fileChange',
            },
        ]

        const result = scopedActionUsage(
            [displayedConversation],
            null,
            displayedConversation,
            [],
            'implement',
            'card-1',
        )

        expect(result.conversation?.changes).toEqual({ complete: true, deletions: 24, insertions: 35 })
        expect(result.actionCard.changes).toEqual({ complete: true, deletions: 24, insertions: 35 })
    })

    it('reports a present zero-total file-change count instead of absence', () => {
        const displayedConversation = conversation('conversation-1')
        displayedConversation.entries = [{
            content: 'no-op edit', deletions: 0, id: 'file-1', insertions: 0, kind: 'event',
            providerItemId: 'file-1', status: 'completed', timestamp: 'now', type: 'fileChange',
        }]

        const result = scopedActionUsage([displayedConversation], null, displayedConversation, [], 'implement', 'card-1')

        expect(result.conversation?.changes).toEqual({ complete: true, deletions: 0, insertions: 0 })
        expect(result.actionCard.changes).toEqual({ complete: true, deletions: 0, insertions: 0 })
    })

    it('preserves known counts while marking scopes with an uncounted completed change incomplete', () => {
        const displayedConversation = conversation('conversation-1')
        displayedConversation.entries = [
            {
                content: 'counted', deletions: 2, id: 'file-1', insertions: 3, kind: 'event',
                providerItemId: 'file-1', status: 'completed', timestamp: 'now', type: 'fileChange',
            },
            {
                content: 'uncounted', id: 'file-2', kind: 'event', providerItemId: 'file-2',
                status: 'completed', timestamp: 'later', type: 'fileChange',
            },
        ]

        const result = scopedActionUsage(
            [displayedConversation], null, displayedConversation, [], 'implement', 'card-1',
        )

        expect(result.conversation?.changes).toEqual({ complete: false, deletions: 2, insertions: 3 })
        expect(result.actionCard.changes).toEqual({ complete: false, deletions: 2, insertions: 3 })
    })

    it('returns null changes when no conversation in scope reported a file change', () => {
        const displayedConversation = conversation('conversation-1')

        const result = scopedActionUsage(
            [displayedConversation, conversation('conversation-2')],
            null,
            displayedConversation,
            [],
            'implement',
            'card-1',
        )

        expect(result.actionCard.changes).toBeNull()
        expect(result.conversation?.changes).toBeNull()
    })

    it('matches conversation commits only through rootConversationId', () => {
        const displayedConversation = conversation('conversation-1', 10)
        const matchingCommit = commit('abc1234', 5, 2)
        const otherCommit = commit('def5678', 9, 4)
        const history = [
            historyEntry(displayedConversation.id, [matchingCommit]),
            historyEntry('conversation-2', [otherCommit]),
        ]

        const result = scopedActionUsage(
            [displayedConversation],
            null,
            displayedConversation,
            history,
            'implement',
            'card-1',
        )

        expect(result.conversation?.lines).toMatchObject({ deletions: 2, insertions: 5 })
        expect(result.conversation?.lines.commits).toEqual([matchingCommit])
        expect(result.actionCard.lines).toMatchObject({ deletions: 6, insertions: 14 })
    })

    it('marks conversation values unavailable when no conversation is displayed', () => {
        const result = scopedActionUsage([], null, null, [], 'implement', 'card-1')

        expect(result.conversation).toBeNull()
        expect(result.actionCard.changes).toBeNull()
        expect(result.actionCard.lines).toMatchObject({ commits: [], deletions: 0, filesChanged: 0, insertions: 0 })
        expect(result.actionCard.tokens.totalTokens).toBe(0)
    })
})
