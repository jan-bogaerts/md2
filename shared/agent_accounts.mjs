import { normalizePath } from './path_utils.mjs';
import { agentProvidersSupporting, agentSupports } from './agent_provider_capabilities.mjs';

export const INITIAL_ACCOUNT_KIND = 'initial';
export const DIRECTORY_ACCOUNT_KIND = 'directory';
const INITIAL_ACCOUNT_NAME = 'Default';
const INITIAL_ACCOUNT_ID_SUFFIX = '-initial';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^(?:[A-Za-z]:\/|\/\/[^/])/u;
const TRAILING_SEPARATOR_PATTERN = /\/+$/u;

/** Reserved ID of the account that uses the CLI login of the inherited environment. */
export function initialAgentAccountId(agent) {
    return `${agent}${INITIAL_ACCOUNT_ID_SUFFIX}`;
}

export function supportsAgentAccounts(agent) {
    return agentSupports(agent, 'accounts');
}

/** IDs of the registered providers that declare account support, in registration order. */
export function accountAgents() {
    return agentProvidersSupporting('accounts').map(({ id }) => id);
}

function initialAgentAccount(agent, name = INITIAL_ACCOUNT_NAME) {
    return { id: initialAgentAccountId(agent), agent, kind: INITIAL_ACCOUNT_KIND, name };
}

/** The first `Default`, `Default 2`, ... name no other account of the agent uses. */
function uniqueInitialAccountName(accounts, agent) {
    const takenNames = new Set(accounts.filter((account) => account.agent === agent).map(({ name }) => name));
    // One candidate more than the taken names always contains a free one.
    for (let index = 1; index <= takenNames.size + 1; index++) {
        const name = index === 1 ? INITIAL_ACCOUNT_NAME : `${INITIAL_ACCOUNT_NAME} ${index}`;
        if (!takenNames.has(name)) return name;
    }

    throw new Error(`No free initial agent account name for ${agent}`);
}

/** Initial accounts of the built-in account providers. */
export const DEFAULT_AGENT_ACCOUNTS = accountAgents().map((agent) => initialAgentAccount(agent));

function requireAccountString(value, fieldName) {
    if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`Invalid agent account field: ${fieldName}`);

    return value;
}

function isWindowsPath(directory) {
    return WINDOWS_ABSOLUTE_PATH_PATTERN.test(directory);
}

function normalizeConfigDirectory(value, fieldName) {
    const directory = normalizePath(requireAccountString(value, fieldName));
    const isAbsolute = isWindowsPath(directory) || directory.startsWith('/');
    if (!isAbsolute) throw new Error(`Agent account directory must be absolute: ${fieldName}`);
    const trimmed = directory.replace(TRAILING_SEPARATOR_PATTERN, '');

    return trimmed.length === 0 || trimmed.endsWith(':') ? `${trimmed}/` : trimmed;
}

/** Comparison key for directory uniqueness: Windows paths are case-insensitive, POSIX paths are not. */
function directoryComparisonKey(directory) {
    return isWindowsPath(directory) ? directory.toLowerCase() : directory;
}

function validateAgentAccount(value, source) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid agent account: ${source}`);
    const id = requireAccountString(value.id, `${source}.id`);
    const agent = requireAccountString(value.agent, `${source}.agent`);
    if (!supportsAgentAccounts(agent)) throw new Error(`Agent does not support accounts in ${source}: ${agent}`);
    const name = requireAccountString(value.name, `${source}.name`);
    if (value.kind === INITIAL_ACCOUNT_KIND) {
        if (id !== initialAgentAccountId(agent)) throw new Error(`Invalid initial agent account ID in ${source}: ${id}`);
        if (value.configDirectory !== undefined) throw new Error(`Initial agent account cannot have a directory: ${source}`);

        return { id, agent, kind: INITIAL_ACCOUNT_KIND, name };
    }
    if (agentSupports(agent, 'initialAccountOnly')) throw new Error(`Agent does not support account directories: ${agent}`);
    if (value.kind !== DIRECTORY_ACCOUNT_KIND) throw new Error(`Invalid agent account kind in ${source}: ${String(value.kind)}`);
    if (!UUID_PATTERN.test(id)) throw new Error(`Agent account ID must be a UUID in ${source}: ${id}`);
    const configDirectory = normalizeConfigDirectory(value.configDirectory, `${source}.configDirectory`);

    return { id, agent, kind: DIRECTORY_ACCOUNT_KIND, name, configDirectory };
}

function requireUniqueValues(keys, label, source) {
    const seen = new Set();
    for (const key of keys) {
        if (seen.has(key)) throw new Error(`Duplicate agent account ${label} in ${source}: ${key}`);
        seen.add(key);
    }
}

/** Validates the full account collection, including uniqueness and one initial account per supported agent. */
export function validateAgentAccounts(value, source) {
    if (!Array.isArray(value)) throw new Error(`Invalid agent accounts in ${source}`);
    const accounts = value.map((account, index) => validateAgentAccount(account, `${source}[${index}]`));
    requireUniqueValues(accounts.map(({ id }) => id), 'ID', source);
    requireUniqueValues(accounts.map(({ agent, name }) => `${agent}/${name}`), 'name', source);
    const directories = accounts.filter(({ kind }) => kind === DIRECTORY_ACCOUNT_KIND)
        .map(({ configDirectory }) => directoryComparisonKey(configDirectory));
    requireUniqueValues(directories, 'directory', source);
    for (const agent of accountAgents()) {
        const hasInitial = accounts.some((account) => account.agent === agent && account.kind === INITIAL_ACCOUNT_KIND);
        if (!hasInitial) throw new Error(`Missing initial agent account for ${agent} in ${source}`);
    }

    return accounts;
}

function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

/** Keeps the first account per unique key; later duplicates are reported and skipped. */
function claimUniqueKeys(account, claimedKeys, source) {
    const keys = [`ID:${account.id}`, `name:${account.agent}/${account.name}`];
    if (account.kind === DIRECTORY_ACCOUNT_KIND) keys.push(`directory:${directoryComparisonKey(account.configDirectory)}`);
    const duplicate = keys.find((key) => claimedKeys.has(key));
    if (duplicate) throw new Error(`Duplicate agent account ${duplicate} in ${source}`);
    for (const key of keys) claimedKeys.add(key);
}

/**
 * Tolerant variant for reading saved accounts: an invalid or duplicate account is skipped with a
 * warning instead of blocking every account, and a provider that gained account support gets its
 * initial account. A missing collection resolves to the initial accounts without warnings.
 */
export function normalizeAgentAccounts(value, source) {
    if (value === undefined) return { accounts: accountAgents().map((agent) => initialAgentAccount(agent)), warnings: [] };
    const warnings = [];
    const entries = Array.isArray(value) ? value : [];
    if (!Array.isArray(value)) warnings.push(`Invalid agent accounts in ${source}; using the initial accounts`);
    const accounts = [];
    const claimedKeys = new Set();
    for (const [index, entry] of entries.entries()) {
        try {
            const account = validateAgentAccount(entry, `${source}[${index}]`);
            claimUniqueKeys(account, claimedKeys, source);
            accounts.push(account);
        } catch (error) {
            warnings.push(`Skipped agent account: ${errorMessage(error)}`);
        }
    }
    const missingInitialAccounts = accountAgents()
        .filter((agent) => !accounts.some((account) => account.agent === agent && account.kind === INITIAL_ACCOUNT_KIND))
        .map((agent) => initialAgentAccount(agent, uniqueInitialAccountName(accounts, agent)));

    return { accounts: [...accounts, ...missingInitialAccounts], warnings };
}

/** Accounts usable for runs and schedules; invalid saved accounts never block the valid ones. */
export function resolveAgentAccounts(value, source) {
    return normalizeAgentAccounts(value, source).accounts;
}

export function findAgentAccount(accounts, accountId) {
    return accounts.find(({ id }) => id === accountId) ?? null;
}

/**
 * Session-bound operations (compaction, native fork) must run with the exact account that owns the
 * provider session; the session does not exist under another account's credentials.
 */
export function requireSessionAgentAccount(accounts, agent, accountId) {
    const account = findAgentAccount(accounts, accountId);
    if (account?.agent === agent) return account;
    const error = new Error(`The ${agent} account this conversation used (${accountId}) no longer exists. `
        + 'Select another account and send a prompt to continue the conversation.');
    error.code = 'missing-session-account';
    throw error;
}

/**
 * Resolves the account for an agent. A removed account falls back to the configured default and
 * then the initial account. An account owned by another agent remains an error.
 */
export function resolveAgentAccount(accounts, agent, accountId, defaultAccountId) {
    if (!supportsAgentAccounts(agent)) {
        if (accountId !== undefined) throw new Error(`Agent profile does not support accounts: ${agent}`);

        return null;
    }
    const candidateIds = [...new Set([
        accountId,
        defaultAccountId,
        initialAgentAccountId(agent),
    ].filter((candidateId) => candidateId !== undefined))];
    for (const candidateId of candidateIds) {
        const account = findAgentAccount(accounts, candidateId);
        if (!account) continue;
        if (account.agent !== agent) {
            throw new Error(`Agent account ${candidateId} belongs to ${account.agent}, not ${agent}`);
        }

        return account;
    }

    throw new Error(`Missing initial agent account for ${agent}`);
}
