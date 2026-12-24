import { describe, expect, it } from 'vitest'
import {
    createDefaultSentryProjectSettings,
    isSentryConfigurationComplete,
    type SentryProjectSettings,
} from './sentry_types'

function completeSettings(): SentryProjectSettings {
    return {
        ...createDefaultSentryProjectSettings(),
        apiToken: 'token',
        cardState: 'to fix',
        cardType: 'Bug',
        organization: 'acme',
        projects: ['frontend'],
    }
}

describe('isSentryConfigurationComplete', () => {
    it('accepts settings with every required field filled in', () => {
        expect(isSentryConfigurationComplete(completeSettings())).toBe(true)
    })

    it.each([[], [' '], ['app', ' app '], ['-1']].map((projects) => ({ projects })))('rejects invalid projects $projects', ({ projects }) => {
        expect(isSentryConfigurationComplete({ ...completeSettings(), projects })).toBe(false);
    });

    const blankFields: (keyof SentryProjectSettings)[] = [
        'apiBaseUrl',
        'apiToken',
        'cardState',
        'cardType',
        'environment',
        'organization',
    ]

    it.each(blankFields)('rejects settings with an empty %s', (field) => {
        expect(isSentryConfigurationComplete({ ...completeSettings(), [field]: '' })).toBe(false)
    })

    it.each(blankFields.filter((field) => field !== 'cardType'))('rejects settings with a whitespace-only %s', (field) => {
        expect(isSentryConfigurationComplete({ ...completeSettings(), [field]: '   ' })).toBe(false)
    })
})
