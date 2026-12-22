import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadEnv } from 'vite';
import viteConfig, { createSentryPlugins, sanitizeOptimizedDependencySourceMap } from './vite.config'

const sentryPluginMocks = vi.hoisted(() => ({
    plugin: { name: 'sentry-vite-plugin-stub' },
    sentryVitePlugin: vi.fn(),
}))

vi.mock('@sentry/vite-plugin', () => ({ sentryVitePlugin: sentryPluginMocks.sentryVitePlugin }))
vi.mock('vite', async (importOriginal) => ({ ...await importOriginal<typeof import('vite')>(), loadEnv: vi.fn() }));

const SENTRY_BUILD_CONFIGURATION = 'SENTRY_AUTH_TOKEN=build-secret\nSENTRY_ORG=md2-org\nSENTRY_PROJECT=md2-project\n'

describe('production build configuration', () => {
    it('uses the app DSN and keeps only Aptabase settings from desktop', () => {
        vi.mocked(loadEnv).mockImplementation((_mode, directory) => ({
            MD2_SENTRY_DSN: directory === import.meta.dirname ? 'browser-dsn' : 'desktop-dsn',
            MD2_SENTRY_DSN_PRIVATE: 'private',
        }));
        const config = viteConfig({ command: 'build', mode: 'production' });
        expect(loadEnv).toHaveBeenCalledWith('production', import.meta.dirname, 'MD2_SENTRY_DSN');
        expect(config).toMatchObject({
            base: './',
            build: { sourcemap: 'hidden' },
            envDir: '../desktop',
            envPrefix: 'MD2_APTABASE_APP_KEY',
        });
        expect(config.define).toEqual({ global: 'globalThis', 'import.meta.env.MD2_SENTRY_DSN': '"browser-dsn"' });
    });

    it('leaves the browser DSN empty when app configuration omits it', () => {
        vi.mocked(loadEnv).mockReturnValue({});
        const config = viteConfig({ command: 'build', mode: 'production' });
        expect(config.define?.['import.meta.env.MD2_SENTRY_DSN']).toBe('""');
    });
})

describe('createSentryPlugins', () => {
    let configurationDirectory: string
    let configurationPath: string

    beforeEach(async () => {
        sentryPluginMocks.sentryVitePlugin.mockReset()
        configurationDirectory = await mkdtemp(join(tmpdir(), 'md2-sentry-build-'))
        configurationPath = join(configurationDirectory, '.env.sentry-build-plugin')
    })

    afterEach(async () => {
        await rm(configurationDirectory, { force: true, recursive: true })
    })

    it('adds no upload plugin when the Sentry build configuration file is absent', () => {
        expect(createSentryPlugins(configurationPath)).toEqual([])
        expect(sentryPluginMocks.sentryVitePlugin).not.toHaveBeenCalled()
    })

    it('creates the upload plugin without release injection when the configuration file exists', async () => {
        await writeFile(configurationPath, SENTRY_BUILD_CONFIGURATION, 'utf8')
        sentryPluginMocks.sentryVitePlugin.mockReturnValueOnce(sentryPluginMocks.plugin)

        const plugins = createSentryPlugins(configurationPath)

        expect(plugins).toEqual([sentryPluginMocks.plugin])
        expect(sentryPluginMocks.sentryVitePlugin).toHaveBeenCalledWith({
            errorHandler: expect.any(Function),
            project: ['md2_browser', 'md2_desktop'],
            release: { create: false, finalize: false, inject: false, setCommits: false },
        })
    })

    it('turns a configured source-map upload error into a build failure', async () => {
        await writeFile(configurationPath, SENTRY_BUILD_CONFIGURATION, 'utf8')

        createSentryPlugins(configurationPath)
        const [{ errorHandler }] = sentryPluginMocks.sentryVitePlugin.mock.calls[0]

        expect(() => errorHandler(new Error('Network error'))).toThrow('Sentry source-map upload failed: Network error')
    })
})

describe('sanitizeOptimizedDependencySourceMap', () => {
    it('removes nested source map directives from optimized dependency sources', () => {
        const payload = JSON.stringify({
            file: 'dependency.js',
            mappings: '',
            sources: ['dependency.js'],
            sourcesContent: [
                "export const value = 1;\n//# sourceMappingURL=dependency.js.map\n",
                'export const next = 2;\n/*# sourceMappingURL=next.js.map */',
                null,
            ],
            version: 3,
        })

        const result = JSON.parse(sanitizeOptimizedDependencySourceMap(payload)) as { sourcesContent: unknown[] }

        expect(result.sourcesContent).toEqual([
            'export const value = 1;\n\n',
            'export const next = 2;\n',
            null,
        ])
    })
})
