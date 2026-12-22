import type { TargetContext } from "@/contextChoices";
import type { ContextQueryData, ContextQueryResult } from "@/contextQuery";
import type { AgentConnectionState } from "./targetAccess";
import type { LaunchConfiguration } from "./launchJson";
import type { Field } from "./schema";

/** Sent to the launch form when it starts and after every change of launch.json. */
export interface StateMessage {
    type: "state";
    fields: Field[];
    configurations: LaunchConfiguration[];
    /** Set if launch.json cannot be read, configurations is then empty. */
    error?: string;
    /** Position of a configuration to select, for example one just added. */
    select?: number;
    /** Host paths that do not exist, as "<configuration index>:<JsonPath joined by />". */
    missingPaths: string[];
    /** Agents (see agentAddress) a Simics Target Debug session runs on or is starting on. */
    busyAgents: string[];
    /** Agents whose contexts the editor can read, from a running session or with Target Access. */
    readableAgents: string[];
    /** Agents the editor may connect to by itself (Target Access), see agentAddress. */
    allowedAgents: string[];
    /** The state of the editor's own connection per agent address, for agents it has one to. */
    agentConnections: Record<string, AgentConnectionState>;
}

/** What the extension replies to each request of the launch form, by the type of the request. */
export interface ReplyValues {
    /** The contexts of the configuration's agent to check. */
    listContexts: TargetContext[];
    /** What to complete a context query with. */
    contextQueryData: ContextQueryData;
    /** What the agent selects with a query; undefined if the agent cannot be read or cannot tell. */
    runContextQuery: ContextQueryResult | undefined;
}

/** The value of a reply, or why there is none. */
export type Reply<T> = { value: T } | { error: string };

/** The reply to a request of the launch form, with the type and requestId of the request. */
export type ReplyMessage = {
    [T in keyof ReplyValues]: { type: T; requestId: number } & Reply<ReplyValues[T]>;
}[keyof ReplyValues];

export type ExtensionMessage = StateMessage | ReplyMessage;

export type JsonPath = (string | number)[];

/** The requests of the launch form, each answered with a ReplyMessage. */
export type RequestMessage =
    /** List the contexts of the configuration's agent; `idsOnly` if only IDs can be typed instead. */
    | { type: "listContexts"; index: number; name: string; requestId: number; idsOnly: boolean }
    /** Get what to complete a context query with, from the configuration's agent if it can be read. */
    | { type: "contextQueryData"; index: number; name: string; requestId: number; parentQuery: string }
    /** Get what the configuration's agent selects with `query`. */
    | { type: "runContextQuery"; index: number; name: string; requestId: number; query: string };

/**
 * Sent by the launch form. `index` and `name` say which configuration the
 * form showed, so a change is refused if launch.json changed under the form.
 */
export type WebviewMessage =
    | { type: "ready" }
    | { type: "set"; index: number; name: string; path: JsonPath; value: unknown }
    | { type: "remove"; index: number; name: string; path: JsonPath }
    /** Pick a file or folder for the path attribute at `path`. */
    | { type: "browse"; index: number; name: string; path: JsonPath; pick: "file" | "folder" }
    | RequestMessage
    | { type: "add" }
    | { type: "duplicate"; index: number; name: string }
    | { type: "delete"; index: number; name: string }
    | { type: "deleteAll"; configurations: { index: number; name: string }[] }
    | { type: "start"; index: number; name: string }
    /** Allow or forbid the editor to connect to the agent at `address` by itself. */
    | { type: "setTargetAccess"; address: string; allowed: boolean }
    /** Read the contexts of the agent at `address` again, and connect first if not connected. */
    | { type: "readContextsAgain"; address: string }
    | { type: "openSettings" }
    | { type: "openText" };
