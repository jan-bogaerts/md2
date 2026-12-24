const HEADER_DELIMITER = '---'
const UTF8_BYTE_ORDER_MARK = '\uFEFF'
const LIST_ITEM_PREFIX = '  - '
const CHILD_INDENT = '  '

/**
 * Splits markdown into its frontmatter header and its body. Content without a well-formed
 * header is reported as a body-only document rather than treated as an error, because plain
 * markdown documents live next to cards in the same folders.
 */
export function splitHeader(content) {
    const documentContent = content.startsWith(UTF8_BYTE_ORDER_MARK) ? content.slice(1) : content

    if (!documentContent.startsWith(`${HEADER_DELIMITER}\n`) && !documentContent.startsWith(`${HEADER_DELIMITER}\r\n`)) {
        return { body: documentContent, hasHeader: false, rawHeader: '' }
    }

    const closingDelimiter = /\r?\n---\r?\n/g
    closingDelimiter.lastIndex = HEADER_DELIMITER.length
    const closingMatch = closingDelimiter.exec(documentContent)

    if (!closingMatch) return { body: documentContent, hasHeader: false, rawHeader: '' }

    const headerStart = documentContent.indexOf('\n') + 1
    const rawHeader = documentContent.slice(headerStart, closingMatch.index).replace(/\r\n/gu, '\n')
    const body = documentContent.slice(closingMatch.index + closingMatch[0].length)

    return { body, hasHeader: true, rawHeader }
}

function parseListValue(lines, startIndex, prefix) {
    const values = []
    let index = startIndex + 1

    while (index < lines.length && lines[index].startsWith(prefix)) {
        values.push(lines[index].slice(prefix.length).trim())
        index += 1
    }

    return { nextIndex: index, values }
}

function parseMapValue(lines, startIndex) {
    const value = {}
    let index = startIndex + 1

    while (index < lines.length && lines[index].startsWith(CHILD_INDENT) && !lines[index].startsWith(LIST_ITEM_PREFIX)) {
        const childLine = lines[index].trim()
        const separatorIndex = childLine.indexOf(':')

        if (separatorIndex === -1) break

        const key = childLine.slice(0, separatorIndex).trim();
        const scalar = childLine.slice(separatorIndex + 1).trim();
        const prefix = CHILD_INDENT + LIST_ITEM_PREFIX;
        if (!scalar && lines[index + 1]?.startsWith(prefix)) {
            const list = parseListValue(lines, index, prefix);
            value[key] = list.values;
            index = list.nextIndex;
            continue;
        }
        value[key] = scalar;
        index += 1
    }

    return { nextIndex: index, value }
}

/** Parses frontmatter lines into scalar, list and map fields. */
export function parseHeaderFields(headerText) {
    const fields = {}
    const lines = headerText.split(/\r?\n/u)
    let index = 0

    while (index < lines.length) {
        const line = lines[index]
        const separatorIndex = line.indexOf(':')

        if (separatorIndex === -1 || line.startsWith(' ')) {
            index += 1
            continue
        }

        const key = line.slice(0, separatorIndex).trim()
        const value = line.slice(separatorIndex + 1).trim()

        if (value.length > 0) {
            fields[key] = value
            index += 1
            continue
        }

        const nextLine = lines[index + 1] ?? ''

        if (nextLine.startsWith(LIST_ITEM_PREFIX)) {
            const listValue = parseListValue(lines, index, LIST_ITEM_PREFIX)
            fields[key] = listValue.values
            index = listValue.nextIndex
            continue
        }

        if (nextLine.startsWith(CHILD_INDENT)) {
            const mapValue = parseMapValue(lines, index)
            fields[key] = mapValue.value
            index = mapValue.nextIndex
            continue
        }

        fields[key] = ''
        index += 1
    }

    return fields
}

/**
 * Reads the card identity and status straight from markdown content. Returns null when the
 * content carries no frontmatter or no `internalId`, which is how non-card markdown is told apart.
 */
export function readCardIdentity(content) {
    const { hasHeader, rawHeader } = splitHeader(content)
    if (!hasHeader) return null

    const fields = parseHeaderFields(rawHeader)
    const internalId = typeof fields.internalId === 'string' ? fields.internalId.trim() : ''
    if (internalId.length === 0) return null
    const status = typeof fields.status === 'string' ? fields.status.trim() : ''

    return { internalId, status }
}
