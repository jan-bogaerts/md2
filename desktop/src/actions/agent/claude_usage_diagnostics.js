const { captureError } = require('../../integrations/telemetry');

const CLAUDE_USAGE_EXCERPT_MAX_CHARS = 600;
const CLAUDE_USAGE_EXCERPT_MAX_LINES = 12;
// The parse-failure report is sent once per run, so it carries the whole screen; this cap only guards
// against a runaway stdout. A terminal screen fits well within it.
const CLAUDE_USAGE_REPORT_SCREEN_MAX_CHARS = 8_000;
const CLAUDE_USAGE_LOG_TAG = '[claude:usage-poll]';

/**
 * Why a `/usage` poll produced no report. Each value names one failure path, so a console record
 * identifies which of them ran without needing the surrounding code.
 */
const CLAUDE_USAGE_POLL_REASONS = Object.freeze({
    hostDeadline: 'pty-host-deadline',
    ptyExitedWithoutReport: 'pty-exited-without-report',
    ptyFailed: 'pty-claude-failed',
    ptyLoginRequired: 'pty-login-required',
    ptyNoReadyMarker: 'pty-no-ready-marker',
    ptyOnboardingRequired: 'pty-onboarding-required',
    ptyReportTimeout: 'pty-report-timeout',
    ptyTrustScreenUnanswered: 'pty-trust-screen-unanswered',
    pollAborted: 'poll-aborted',
    runtimeListenerFailed: 'runtime-listener-failed',
    stdoutSpawnFailed: 'stdout-spawn-failed',
    stdoutUnparsed: 'stdout-unparsed',
    workerExitedWithoutReply: 'pty-worker-exited-without-reply',
    workerForkFailed: 'pty-worker-fork-failed',
});

// A failed poll repeats on an interval, so these reasons say "this run is broken" rather than "this
// attempt found nothing", and are the only ones worth an error-level record.
const CLAUDE_USAGE_ERROR_REASONS = new Set([
    CLAUDE_USAGE_POLL_REASONS.ptyFailed,
    CLAUDE_USAGE_POLL_REASONS.ptyLoginRequired,
    CLAUDE_USAGE_POLL_REASONS.ptyOnboardingRequired,
    CLAUDE_USAGE_POLL_REASONS.stdoutSpawnFailed,
    CLAUDE_USAGE_POLL_REASONS.runtimeListenerFailed,
    CLAUDE_USAGE_POLL_REASONS.workerForkFailed,
]);

/**
 * Keeps the tail of what Claude last showed, which is the part that says why a screen went
 * unrecognised. Bounded in both lines and characters: this runs on a repeating interval, and a full
 * screen dump per poll would bury the console.
 */
function usageScreenExcerpt(text) {
    if (typeof text !== 'string' || text.length === 0) return '';
    const lines = text.split('\n').filter((line) => line.trim().length > 0);
    const tail = lines.slice(-CLAUDE_USAGE_EXCERPT_MAX_LINES).join('\n');
    if (tail.length <= CLAUDE_USAGE_EXCERPT_MAX_CHARS) return tail;

    return `…${tail.slice(-CLAUDE_USAGE_EXCERPT_MAX_CHARS)}`;
}

/**
 * Keeps the whole report without blank lines, so the lines the parser rejected are always present.
 * Bounded from the start, because the usage windows come before the sections Claude appends.
 */
function usageReportScreen(text) {
    const screen = text.split('\n').filter((line) => line.trim().length > 0).join('\n');
    if (screen.length <= CLAUDE_USAGE_REPORT_SCREEN_MAX_CHARS) return screen;

    return `${screen.slice(0, CLAUDE_USAGE_REPORT_SCREEN_MAX_CHARS)}…`;
}

function createCompleteUsageParseFailureReporter(reportError = captureError) {
    let reported = false;

    return ({ attempt, reportScreen, unreadableResets = [] }) => {
        if (reported) return;
        reported = true;
        const resetFailure = unreadableResets.length > 0;
        const error = new Error(resetFailure
            ? 'Claude usage reset time could not be parsed'
            : 'Claude usage complete report could not be parsed');
        const extra = { attempt, reportScreen: usageReportScreen(reportScreen) };
        if (resetFailure) extra.unreadableResets = unreadableResets;
        try {
            reportError(error, { extra });
        } catch {
            // Telemetry must not affect usage polling.
        }
    };
}

const reportCompleteUsageParseFailure = createCompleteUsageParseFailureReporter();

/**
 * Traces the stages of a pty poll from inside the worker, where a failure that never reports back
 * leaves the parent with nothing but a deadline. A stage that logs without its follow-up names the
 * step the worker hung in. Failure paths only, so a healthy poll stays silent.
 */
function logUsagePollStage(stage, detail = {}) {
    console.warn(CLAUDE_USAGE_LOG_TAG, { stage, timestamp: new Date().toISOString(), ...detail });
}

/** Writes exactly one console record per failed attempt; callers log at most one per attempt. */
function logUsagePollFailure({ attempt, cwd, elapsedMs, error, executable, reason, screenExcerpt }) {
    const record = {
        attempt,
        cwd,
        elapsedMs,
        executable,
        reason,
        timestamp: new Date().toISOString(),
    };
    if (error) record.error = error instanceof Error ? error.message : String(error);
    if (screenExcerpt) record.screenExcerpt = screenExcerpt;
    if (CLAUDE_USAGE_ERROR_REASONS.has(reason)) console.error(CLAUDE_USAGE_LOG_TAG, record);
    else console.warn(CLAUDE_USAGE_LOG_TAG, record);
}

module.exports = {
    CLAUDE_USAGE_EXCERPT_MAX_CHARS,
    CLAUDE_USAGE_LOG_TAG,
    CLAUDE_USAGE_POLL_REASONS,
    CLAUDE_USAGE_REPORT_SCREEN_MAX_CHARS,
    createCompleteUsageParseFailureReporter,
    logUsagePollFailure,
    logUsagePollStage,
    reportCompleteUsageParseFailure,
    usageScreenExcerpt,
};
