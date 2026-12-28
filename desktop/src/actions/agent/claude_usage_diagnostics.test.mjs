import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
    CLAUDE_USAGE_EXCERPT_MAX_CHARS,
    CLAUDE_USAGE_LOG_TAG,
    CLAUDE_USAGE_POLL_REASONS,
    CLAUDE_USAGE_REPORT_SCREEN_MAX_CHARS,
    createCompleteUsageParseFailureReporter,
    logUsagePollFailure,
    usageScreenExcerpt,
} = require('./claude_usage_diagnostics');

describe('usageScreenExcerpt', () => {
    it('keeps the tail of the screen, which is the part that says why it went unrecognised', () => {
        const screen = 'first line\n\nmiddle line\nlast line';

        expect(usageScreenExcerpt(screen)).toBe('first line\nmiddle line\nlast line');
    });

    it('bounds a long screen in characters and marks that it was cut', () => {
        const excerpt = usageScreenExcerpt('x'.repeat(10_000));

        expect(excerpt).toHaveLength(CLAUDE_USAGE_EXCERPT_MAX_CHARS + 1);
        expect(excerpt.startsWith('…')).toBe(true);
    });

    it('bounds a screen made of many short lines', () => {
        const screen = Array.from({ length: 500 }, (_, index) => `line ${index}`).join('\n');

        expect(usageScreenExcerpt(screen).length).toBeLessThanOrEqual(CLAUDE_USAGE_EXCERPT_MAX_CHARS + 1);
        expect(usageScreenExcerpt(screen)).toContain('line 499');
    });

    it('returns nothing for an empty or absent screen', () => {
        expect(usageScreenExcerpt('')).toBe('');
        expect(usageScreenExcerpt(undefined)).toBe('');
    });
});

describe('complete usage parse failure reporting', () => {
    it('sends only the first failure with its attempt and the whole report screen', () => {
        const reportError = vi.fn();
        const reportFailure = createCompleteUsageParseFailureReporter(reportError);
        const usageLines = ['Current session', '5% used', 'Current week (all models)', '12% used'];
        const trailingLines = Array.from({ length: 20 }, (_, index) => `trailing section ${index}`);
        const reportScreen = [...usageLines, '', ...trailingLines].join('\n');

        reportFailure({ attempt: 'stdout', reportScreen });
        reportFailure({ attempt: 'pty', reportScreen: 'later report', unreadableResets: [{ id: 'weekly', text: 'later' }] });

        expect(reportError).toHaveBeenCalledOnce();
        const [error, context] = reportError.mock.calls[0];
        expect(error.message).toBe('Claude usage complete report could not be parsed');
        expect(context.extra.attempt).toBe('stdout');
        expect(context.extra.reportScreen).toBe([...usageLines, ...trailingLines].join('\n'));
    });

    it('reports both unreadable resets once and suppresses a later complete failure', () => {
        const reportError = vi.fn();
        const reportFailure = createCompleteUsageParseFailureReporter(reportError);
        const unreadableResets = [{ id: 'five_hour', text: 'soon' }, { id: 'weekly', text: 'later' }];
        const details = { attempt: 'pty', reportScreen: 'usage screen', unreadableResets };

        reportFailure(details);
        reportFailure({ attempt: 'stdout', reportScreen: 'invalid report' });

        expect(reportError).toHaveBeenCalledOnce();
        const [error, context] = reportError.mock.calls[0];
        expect(error.message).toBe('Claude usage reset time could not be parsed');
        expect(context.extra).toEqual(details);
    });

    it('bounds a runaway report screen from its start, where the usage windows are', () => {
        const reportError = vi.fn();
        const reportFailure = createCompleteUsageParseFailureReporter(reportError);

        reportFailure({ attempt: 'stdout', reportScreen: `Current session\n${'x'.repeat(20_000)}` });

        const { reportScreen } = reportError.mock.calls[0][1].extra;
        expect(reportScreen).toHaveLength(CLAUDE_USAGE_REPORT_SCREEN_MAX_CHARS + 1);
        expect(reportScreen.startsWith('Current session')).toBe(true);
        expect(reportScreen.endsWith('…')).toBe(true);
    });

    it('does not let telemetry failure escape into polling', () => {
        const reportFailure = createCompleteUsageParseFailureReporter(() => {
            throw new Error('Sentry unavailable');
        });

        expect(() => reportFailure({ attempt: 'stdout', reportScreen: 'report' })).not.toThrow();
    });
});

describe('logUsagePollFailure', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => vi.restoreAllMocks());

    it('writes one warning carrying the attempt, folder, executable, elapsed time and reason', () => {
        logUsagePollFailure({
            attempt: 'pty',
            cwd: 'C:/projects/md2',
            elapsedMs: 31_400,
            executable: 'C:/tools/claude.cmd',
            reason: CLAUDE_USAGE_POLL_REASONS.ptyNoReadyMarker,
            screenExcerpt: 'some screen',
        });

        expect(console.error).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledOnce();
        expect(console.warn).toHaveBeenCalledWith(CLAUDE_USAGE_LOG_TAG, expect.objectContaining({
            attempt: 'pty',
            cwd: 'C:/projects/md2',
            elapsedMs: 31_400,
            executable: 'C:/tools/claude.cmd',
            reason: CLAUDE_USAGE_POLL_REASONS.ptyNoReadyMarker,
            screenExcerpt: 'some screen',
        }));
    });

    it('raises a broken Claude to error level and keeps the message that came with it', () => {
        logUsagePollFailure({
            attempt: 'stdout',
            error: new Error('spawn ENOENT'),
            reason: CLAUDE_USAGE_POLL_REASONS.stdoutSpawnFailed,
        });

        expect(console.warn).not.toHaveBeenCalled();
        expect(console.error).toHaveBeenCalledOnce();
        expect(console.error.mock.calls[0][1]).toMatchObject({ error: 'spawn ENOENT' });
    });

    it('leaves out the error and the excerpt when there are none', () => {
        logUsagePollFailure({ attempt: 'stdout', reason: CLAUDE_USAGE_POLL_REASONS.stdoutUnparsed });

        const [, record] = console.warn.mock.calls[0];
        expect(record).not.toHaveProperty('error');
        expect(record).not.toHaveProperty('screenExcerpt');
    });

    it('gives every failure path its own reason', () => {
        const reasons = Object.values(CLAUDE_USAGE_POLL_REASONS);

        expect(new Set(reasons).size).toBe(reasons.length);
    });
});
