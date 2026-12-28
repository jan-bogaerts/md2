const CODEX_WINDOW_IDS = ['primary', 'secondary'];
// Codex reports reset times in Unix seconds; anything below this is not a millisecond timestamp.
const UNIX_MILLISECONDS_THRESHOLD = 1_000_000_000_000;
const MILLISECONDS_PER_SECOND = 1000;

/** Codex reset times arrive in seconds; md2 works in milliseconds. Non-numbers pass through for validation. */
function codexResetMilliseconds(resetsAt) {
    if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) return resetsAt;

    return resetsAt < UNIX_MILLISECONDS_THRESHOLD ? resetsAt * MILLISECONDS_PER_SECOND : resetsAt;
}

/** Canonical reset observations of one Codex account snapshot, used by reset-triggered schedules. */
function codexResetObservations(snapshot) {
    if (!snapshot || snapshot.available !== true || typeof snapshot.accountId !== 'string' || !snapshot.accountId
        || !Array.isArray(snapshot.buckets)) return [];
    const observations = [];
    for (const bucket of snapshot.buckets) {
        if (!bucket || typeof bucket.limitId !== 'string' || bucket.limitId.length === 0) continue;
        for (const windowId of CODEX_WINDOW_IDS) {
            const resetsAt = codexResetMilliseconds(bucket[windowId]?.resetsAt);
            if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) continue;
            observations.push({ accountId: snapshot.accountId, agent: 'codex', limitId: bucket.limitId, resetsAt, windowId });
        }
    }

    return observations;
}

/** Account windows recorded in the usage metrics; null when the snapshot is malformed. */
function codexMetricWindows(snapshot) {
    if (!Array.isArray(snapshot.buckets)) return null;
    const windows = [];
    for (const bucket of snapshot.buckets) {
        if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return null;
        if (typeof bucket.limitId !== 'string' || bucket.limitId.length === 0) return null;
        for (const windowId of CODEX_WINDOW_IDS) {
            const window = bucket[windowId];
            if (window === null || window === undefined) continue;
            if (typeof window !== 'object' || Array.isArray(window)) return null;
            const { usedPercent, windowDurationMins } = window;
            const resetsAt = codexResetMilliseconds(window.resetsAt);
            windows.push({ limitId: bucket.limitId, resetsAt, usedPercent, windowDurationMinutes: windowDurationMins, windowId });
        }
    }

    return windows;
}

module.exports = { codexMetricWindows, codexResetMilliseconds, codexResetObservations };
