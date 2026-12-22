import { normalizePath } from '../../../../shared/path_utils.mjs';

export interface JsonLinkTarget {
    kind: 'local' | 'project';
    path: string;
}

function resolveSegments(sourcePath: string, linkPath: string) {
    const sourceSegments = normalizePath(sourcePath).split('/');
    sourceSegments.pop();
    const segments = linkPath.startsWith('/') ? [] : sourceSegments;
    const linkSegments = normalizePath(linkPath).replace(/^\/+/, '').split('/');

    for (const segment of linkSegments) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
            if (segments.length === 0) return null;
            segments.pop();
            continue;
        }
        segments.push(segment);
    }

    return segments.join('/');
}

function decodeFileUrl(href: string) {
    try {
        const url = new URL(href);
        if (url.protocol !== 'file:' || url.search || url.hash) return null;

        const pathname = decodeURIComponent(url.pathname);
        if (url.hostname) return normalizePath(`//${url.hostname}${pathname}`);

        return normalizePath(/^\/[a-z]:\//iu.test(pathname) ? pathname.slice(1) : pathname);
    } catch {
        return null;
    }
}

function decodeAbsolutePath(href: string) {
    const fileUrlPath = href.toLowerCase().startsWith('file:') ? decodeFileUrl(href) : null;
    if (fileUrlPath) return fileUrlPath;

    let decodedPath: string;
    try {
        decodedPath = decodeURIComponent(href);
    } catch {
        return null;
    }

    const normalizedPath = normalizePath(decodedPath);
    if (/^[a-z]:\//iu.test(normalizedPath) || normalizedPath.startsWith('//')) return normalizedPath;

    return null;
}

function projectPathFromAbsolutePath(absolutePath: string, projectRootPath: string | null) {
    if (!projectRootPath) return null;

    const normalizedRootPath = normalizePath(projectRootPath).replace(/\/+$/u, '');
    const normalizedAbsolutePath = normalizePath(absolutePath);
    const rootPrefix = `${normalizedRootPath}/`;
    if (!normalizedAbsolutePath.toLowerCase().startsWith(rootPrefix.toLowerCase())) return null;

    return normalizedAbsolutePath.slice(rootPrefix.length);
}

function findRepositoryPath(path: string, repositoryPaths: readonly string[]) {
    const normalizedPath = normalizePath(path);
    return repositoryPaths.find((candidate) => (
        normalizePath(candidate).toLowerCase() === normalizedPath.toLowerCase()
    ));
}

function projectTarget(path: string, repositoryPaths: readonly string[]): JsonLinkTarget {
    const normalizedPath = normalizePath(path);
    const repositoryPath = findRepositoryPath(normalizedPath, repositoryPaths);

    return { kind: 'project', path: repositoryPath ?? normalizedPath };
}

function absoluteTarget(path: string, projectRootPath: string | null, repositoryPaths: readonly string[]) {
    const projectPath = projectPathFromAbsolutePath(path, projectRootPath);

    return projectPath ? projectTarget(projectPath, repositoryPaths) : { kind: 'local' as const, path };
}

/** True when an href is an eligible local JSON path without query or fragment navigation. */
export function isJsonLink(href: string) {
    const trimmedHref = href.trim();
    if (!trimmedHref || trimmedHref.startsWith('#')) return false;
    if (trimmedHref.includes('?') || trimmedHref.includes('#')) return false;

    const absolutePath = decodeAbsolutePath(trimmedHref);
    if (absolutePath) return absolutePath.toLowerCase().endsWith('.json');
    if (/^[a-z][a-z\d+.-]*:/iu.test(trimmedHref) || trimmedHref.startsWith('//')) return false;

    try {
        return decodeURIComponent(trimmedHref).toLowerCase().endsWith('.json');
    } catch {
        return false;
    }
}

/** Resolves a Markdown JSON link to either an active-project path or an absolute local path. */
export function resolveJsonLink(
    sourcePath: string,
    href: string,
    projectRootPath: string | null,
    repositoryPaths: readonly string[],
): JsonLinkTarget | null {
    const trimmedHref = href.trim();
    if (!isJsonLink(trimmedHref)) return null;

    const absolutePath = decodeAbsolutePath(trimmedHref);
    if (absolutePath) {
        return absoluteTarget(absolutePath, projectRootPath, repositoryPaths);
    }

    let decodedPath: string;
    try {
        decodedPath = decodeURIComponent(trimmedHref);
    } catch {
        return null;
    }
    const repositoryPath = findRepositoryPath(decodedPath, repositoryPaths);
    if (repositoryPath) return { kind: 'project', path: repositoryPath };

    const resolvedPath = resolveSegments(sourcePath, decodedPath);
    if (!resolvedPath) return null;

    return projectTarget(resolvedPath, repositoryPaths);
}

/** Resolves a conversation JSON link relative to its current repository or worktree root. */
export function resolveJsonLinkFromRepositoryRoot(
    repositoryRootPath: string,
    href: string,
    projectRootPath: string | null,
    repositoryPaths: readonly string[],
): JsonLinkTarget | null {
    const trimmedHref = href.trim();
    if (!isJsonLink(trimmedHref)) return null;

    const absolutePath = decodeAbsolutePath(trimmedHref);
    if (absolutePath) {
        return absoluteTarget(absolutePath, projectRootPath, repositoryPaths);
    }

    let decodedPath: string;
    try {
        decodedPath = decodeURIComponent(trimmedHref);
    } catch {
        return null;
    }
    const normalizedRootPath = normalizePath(repositoryRootPath).replace(/\/+$/u, '');
    const resolvedPath = resolveSegments(`${normalizedRootPath}/conversation.md`, decodedPath);
    if (!resolvedPath) return null;

    return absoluteTarget(resolvedPath, projectRootPath, repositoryPaths);
}
