const MISSING_SESSION_CODES = new Set([
    'conversation_not_found',
    'invalid_session_id',
    'resume_session_not_found',
    'session_not_found',
    'thread_not_found',
]);

function eventCodes(event) {
    return [event.code, event.error?.code, event.error?.type, event.result?.code, event.subtype]
        .filter((value) => typeof value === 'string')
        .map((value) => value.toLowerCase());
}

/**
 * True when a provider failure event reports that the resumed session does not exist. Once a turn
 * started the session evidently exists, so a later failure never counts as a missing session.
 */
function isMissingSessionFailure(event, isFailureEvent, turnStarted) {
    if (turnStarted || !isFailureEvent) return false;

    return eventCodes(event).some((code) => MISSING_SESSION_CODES.has(code));
}

/** Provider errors nest JSON strings and objects; this unwraps them to the innermost message. */
function nestedErrorMessage(value) {
    if (typeof value === 'string') {
        try {
            return nestedErrorMessage(JSON.parse(value));
        } catch {
            return value;
        }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return '';

    return nestedErrorMessage(value.message ?? value.error ?? value.result);
}

module.exports = { isMissingSessionFailure, nestedErrorMessage };
