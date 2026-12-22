/** Release cannot start while final-column cards have assigned worktrees. */
export class ReleaseBlockedByAssignedWorktreesError extends Error {
    readonly cardIds: string[];

    constructor(cardIds: string[]) {
        super(`Cannot complete release. Unassign worktrees from cards: ${cardIds.join(', ')}.`);
        this.name = 'ReleaseBlockedByAssignedWorktreesError';
        this.cardIds = cardIds;
    }
}
