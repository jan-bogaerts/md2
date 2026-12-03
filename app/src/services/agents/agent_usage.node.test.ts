import { describe, expect, it } from 'vitest'
import type { AgentConversation, AgentTokenUsage, Card, ProjectSnapshot } from '../../data/data_types'
import {
    actionCardAgentTokenUsage,
    cardAgentTokenUsage,
    conversationFileChangeUsage,
    projectAgentTokenUsage,
} from './agent_usage'
import { createAgentTokenUsageSummary, legacySummaryUsage } from '../../../../shared/agent_token_usage_summary.mjs'

function usage(
    inputTokens: number,
    cachedInputTokens: number,
    outputTokens: number,
    reasoningTokens: number,
    costUsd?: number,
): AgentTokenUsage {
    return {
        cachedInputTokens,
        ...(costUsd === undefined ? {} : { costUsd }),
        inputTokens,
        outputTokens,
        reasoningTokens,
        totalTokens: inputTokens + cachedInputTokens + outputTokens + reasoningTokens,
    }
}

function card(path: string, usages: Array<AgentTokenUsage | undefined>): Card {
    const agentConversations = usages.map((agentUsage, index) => ({
        actionId: null,
        cardInternalId: path,
        cardPath: path,
        completedAt: 'now',
        entries: [],
        hasExplicitTitle: true,
        id: `conversation-${index}`,
        path: `logs/${index}.json`,
        providerSessions: [],
        startedAt: 'now',
        status: 'completed',
        title: 'Run',
        viewed: true,
        ...(agentUsage ? { usage: agentUsage } : {}),
    } satisfies AgentConversation))

    return {
        agentConversationErrors: [],
        agentConversations,
        content: '',
        header: {
            affects: [], after: null, agentLogReferences: [], changedFiles: [], author: null, id: path, internalId: path,
            owner: null, policy: {}, references: [], status: 'done', title: path,
        },
        hasFrontmatter:true,
        isActive: !path.includes('/history/'),
        path,
    }
}

describe('agent usage aggregation', () => {
    it('sums known completed patches and marks a conversation with uncounted changes incomplete', () => {
        const conversation = card('design/F-1.md', [undefined]).agentConversations[0]
        conversation.status = 'failed'
        conversation.entries = [
            {
                content: 'add: generated/new-file.txt\nupdate: app/existing.txt', deletions: 0, id: 'file-1', insertions: 141, kind: 'event',
                providerItemId: 'file-1', status: 'completed', timestamp: 'first', type: 'fileChange',
            },
            {
                content: 'add: first.txt\nadd: second.txt\nadd: third.txt', deletions: 0, id: 'file-2', insertions: 203, kind: 'event',
                providerItemId: 'file-2', status: 'completed', timestamp: 'second', type: 'fileChange',
            },
            {
                content: 'still running', deletions: 8, id: 'file-3', insertions: 8, kind: 'event',
                providerItemId: 'file-3', status: 'inProgress', timestamp: 'third', type: 'fileChange',
            },
            {
                content: 'missing diff counts', id: 'file-4', kind: 'event', providerItemId: 'file-4',
                status: 'completed', timestamp: 'fourth', type: 'fileChange',
            },
        ]

        expect(conversationFileChangeUsage(conversation)).toEqual({ complete: false, deletions: 0, insertions: 344 })
        expect(conversationFileChangeUsage({ ...conversation, entries: [] })).toBeNull()
        expect(conversationFileChangeUsage(null)).toBeNull()
    })

    it('sums only conversations matching both action and card', () => {
        const conversations = [
            ...card('design/F-1.md', [usage(10, 2, 3, 1), usage(20, 4, 6, 2)]).agentConversations,
            ...card('design/F-2.md', [usage(100, 0, 0, 0)]).agentConversations,
        ]
        conversations[0].actionId = 'implement'
        conversations[1].actionId = 'review'
        conversations[2].actionId = 'implement'

        expect(actionCardAgentTokenUsage(conversations, 'implement', 'design/F-1.md')).toEqual({
            cachedInputTokens: 2,
            inputTokens: 10,
            outputTokens: 3,
            reasoningTokens: 1,
            totalTokens: 16,
        })
    })

    it('sums every loaded conversation for a card and preserves reported cost', () => {
        const total = cardAgentTokenUsage(card('design/F-1.md', [usage(10, 2, 3, 1, 0.01), usage(20, 4, 6, 2), undefined]))

        expect(total).toEqual({
            cachedInputTokens: 6,
            costUsd: 0.01,
            inputTokens: 30,
            outputTokens: 9,
            reasoningTokens: 3,
            totalTokens: 48,
        })
    })

    it('returns zero for cards with no loaded or usage-bearing conversations', () => {
        expect(cardAgentTokenUsage(card('design/F-1.md', []))).toEqual({
            cachedInputTokens: 0,
            inputTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            totalTokens: 0,
        })
        expect(cardAgentTokenUsage(card('design/F-2.md', [undefined])).totalTokens).toBe(0)
    })

    it('uses persisted project and release totals while deriving current and archived detail', () => {
        const snapshot: ProjectSnapshot = {
            activeCards: [card('design/active/F-1.md', [usage(10, 2, 3, 1)])],
            backgroundCards: [
                card('design/records/releases/v1/F-2.md', [usage(20, 4, 6, 2, 0.02)]),
                card('design/records/releases/v1/nested/F-3.md', [usage(5, 1, 2, 0)]),
                card('design/records/releases/v2/F-4.md', [usage(30, 6, 9, 3)]),
                card('design/records/archived/F-6.md', [usage(7, 1, 2, 0)]),
                card('design/notes/F-5.md', [usage(999, 0, 0, 0)]),
            ],
            repositoryFiles: [],
            workingFolder: 'design/active',
        }

        const summary = createAgentTokenUsageSummary(legacySummaryUsage(500), {
            v1: legacySummaryUsage(100),
            v2: legacySummaryUsage(200),
        })
        const totals = projectAgentTokenUsage(snapshot, 'design/records/archived', summary)

        expect(totals.current.usage.totalTokens).toBe(16)
        expect(totals.archived.usage.totalTokens).toBe(10)
        expect(totals.releases.map(({ name, usage: releaseUsage }) => [name, releaseUsage.totalTokens])).toEqual([
            ['v1', 100],
            ['v2', 200],
        ])
        expect(totals.project).toEqual(legacySummaryUsage(500))
    })

    it('keeps project and release totals stable when released conversation detail loads', () => {
        const releasedCard = card('design/records/releases/v1/F-2.md', [usage(100, 20, 30, 10)])
        const summary = createAgentTokenUsageSummary(legacySummaryUsage(500), { v1: legacySummaryUsage(200) })
        const unloadedSnapshot: ProjectSnapshot = {
            activeCards: [],
            backgroundCards: [{ ...releasedCard, agentConversations: [] }],
            repositoryFiles: [],
            workingFolder: 'design/active',
        }
        const loadedSnapshot = { ...unloadedSnapshot, backgroundCards: [releasedCard] }

        expect(projectAgentTokenUsage(unloadedSnapshot, 'design/archived', summary).project.totalTokens).toBe(500)
        expect(projectAgentTokenUsage(loadedSnapshot, 'design/archived', summary).project.totalTokens).toBe(500)
        expect(projectAgentTokenUsage(loadedSnapshot, 'design/archived', summary).releases[0].usage.totalTokens).toBe(200)
    })
})
