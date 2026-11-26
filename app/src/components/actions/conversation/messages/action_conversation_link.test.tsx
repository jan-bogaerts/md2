import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionConversationLinkContext } from './action_conversation_link_context'

const mocks = vi.hoisted(() => ({
    openActionConversationLink: vi.fn(async () => undefined),
    routeActionConversationJsonLink: vi.fn(),
}))

vi.mock('./action_conversation_link_navigation', () => ({
    isLocalFileLink: (href: string) => !href.startsWith('http') && !href.startsWith('#'),
    openActionConversationLink: mocks.openActionConversationLink,
    routeActionConversationJsonLink: mocks.routeActionConversationJsonLink,
}))

import { ActionConversationLink } from './action_conversation_link'

describe('ActionConversationLink', () => {
    afterEach(() => cleanup())

    beforeEach(() => {
        mocks.openActionConversationLink.mockClear()
        mocks.routeActionConversationJsonLink.mockReset()
    })

    it('routes accepted JSON with card identity and clicked anchor', () => {
        mocks.routeActionConversationJsonLink.mockReturnValue(true)
        render(
            <ActionConversationLinkContext value="card-1">
                <ActionConversationLink href="design/actions/review.JSON">Review</ActionConversationLink>
            </ActionConversationLinkContext>,
        )
        const link = screen.getByRole('link', { name: 'Review' })

        expect(fireEvent.click(link)).toBe(false)
        expect(mocks.routeActionConversationJsonLink).toHaveBeenCalledWith('design/actions/review.JSON', 'card-1', link)
        expect(mocks.openActionConversationLink).not.toHaveBeenCalled()
    })

    it.each([
        'design/data.json?raw=true',
        'design/data.json#section',
        'design/note.md',
    ])('keeps generic local navigation when JSON routing declines %s', (href) => {
        mocks.routeActionConversationJsonLink.mockReturnValue(false)
        render(<ActionConversationLink href={href}>Open</ActionConversationLink>)

        expect(fireEvent.click(screen.getByRole('link', { name: 'Open' }))).toBe(false)
        expect(mocks.openActionConversationLink).toHaveBeenCalledWith(href, null)
    })

    it.each(['https://example.com/data.json', '#section'])(
        'keeps browser navigation for %s',
        (href) => {
            render(<ActionConversationLink href={href}>Open</ActionConversationLink>)

            expect(fireEvent.click(screen.getByRole('link', { name: 'Open' }))).toBe(true)
            expect(mocks.routeActionConversationJsonLink).not.toHaveBeenCalled()
            expect(mocks.openActionConversationLink).not.toHaveBeenCalled()
        },
    )
})
