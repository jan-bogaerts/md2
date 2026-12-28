const RESET_CLOCK_TOLERANCE_MS = 60_000;
const MONTHS = new Map([
    ['jan', 0], ['feb', 1], ['mar', 2], ['apr', 3], ['may', 4], ['jun', 5],
    ['jul', 6], ['aug', 7], ['sep', 8], ['oct', 9], ['nov', 10], ['dec', 11],
]);
const WINDOW_IDS = ['five_hour', 'weekly'];
const WINDOW_HEADING = /^(Current session|Current week \(all models\))(?::|$)/gimu;
const RESET_PATTERN = /^(?:([A-Za-z]{3})\s+(\d{1,2}),(?:\s*(\d{4}),)?\s*)?(\d{1,2})(?::(\d{2}))?(am|pm)\s+\(([^)]+)\)/iu;

function datePartsInTimeZone(timestamp, timeZone) {
    const formatter = new Intl.DateTimeFormat('en-US', {
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
        minute: '2-digit',
        month: '2-digit',
        second: '2-digit',
        timeZone,
        year: 'numeric',
    });
    const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));

    return {
        day: Number(parts.day),
        hour: Number(parts.hour),
        minute: Number(parts.minute),
        month: Number(parts.month) - 1,
        second: Number(parts.second),
        year: Number(parts.year),
    };
}

function matchingDateParts(left, right) {
    return left.day === right.day
        && left.hour === right.hour
        && left.minute === right.minute
        && left.month === right.month
        && left.year === right.year;
}

function localDateTimeToUnixMs(parts, timeZone) {
    const targetAsUtc = Date.UTC(parts.year, parts.month, parts.day, parts.hour, parts.minute);
    let timestamp = targetAsUtc;
    for (let index = 0; index < 3; index += 1) {
        const zoned = datePartsInTimeZone(timestamp, timeZone);
        const representedAsUtc = Date.UTC(zoned.year, zoned.month, zoned.day, zoned.hour, zoned.minute, zoned.second);
        timestamp = targetAsUtc - (representedAsUtc - timestamp);
    }
    if (!matchingDateParts(datePartsInTimeZone(timestamp, timeZone), parts)) throw new Error('Invalid Claude reset time');

    return timestamp;
}

function resetTimestamp(resetText, observedAt) {
    const match = RESET_PATTERN.exec(resetText);
    if (!match) throw new Error('Invalid Claude reset time');
    const [, monthName, dayText, yearText, hourText, minuteText, meridiem, timeZone] = match;
    const observedParts = datePartsInTimeZone(observedAt, timeZone);
    const hourValue = Number(hourText);
    if (hourValue < 1 || hourValue > 12) throw new Error('Invalid Claude reset hour');
    const hour = (hourValue % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
    const minute = Number(minuteText ?? 0);
    if (!monthName) {
        const baseParts = { day: observedParts.day, hour, minute, month: observedParts.month, year: observedParts.year };
        const sameDay = localDateTimeToUnixMs(baseParts, timeZone);
        if (sameDay >= observedAt - RESET_CLOCK_TOLERANCE_MS) return sameDay;
        const nextDate = new Date(Date.UTC(baseParts.year, baseParts.month, baseParts.day + 1));

        return localDateTimeToUnixMs({
            day: nextDate.getUTCDate(),
            hour,
            minute,
            month: nextDate.getUTCMonth(),
            year: nextDate.getUTCFullYear(),
        }, timeZone);
    }
    const month = MONTHS.get(monthName.toLowerCase());
    if (month === undefined) throw new Error('Invalid Claude reset month');
    const baseParts = { day: Number(dayText), hour, minute, month };
    if (yearText) return localDateTimeToUnixMs({ ...baseParts, year: Number(yearText) }, timeZone);
    const candidates = [observedParts.year - 1, observedParts.year, observedParts.year + 1].map((year) => (
        localDateTimeToUnixMs({ ...baseParts, year }, timeZone)
    ));

    return candidates.reduce((nearest, candidate) => (
        Math.abs(candidate - observedAt) < Math.abs(nearest - observedAt) ? candidate : nearest
    ));
}

/** Scope both fields to their own heading, even when Claude redraws a report. */
function usageWindows(output) {
    if (typeof output !== 'string') return [];
    const text = output.replace(/\u00C2\u00B7/gu, '·').split(/\r?\n/u).map((line) => line.trim()).join('\n');
    const headings = [...text.matchAll(WINDOW_HEADING)];
    const windows = new Map();
    for (const [index, heading] of headings.entries()) {
        const id = heading[1].toLowerCase() === 'current session' ? 'five_hour' : 'weekly';
        // Claude can append model-specific limits and extra usage after the weekly section.
        const section = text.slice(heading.index + heading[0].length, headings[index + 1]?.index);
        const [body] = section.split(/^(?:Current week \(|Extra usage\b)/imu, 1);
        const percent = /(?<![\w.+-])(\d+)%\s+used\b/iu.exec(body);
        if (!percent) continue;
        const reset = /\bresets\b([^\n·]*)/iu.exec(body);
        // Prefer a redraw with a reset over a bare reading of the same window.
        if (!windows.has(id) || (reset && !windows.get(id).reset)) {
            windows.set(id, { id, reset, usedPercent: Number(percent[1]) });
        }
    }

    return WINDOW_IDS.map((id) => windows.get(id)).filter((window) => !!window);
}

function isCompleteClaudeUsageReport(output) {
    return usageWindows(output).length === WINDOW_IDS.length;
}

function parseClaudeUsageOutput(output, observedAt) {
    const readings = usageWindows(output);
    const unreadableResets = [];
    if (!Number.isFinite(observedAt) || readings.length !== WINDOW_IDS.length || readings.some(({ usedPercent }) => usedPercent > 100)) {
        return { payload: null, unreadableResets };
    }
    const windows = [];
    for (const { id, reset, usedPercent } of readings) {
        let resetsAt = null;
        if (reset) {
            const text = reset[1].trim();
            try {
                resetsAt = resetTimestamp(text, observedAt);
            } catch {
                unreadableResets.push({ id, text: text || reset[0].trim() });
            }
        }
        windows.push({ id, resetsAt, usedPercent });
    }

    return { payload: { windows }, unreadableResets };
}

module.exports = { isCompleteClaudeUsageReport, parseClaudeUsageOutput };
