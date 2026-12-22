/*
 * Reads the contexts of a TCF agent for the context pickers and context
 * queries. No vscode dependency, so that a client with its own connection to
 * the agent can use it too, not only the debug adapter.
 *
 * The client keeps the RunControl contexts it has read; this module adds the
 * ContextQuery service and the full names of the contexts to them.
 */

import { TcfChannel, TcfError, formatTcfError } from "./tcf/channel";
import { RunControlContext } from "./tcf/services/runControl";
import { TargetContext } from "./contextChoices";
import {
    ContextQueryData,
    ContextQueryResult,
    DEFAULT_QUERY_ATTRIBUTES,
    contextQueryMatches,
    partContextsQuery,
} from "./contextQuery";

export type ContextsChannel = Pick<TcfChannel, "hasService" | "command">;

/** The RunControl contexts a client has read. */
export interface KnownContexts {
    /** The IDs in the order the contexts were found. */
    readonly order: readonly string[];
    get(id: string): RunControlContext | undefined;
}

/** Returns the full name of a context, built from the names of its ancestors. */
export function contextFullName(id: string, get: (id: string) => RunControlContext | undefined): string {
    const names: string[] = [];
    for (let c = get(id); c; c = c.ParentID ? get(c.ParentID) : undefined) {
        names.unshift(c.Name ?? c.ID);
    }
    return names.length > 0 ? names.join(".") : id;
}

/**
 * Returns true if the context has no state and an ancestor has, such as the
 * register groups the Simics agent adds below a processor (CPUID, MSR).
 */
export function isInnerContext(id: string, get: (id: string) => RunControlContext | undefined): boolean {
    const ctx = get(id);
    if (!ctx || ctx.HasState) {
        return false;
    }
    const seen = new Set([id]);
    for (let p = ctx.ParentID; p !== undefined && !seen.has(p); p = get(p)?.ParentID) {
        seen.add(p);
        if (get(p)?.HasState) {
            return true;
        }
    }
    return false;
}

/**
 * Returns the software contexts among `ids`, such as the processes and threads
 * of Simics OS awareness: those whose CPUGroup is another context, and the
 * parent of each such context whose parent is not one, such as a Simics
 * `software` object. There are none if the agent reports no CPUGroup.
 */
export function softwareContextIds(
    ids: readonly string[],
    get: (id: string) => RunControlContext | undefined,
): Set<string> {
    const software = new Set(
        ids.filter((id) => {
            const group = get(id)?.CPUGroup;
            return group !== undefined && group !== id;
        }),
    );
    const roots = [...software]
        .map((id) => get(id)?.ParentID)
        .filter((parent): parent is string => parent !== undefined && !software.has(parent));
    return new Set([...software, ...roots]);
}

/**
 * Which contexts TargetContexts.list returns: those with state, those that
 * are their own symbol group and can be suspended (cores and processes, for
 * symbol files and path map rules), or all.
 */
export type ContextListFilter = "stateful" | "symbolGroups" | "all";

/** Lists and queries the contexts of an agent. Without a channel, only the known contexts are used. */
export class TargetContexts {
    constructor(
        private readonly channel: ContextsChannel | undefined,
        private readonly contexts: KnownContexts,
    ) {}

    /**
     * Returns the known contexts that pass `filter`. The contexts with state
     * are those the agent's ContextQuery service selects, if it has one.
     */
    async list(filter: ContextListFilter): Promise<TargetContext[]> {
        let ids: readonly string[];
        if (filter === "all") {
            ids = this.contexts.order;
        } else if (filter === "symbolGroups") {
            // A context query cannot compare two attributes, so SymbolsGroup=ID is checked here.
            ids = this.contexts.order.filter((id) => {
                const ctx = this.contexts.get(id);
                return ctx?.SymbolsGroup === id && ctx.CanSuspend === true;
            });
        } else if (this.channel?.hasService("ContextQuery")) {
            const [result] = await this.channel.command("ContextQuery", "query", "HasState=true");
            if (!Array.isArray(result) || !result.every((id) => typeof id === "string")) {
                throw new Error("Invalid ContextQuery.query response");
            }
            ids = result;
        } else {
            ids = this.contexts.order.filter((id) => this.contexts.get(id)?.HasState === true);
        }
        return ids.map((id) => ({ id, name: contextFullName(id, (i) => this.contexts.get(i)) }));
    }

    /**
     * Returns the attributes and contexts to complete a context query with,
     * and the contexts a part after `parentQuery` can select. With
     * `filter`, the contexts are those `list` returns and their ancestors, so
     * that a path to them can be typed; else all but the inner contexts.
     */
    async queryData(parentQuery: string, filter?: "symbolGroups"): Promise<ContextQueryData> {
        const strings = (value: unknown) =>
            Array.isArray(value) && value.every((v) => typeof v === "string") ? value : undefined;
        const get = (id: string) => this.contexts.get(id);
        const offered = filter && this.withAncestors((await this.list(filter)).map((c) => c.id));
        const software = softwareContextIds(this.contexts.order, get);
        const data: ContextQueryData = {
            attributes: DEFAULT_QUERY_ATTRIBUTES,
            contexts: this.contexts.order
                .filter((id) => (offered ? offered.has(id) : !isInnerContext(id, get)))
                .map((id) => ({ id, name: get(id)?.Name, ...(software.has(id) && { software: true }) })),
        };
        const channel = this.channel;
        if (!channel?.hasService("ContextQuery")) {
            return data;
        }
        const [names] = await channel.command("ContextQuery", "getAttrNames").catch(() => [undefined]);
        data.attributes = strings(names) ?? data.attributes;
        const query = partContextsQuery(parentQuery);
        if (query !== undefined) {
            const [ids] = await channel.command("ContextQuery", "query", query).catch(() => [undefined]);
            data.partContextIds = strings(ids);
        }
        return data;
    }

    private withAncestors(ids: readonly string[]): Set<string> {
        const result = new Set<string>();
        for (const id of ids) {
            for (
                let p: string | undefined = id;
                p !== undefined && !result.has(p);
                p = this.contexts.get(p)?.ParentID
            ) {
                result.add(p);
            }
        }
        return result;
    }

    /** Returns the contexts the agent selects with `query`, or the agent's reason to refuse it. */
    async runQuery(query: string): Promise<ContextQueryResult> {
        const channel = this.channel;
        if (!channel?.hasService("ContextQuery")) {
            throw new Error("The TCF agent does not provide the ContextQuery service");
        }
        let ids: unknown;
        try {
            [ids] = await channel.command("ContextQuery", "query", query);
        } catch (err) {
            if (err instanceof TcfError && !err.unsupported && err.data !== undefined) {
                return { error: formatTcfError(err.data), matches: [] };
            }
            throw err;
        }
        if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
            throw new Error("Invalid ContextQuery.query response");
        }
        const get = (id: string) => this.contexts.get(id);
        const matches = contextQueryMatches(ids, get, this.contexts.order).map((m) =>
            isInnerContext(m.id, get) ? { ...m, inner: true } : m,
        );
        return { matches };
    }
}
