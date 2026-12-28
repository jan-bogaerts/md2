function quotaWindow(group, bucket) {
    if (!bucket || bucket.disabled) return [];
    const { id, name, window, remaining_fraction: fraction, remaining_amount: remaining, reset_time: reset } = bucket;
    if (typeof group !== 'string' || !group || !name || !window) return [];
    const amount = Number.isFinite(remaining) && remaining >= 0 ? remaining : null;
    const usedPercent = Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? (1 - fraction) * 100 : null;
    if (amount === null && usedPercent === null) return [];
    const timestamp = typeof reset === 'string' ? Date.parse(reset) : null;
    const resetsAt = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;

    return [{ group, limitId: `${group}:${id ?? name}`, name, id: window, remaining: amount, resetsAt, usedPercent }];
}

function groupWindows(group) {
    if (!Array.isArray(group?.buckets)) return [];

    return group.buckets.flatMap((bucket) => quotaWindow(group.name, bucket));
}

class AntigravityRuntimeService extends EventTarget {
    constructor() {
        super();
        this.snapshots = new Map();
    }

    getSnapshot(accountId) {
        return structuredClone(this.snapshots.get(accountId) ?? null);
    }

    subscribe(listener) {
        const onChange = (event) => listener(event.detail);
        this.addEventListener('limits', onChange);
        for (const id of this.snapshots.keys()) listener(this.getSnapshot(id));

        return () => this.removeEventListener('limits', onChange);
    }

    publish(accountId, { observedAt, payload }) {
        if (!accountId || !Number.isFinite(observedAt) || this.snapshots.get(accountId)?.observedAt >= observedAt) return false;
        const groups = payload?.command?.data?.groups;
        const windows = payload?.status === 'SUCCESS' && Array.isArray(groups) ? groups.flatMap(groupWindows) : [];
        const available = windows.length > 0;
        this.snapshots.set(accountId, { accountId, available, windows, observedAt });
        this.dispatchEvent(new CustomEvent('limits', { detail: this.getSnapshot(accountId) }));

        return available;
    }
}

module.exports = { AntigravityRuntimeService };
