import { describe, expect, it } from 'vitest'
import { splitHeader } from '../../../../shared/markdown_header_fields.mjs'

const UTF8_BYTE_ORDER_MARK = '\uFEFF'

describe('splitHeader', () => {
    it.each([
        { lineEnding: '\n', prefix: '', source: 'LF without byte order mark' },
        { lineEnding: '\r\n', prefix: '', source: 'CRLF without byte order mark' },
        { lineEnding: '\n', prefix: UTF8_BYTE_ORDER_MARK, source: 'LF with byte order mark' },
        { lineEnding: '\r\n', prefix: UTF8_BYTE_ORDER_MARK, source: 'CRLF with byte order mark' },
    ])('parses $source', ({ lineEnding, prefix }) => {
        const content = `${prefix}---${lineEnding}internalId: card-1${lineEnding}status: ready${lineEnding}---${lineEnding}# Body`

        expect(splitHeader(content)).toEqual({
            body: '# Body',
            hasHeader: true,
            rawHeader: 'internalId: card-1\nstatus: ready',
        })
    })

    it('returns body-only Markdown unchanged', () => {
        expect(splitHeader('# Body')).toEqual({ body: '# Body', hasHeader: false, rawHeader: '' })
    })

    it.each([
        ' ---\ninternalId: card-1\n---\n# Body',
        'prefix---\ninternalId: card-1\n---\n# Body',
        `${UTF8_BYTE_ORDER_MARK}${UTF8_BYTE_ORDER_MARK}---\ninternalId: card-1\n---\n# Body`,
    ])('does not parse frontmatter after invalid leading content', (content) => {
        const expectedBody = content.startsWith(UTF8_BYTE_ORDER_MARK) ? content.slice(1) : content

        expect(splitHeader(content)).toEqual({ body: expectedBody, hasHeader: false, rawHeader: '' })
    })
})
