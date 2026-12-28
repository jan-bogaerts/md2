const CLAUDE_LIMIT_ID = 'default';
const CLAUDE_CALCULATION_WINDOW_ID = 'weekly';
const CLAUDE_WINDOW_DURATIONS = new Map([
    ['five_hour', 300],
    ['weekly', 10_080],
]);

/** Canonical reset observations of one Claude account snapshot, used by reset-triggered schedules. */
function claudeResetObservations(snapshot) {
    if (!snapshot || snapshot.available !== true || typeof snapshot.accountId !== 'string' || !snapshot.accountId
        || !Array.isArray(snapshot.windows)) return [];

    return snapshot.windows.flatMap((window) => {
        if (!window || typeof window.id !== 'string' || window.id.length === 0) return [];
        const { resetsAt } = window;
        if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) return [];

        return [{ accountId: snapshot.accountId, agent: 'claude', limitId: CLAUDE_LIMIT_ID, resetsAt, windowId: window.id }];
    });
}

/**
 * Only the calculation window is recorded in the usage metrics: a session window Claude reported
 * without a reset time must not discard the weekly measurement that came with it. Null when malformed.
 */
function claudeMetricWindows(snapshot) {
    if (!Array.isArray(snapshot.windows)) return null;
    const windows = [];
    for (const window of snapshot.windows) {
        const windowDurationMinutes = CLAUDE_WINDOW_DURATIONS.get(window?.id);
        if (!windowDurationMinutes) return null;
        if (window.id !== CLAUDE_CALCULATION_WINDOW_ID) continue;
        const { resetsAt, usedPercent } = window;
        windows.push({ limitId: CLAUDE_LIMIT_ID, resetsAt, usedPercent, windowDurationMinutes, windowId: window.id });
    }

    return windows;
}

module.exports = { claudeMetricWindows, claudeResetObservations };
