/*
 * The launch configurations editor's own connection to a TCF agent, to list
 * and query the agent's contexts when no debug session to it runs. No vscode
 * dependency.
 *
 * The connection only reads: RunControl getChildren and getContext, and the
 * ContextQuery service. It never resumes, suspends or writes to the target.
 *
 * The RunControl contexts are read once after connecting, and again on
 * request. Every command fails after the configuration's connect timeout, so
 * an agent that does not answer cannot keep the editor waiting.
 */

import type { TargetContext } from "@/contextChoices";
import { type ContextQueryData, type ContextQueryResult, DEFAULT_QUERY_ATTRIBUTES } from "@/contextQuery";
import { ContextsChannel, TargetContexts } from "@/targetContexts";
import { TcfChannel } from "@/tcf/channel";
import { RunControlContext, RunControlService } from "@/tcf/services/runControl";
import { agentAddress } from "./schema";
import type { AgentConnectionState } from "./targetAccess";

/** The port of the debug session when the configuration has none. */
export const DEFAULT_PORT = 1534;

/** The connect timeout of the debug session when the configuration has none. */
export const DEFAULT_TIMEOUT_MS = 10000;

/** Where a launch configuration connects to. */
export interface AgentEndpoint {
    /** host:port, see agentAddress. */
    address: string;
    host: string;
    port: number;
    timeoutMs: number;
}

/** Returns the agent a configuration connects to, with the same defaults as the debug session. */
export function agentEndpoint(values: Record<string, unknown>): AgentEndpoint {
    const { host, port, connectTimeout } = values;
    return {
        address: agentAddress(values),
        host: String(host ?? "localhost"),
        port: Number(port ?? DEFAULT_PORT),
        timeoutMs: typeof connectTimeout === "number" ? connectTimeout : DEFAULT_TIMEOUT_MS,
    };
}

/** A read-only connection to one agent and the RunControl contexts read from it. */
export class AgentConnection {
    private channel: TcfChannel | undefined;
    private contexts = new Map<string, RunControlContext>();
    private order: string[] = [];
    private current: AgentConnectionState = { state: "connecting" };
    private updating: Promise<void> | undefined;
    private closed = false;

    constructor(
        readonly endpoint: AgentEndpoint,
        private readonly onChange: (state: AgentConnectionState) => void = () => undefined,
    ) {}

    get state(): AgentConnectionState {
        return this.current;
    }

    /** Connects and reads the contexts, unless connected already. Failures are reported in the state. */
    connect(): Promise<void> {
        return this.channel?.isOpen ? (this.updating ?? Promise.resolve()) : this.update();
    }

    /** Reads the contexts again, and connects first if the connection was lost or failed. */
    readAgain(): Promise<void> {
        return this.update();
    }

    /** Returns the contexts that symbol files and path map rules can apply to, see TargetContexts.list. */
    async list(): Promise<TargetContext[]> {
        return this.targetContexts().list("symbolGroups");
    }

    /** Returns what to complete a context query with, see TargetContexts.queryData. */
    async queryData(parentQuery: string): Promise<ContextQueryData> {
        return this.targetContexts().queryData(parentQuery, "symbolGroups");
    }

    /** Returns what the agent selects with `query`, see TargetContexts.runQuery. */
    async runQuery(query: string): Promise<ContextQueryResult> {
        return this.targetContexts().runQuery(query);
    }

    /** Closes the connection. It reports no more state changes. */
    close(): void {
        this.closed = true;
        this.channel?.close();
    }

    private update(): Promise<void> {
        this.updating ??= this.connectAndRead().finally(() => {
            this.updating = undefined;
        });
        return this.updating;
    }

    private async connectAndRead(): Promise<void> {
        const { address, host, port, timeoutMs } = this.endpoint;
        try {
            let channel = this.channel;
            if (!channel?.isOpen) {
                this.setState({ state: "connecting" });
                if (!Number.isInteger(port) || port < 1 || port > 65535) {
                    throw new Error(`Invalid port in ${address}`);
                }
                channel = new TcfChannel();
                this.channel = channel;
                channel.on("close", () => {
                    if (this.channel === channel && this.current.state === "connected") {
                        this.setState({ state: "failed", error: "The agent closed the connection." });
                    }
                });
                await channel.connect(host, port, timeoutMs);
            }
            await this.readContexts(timedChannel(channel, timeoutMs));
            this.setState({ state: "connected", contexts: this.order.length });
        } catch (err) {
            this.setState({ state: "failed", error: err instanceof Error ? err.message : String(err) });
        }
    }

    private async readContexts(channel: ContextsChannel): Promise<void> {
        const contexts = new Map<string, RunControlContext>();
        let order: string[] = [];
        if (channel.hasService(RunControlService.NAME)) {
            const rc = new RunControlService({ command: channel.command, onEvent: () => () => undefined });
            const visit = async (parentId: string | null): Promise<string[]> => {
                const ids = await rc.getChildren(parentId);
                const subtrees = await Promise.all(
                    ids.map(async (id) => {
                        const [ctx, children] = await Promise.all([rc.getContext(id), visit(id)]);
                        contexts.set(id, ctx);
                        return [id, ...children];
                    }),
                );
                return subtrees.flat();
            };
            order = await visit(null);
        }
        this.contexts = contexts;
        this.order = order;
    }

    private targetContexts(): TargetContexts {
        const channel = this.channel;
        if (this.current.state !== "connected" || !channel?.isOpen) {
            throw new Error(`Not connected to the TCF agent at ${this.endpoint.address}`);
        }
        return new TargetContexts(timedChannel(channel, this.endpoint.timeoutMs), {
            order: this.order,
            get: (id) => this.contexts.get(id),
        });
    }

    private setState(state: AgentConnectionState): void {
        if (!this.closed) {
            this.current = state;
            this.onChange(state);
        }
    }
}

/** At most one connection per agent address. */
export class AgentConnections {
    private readonly connections = new Map<string, AgentConnection>();

    constructor(private readonly onChange: (address: string) => void = () => undefined) {}

    /** Returns the connection to the endpoint's agent, and starts connecting if there is none. */
    open(endpoint: AgentEndpoint): AgentConnection {
        let connection = this.connections.get(endpoint.address);
        if (!connection) {
            connection = new AgentConnection(endpoint, () => this.onChange(endpoint.address));
            this.connections.set(endpoint.address, connection);
            void connection.connect();
        }
        return connection;
    }

    /** Returns the connection to `address`, if there is one. */
    get(address: string): AgentConnection | undefined {
        return this.connections.get(address);
    }

    /** Closes the connections to the agents that are not in `used`. */
    closeUnused(used: Iterable<string>): void {
        const keep = new Set(used);
        for (const [address, connection] of this.connections) {
            if (!keep.has(address)) {
                connection.close();
                this.connections.delete(address);
            }
        }
    }

    closeAll(): void {
        this.closeUnused([]);
    }
}

/** Reads the contexts of an agent, from a debug session to it or from the editor's own connection. */
export interface ContextReader {
    /** Throws if the contexts cannot be listed. */
    list(): Promise<TargetContext[]>;
    /** Falls back to the attributes most agents have. */
    queryData(parentQuery: string): Promise<ContextQueryData>;
    /** Returns undefined if the agent cannot tell. */
    runQuery(query: string): Promise<ContextQueryResult | undefined>;
}

/**
 * Reads from `connection` once it has connected. Listing the contexts
 * connects again after a failure, completions and queries do not, so typing
 * does not make the editor connect over and over.
 */
export function connectionReader(connection: AgentConnection): ContextReader {
    const connected = async (reconnect: boolean) => {
        if (reconnect || connection.state.state !== "failed") {
            await connection.connect();
        }
        const state = connection.state;
        if (state.state === "failed") {
            throw new Error(state.error);
        }
        return connection;
    };
    return {
        list: async () => (await connected(true)).list(),
        queryData: async (parentQuery) => {
            try {
                return await (await connected(false)).queryData(parentQuery);
            } catch {
                return { attributes: DEFAULT_QUERY_ATTRIBUTES, contexts: [] };
            }
        },
        runQuery: async (query) => {
            try {
                return await (await connected(false)).runQuery(query);
            } catch {
                return undefined;
            }
        },
    };
}

/** Returns `channel` with commands that fail if the agent does not reply within `timeoutMs`. */
function timedChannel(channel: TcfChannel, timeoutMs: number): ContextsChannel {
    return {
        hasService: (name) => channel.hasService(name),
        command: (service, command, ...args) =>
            new Promise((resolve, reject) => {
                const timer = setTimeout(
                    () => reject(new Error(`${service}.${command}: no reply within ${timeoutMs} ms`)),
                    timeoutMs,
                );
                channel.command(service, command, ...args).then(
                    (reply) => {
                        clearTimeout(timer);
                        resolve(reply);
                    },
                    (err: unknown) => {
                        clearTimeout(timer);
                        reject(err instanceof Error ? err : new Error(String(err)));
                    },
                );
            }),
    };
}
