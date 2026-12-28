const { AntigravityUsagePoller } = require('../antigravity_usage_poller');

const FIVE_HOURS_MINUTES = 300;
const WEEK_MINUTES = 10_080;

function currentWindows(snapshot) {
    if (!snapshot?.available || !snapshot.accountId || !Array.isArray(snapshot.windows)) return [];

    return snapshot.windows.filter(({ resetsAt }) => Number.isFinite(resetsAt) && resetsAt > snapshot.observedAt);
}

function metricWindows(snapshot) {
    return currentWindows(snapshot).flatMap(({ limitId, id, resetsAt, usedPercent }) => {
        if (usedPercent === null) return [];
        const windowDurationMinutes = /week|7.day/iu.test(id) ? WEEK_MINUTES : /5.hour|5h/iu.test(id) ? FIVE_HOURS_MINUTES : null;
        if (!windowDurationMinutes) {
            console.warn('Antigravity quota window has no known duration and is not recorded in project history', id);
            return [];
        }

        return [{ limitId, windowId: id, resetsAt, usedPercent, windowDurationMinutes }];
    });
}

function resetObservations(snapshot) {
    return currentWindows(snapshot).map(({ limitId, id, resetsAt }) => ({accountId: snapshot.accountId, agent: 'antigravity', limitId, windowId: id, resetsAt}));
}

async function publishRuntimeEvent(services, accountId, event, recordUsage) {
    const runtime = services.antigravityRuntimeService;
    if (!runtime?.publish(accountId, event) || !recordUsage) return;
    const snapshot = runtime.getSnapshot(accountId);
    if (metricWindows(snapshot).length > 0) await services.usageMetricsService?.recordAccountUsage('antigravity', snapshot);
}

const antigravityUsage = {
    createUsagePoller: (options) => new AntigravityUsagePoller(options),
    metricWindows, pollMode: 'repeating', publishRuntimeEvent, resetObservations, runtimeServiceName: 'antigravityRuntimeService',
};

module.exports = { antigravityUsage };
