/*
 * Reads the contexts of a TCF agent for the context pickers. No vscode
 * dependency, so that a client with its own connection to the agent can use
 * it too, not only the debug adapter.
 *
 * The client keeps the RunControl contexts it has read; this module adds the
 * ContextQuery service and the full names of the contexts to them.
 */

import { TcfChannel } from "./tcf/channel";
import { RunControlContext } from "./tcf/services/runControl";
import { TargetContext } from "./contextChoices";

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
 * Which contexts TargetContexts.list returns: those with state, those that
 * are their own symbol group and can be suspended (cores and processes, for
 * symbol files and path map rules), or all.
 */
export type ContextListFilter = "stateful" | "symbolGroups" | "all";

/** Lists the contexts of an agent. Without a channel, only the known contexts are used. */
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
}
