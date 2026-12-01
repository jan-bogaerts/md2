import type { ActionContext } from '../../data/action_context'
import { useActiveCards } from './use_active_cards'
import { useBackgroundCards } from './use_background_cards'

/** Resolves current card data for a leaf bound to a stable action context. */
export function useActionContextCard(context: ActionContext) {
    const activeCards = useActiveCards()
    const backgroundCards = useBackgroundCards()
    const cards = [...activeCards, ...backgroundCards]
    const card = context.cardInternalId
        ? cards.find(({ header }) => header.internalId === context.cardInternalId) ?? null
        : cards.find(({ path }) => path === context.file) ?? null

    return { card, cardPath: card?.path ?? context.file ?? null }
}
