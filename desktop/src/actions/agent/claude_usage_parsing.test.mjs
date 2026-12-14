import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { isCompleteClaudeUsageReport, parseClaudeUsageOutput } = require('./claude_usage_parsing');

const USAGE_OUTPUT = `You are currently using your subscription to power your Claude Code usage

Current session: 17% used · resets Aug 15, 9:49pm (Europe/Brussels)
Current week (all models): 13% used · resets Aug 16, 6:59pm (Europe/Brussels)
`;

const TERMINAL_USAGE_OUTPUT = `Settings  Status  Config  Usage  Stats

Current session
▌                                                  1% used
Resets 3:20pm (Europe/Brussels)

Current week (all models)
██████                                             12% used
Resets Aug 23, 7pm (Europe/Brussels)
`;

const DESCRIPTIVE_USAGE_OUTPUT = `You are currently using your subscription to power your Claude Code usage
Current session: 19% used · 1h 31m of 5h · resets Dec 12, 7:50pm (Europe/Brussels)
Current week (all models): 45% used · day 6 of 7 · resets Dec 13, 6pm (Europe/Brussels)
What's contributing to your usage?
`;

describe('parseClaudeUsageOutput', () => {
    it('parses provider-owned descriptions between percentages and reset clauses', () => {
        const observedAt = Date.parse('2026-12-12T15:21:10.500Z');

        expect(parseClaudeUsageOutput(DESCRIPTIVE_USAGE_OUTPUT, observedAt)).toEqual({
            windows: [
                { id: 'five_hour', resetsAt: Date.parse('2026-12-12T18:50:00.000Z'), usedPercent: 19 },
                { id: 'weekly', resetsAt: Date.parse('2026-12-13T17:00:00.000Z'), usedPercent: 45 },
            ],
        });
    });

    it('parses both windows and converts localized IANA-zone resets to unix milliseconds', () => {
        const observedAt = Date.parse('2026-08-15T18:00:00.000Z');

        expect(parseClaudeUsageOutput(USAGE_OUTPUT, observedAt)).toEqual({
            windows: [
                { id: 'five_hour', resetsAt: Date.parse('2026-08-15T19:49:00.000Z'), usedPercent: 17 },
                { id: 'weekly', resetsAt: Date.parse('2026-08-16T16:59:00.000Z'), usedPercent: 13 },
            ],
        });
    });

    it('parses a whole-hour reset written without minutes', () => {
        const output = USAGE_OUTPUT.replace('Aug 16, 6:59pm', 'Aug 16, 7pm');
        const observedAt = Date.parse('2026-08-15T18:00:00.000Z');

        expect(parseClaudeUsageOutput(output, observedAt)).toEqual({
            windows: [
                { id: 'five_hour', resetsAt: Date.parse('2026-08-15T19:49:00.000Z'), usedPercent: 17 },
                { id: 'weekly', resetsAt: Date.parse('2026-08-16T17:00:00.000Z'), usedPercent: 13 },
            ],
        });
    });

    it('selects next year for a nearby January reset observed in December', () => {
        const output = USAGE_OUTPUT
            .replace('Aug 15, 9:49pm', 'Jan 1, 1:00am')
            .replace('Aug 16, 6:59pm', 'Jan 2, 1:00am');
        const observedAt = Date.parse('2026-12-31T22:00:00.000Z');

        expect(parseClaudeUsageOutput(output, observedAt)?.windows[0].resetsAt).toBe(Date.parse('2027-01-01T00:00:00.000Z'));
    });

    it('keeps support for mojibake legacy separators', () => {
        const output = USAGE_OUTPUT.replaceAll('·', 'Â·');
        const observedAt = Date.parse('2026-08-15T18:00:00.000Z');

        expect(parseClaudeUsageOutput(output, observedAt)?.windows.map(({ usedPercent }) => usedPercent)).toEqual([17, 13]);
    });

    it('parses full-screen session and weekly percentages with both reset formats', () => {
        const observedAt = Date.parse('2026-08-20T08:00:00.000Z');

        expect(parseClaudeUsageOutput(TERMINAL_USAGE_OUTPUT, observedAt)).toEqual({
            windows: [
                { id: 'five_hour', resetsAt: Date.parse('2026-08-20T13:20:00.000Z'), usedPercent: 1 },
                { id: 'weekly', resetsAt: Date.parse('2026-08-23T17:00:00.000Z'), usedPercent: 12 },
            ],
        });
    });

    it('uses the following local day when a time-only reset is after midnight', () => {
        const output = TERMINAL_USAGE_OUTPUT.replace('3:20pm', '1am');
        const observedAt = Date.parse('2026-08-20T21:00:00.000Z');

        expect(parseClaudeUsageOutput(output, observedAt)?.windows[0].resetsAt).toBe(Date.parse('2026-08-20T23:00:00.000Z'));
    });

    it('takes the first report when a redraw repeats the same window lines', () => {
        const observedAt = Date.parse('2026-08-15T18:00:00.000Z');
        const output = `${USAGE_OUTPUT}${USAGE_OUTPUT.replace('17% used', '19% used')}`;

        expect(parseClaudeUsageOutput(output, observedAt)?.windows.map(({ usedPercent }) => usedPercent)).toEqual([17, 13]);
    });

    it('parses a session window Claude reported without a reset clause', () => {
        const output = `You are currently using your subscription to power your Claude Code usage
Current session: 0% used
Current week (all models): 1% used · resets Sep 13, 6:59pm (Europe/Brussels)
`;
        const observedAt = Date.parse('2026-09-08T08:04:27.000Z');

        expect(parseClaudeUsageOutput(output, observedAt)).toEqual({
            windows: [
                { id: 'five_hour', resetsAt: null, usedPercent: 0 },
                { id: 'weekly', resetsAt: Date.parse('2026-09-13T16:59:00.000Z'), usedPercent: 1 },
            ],
        });
    });

    it('leaves a full-screen window without a reset line unset instead of reading the next one', () => {
        const output = TERMINAL_USAGE_OUTPUT.replace('Resets 3:20pm (Europe/Brussels)', '');
        const observedAt = Date.parse('2026-08-20T08:00:00.000Z');

        expect(parseClaudeUsageOutput(output, observedAt)).toEqual({
            windows: [
                { id: 'five_hour', resetsAt: null, usedPercent: 1 },
                { id: 'weekly', resetsAt: Date.parse('2026-08-23T17:00:00.000Z'), usedPercent: 12 },
            ],
        });
    });

    it('prefers a repeated window line that carries a reset over a bare one', () => {
        const observedAt = Date.parse('2026-08-15T18:00:00.000Z');
        const output = `Current session: 17% used
${USAGE_OUTPUT}`;

        expect(parseClaudeUsageOutput(output, observedAt)?.windows[0].resetsAt).toBe(Date.parse('2026-08-15T19:49:00.000Z'));
    });

    it('rejects partial and malformed output', () => {
        const observedAt = Date.parse('2026-08-15T18:00:00.000Z');

        expect(parseClaudeUsageOutput(USAGE_OUTPUT.split('Current week')[0], observedAt)).toBeNull();
        expect(parseClaudeUsageOutput(USAGE_OUTPUT.replace('17% used', '101% used'), observedAt)).toBeNull();
        expect(parseClaudeUsageOutput(USAGE_OUTPUT.replace('Europe/Brussels', 'Invalid/Zone'), observedAt)).toBeNull();
    });
});

describe('isCompleteClaudeUsageReport', () => {
    it('recognizes complete plain and boxed reports', () => {
        expect(isCompleteClaudeUsageReport(DESCRIPTIVE_USAGE_OUTPUT)).toBe(true);
        expect(isCompleteClaudeUsageReport(TERMINAL_USAGE_OUTPUT)).toBe(true);
    });

    it('keeps incomplete, unrelated, and partial redraw output inconclusive', () => {
        expect(isCompleteClaudeUsageReport('You are currently using your subscription')).toBe(false);
        expect(isCompleteClaudeUsageReport(DESCRIPTIVE_USAGE_OUTPUT.split('Current week')[0])).toBe(false);
        expect(isCompleteClaudeUsageReport('Current session\n19% used\nCurrent week (all models)')).toBe(false);
    });

    it('recognizes a complete report whose values fail validation', () => {
        expect(isCompleteClaudeUsageReport(DESCRIPTIVE_USAGE_OUTPUT.replace('19% used', '101% used'))).toBe(true);
    });
});
