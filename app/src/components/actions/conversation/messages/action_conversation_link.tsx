import { useContext, useState, type ComponentProps, type MouseEvent } from 'react'
import { Tooltip } from '@mui/material'
import { dialogService } from '../../../../services/dialog_service'
import {
    isLocalFileLink,
    openActionConversationLink,
    resolveActionConversationLinkTooltip,
    routeActionConversationJsonLink,
} from './action_conversation_link_navigation'
import { ActionConversationLinkContext } from './action_conversation_link_context'
import { INVALID_LOCAL_FILE_LINK_ERROR, isLocalFileLinkError } from '../../../../../../shared/local_file_link_errors.mjs'

type ActionConversationLinkProps = ComponentProps<'a'>

function isExternalWebLink(href: string) {
    return /^https?:\/\//iu.test(href) || href.startsWith('//')
}

/** Show expected link validation failures without telemetry; report everything else. */
function reportLinkOpenFailure(error: unknown, href: string) {
    if (isLocalFileLinkError(error, INVALID_LOCAL_FILE_LINK_ERROR)) {
        dialogService.displayError(error.message)
        return
    }

    dialogService.error(error, { fallbackMessage: `Local file link could not be opened: ${href}` })
}

/** Markdown anchor that routes local repository files without browser navigation. */
export function ActionConversationLink(props: ActionConversationLinkProps) {
    const { href, onClick, rel, target, title, ...anchorProps } = props
    const opensOutsideRenderer = !!href && isExternalWebLink(href)
    const cardInternalId = useContext(ActionConversationLinkContext)
    const [tooltipTitle, setTooltipTitle] = useState(title ?? href ?? '')

    const handleTooltipOpen = () => {
        if (title) setTooltipTitle(title)
        else if (href) setTooltipTitle(resolveActionConversationLinkTooltip(href, cardInternalId))
    }

    const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event)
        if (event.defaultPrevented || !href || !isLocalFileLink(href)) return

        event.preventDefault()
        event.stopPropagation()
        try {
            if (routeActionConversationJsonLink(href, cardInternalId, event.currentTarget)) return
        } catch (error) {
            reportLinkOpenFailure(error, href)
            return
        }

        void openActionConversationLink(href, cardInternalId).catch((error: unknown) => reportLinkOpenFailure(error, href))
    }

    const anchor = (
        <a
            {...anchorProps}
            href={href}
            onClick={handleClick}
            rel={opensOutsideRenderer ? 'noopener noreferrer' : rel}
            target={opensOutsideRenderer ? '_blank' : target}
        />
    )
    if (!href) return anchor

    return (
        <Tooltip describeChild onOpen={handleTooltipOpen} title={tooltipTitle}>
            {anchor}
        </Tooltip>
    )
}
