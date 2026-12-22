/*
 * The Target Access setting of the launch configurations editor: the agent
 * addresses (host:port, see agentAddress) the editor may connect to by
 * itself. No vscode dependency.
 *
 * The list is kept in the workspace state, so it is saved for this user and
 * workspace and not shared through launch.json.
 */

/** The workspace state key of the allowed addresses. */
export const TARGET_ACCESS_KEY = "simics-target-debug.launchSettings.targetAccess";

/** The state of the editor's own connection to an agent, see AgentConnection. */
export type AgentConnectionState =
    { state: "connecting" } | { state: "connected"; contexts: number } | { state: "failed"; error: string };

/** Returns the allowed addresses in a stored value, without values that are not strings. */
export function allowedAgents(stored: unknown): string[] {
    return Array.isArray(stored) ? [...new Set(stored.filter((a): a is string => typeof a === "string"))] : [];
}

/** Returns `allowed` with `address` added or removed. */
export function withTargetAccess(allowed: readonly string[], address: string, allow: boolean): string[] {
    if (allow) {
        return allowed.includes(address) ? [...allowed] : [...allowed, address];
    }
    return allowed.filter((a) => a !== address);
}

/** Where the editor reads the contexts of an agent from. */
export type ContextSource = "session" | "connection";

/**
 * Returns where to read the contexts of the agent at `address` from: a
 * running debug session to it, else the editor's own connection if Target
 * Access allows it, else undefined.
 */
export function contextSource(
    address: string,
    sessionAgents: readonly string[],
    allowed: readonly string[],
): ContextSource | undefined {
    if (sessionAgents.includes(address)) {
        return "session";
    }
    return allowed.includes(address) ? "connection" : undefined;
}

/** Returns the addresses of the agents whose contexts the editor can read, see contextSource. */
export function readableAgents(sessionAgents: readonly string[], allowed: readonly string[]): string[] {
    return [...new Set([...sessionAgents, ...allowed])];
}
