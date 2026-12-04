import type { ContextQueryData, ContextQueryResult } from "@/contextQuery";
import type { ExtensionMessage, WebviewMessage } from "@/launchSettings/protocol";

interface VsCodeApi {
    postMessage(message: WebviewMessage): void;
    getState(): unknown;
    setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const api = acquireVsCodeApi();

export function post(message: WebviewMessage): void {
    api.postMessage(message);
}

export function onMessage(handler: (message: ExtensionMessage) => void): () => void {
    const listener = (e: MessageEvent<ExtensionMessage>) => handler(e.data);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
}

let lastRequestId = 0;
const pendingQueryData = new Map<number, (data: ContextQueryData) => void>();
const pendingQueryResults = new Map<number, (result: ContextQueryResult | undefined) => void>();

onMessage((message) => {
    if (message.type === "contextQueryData") {
        pendingQueryData.get(message.requestId)?.(message.data);
        pendingQueryData.delete(message.requestId);
    } else if (message.type === "contextQueryResult") {
        pendingQueryResults.get(message.requestId)?.(message.result);
        pendingQueryResults.delete(message.requestId);
    }
});

/** Asks the extension what to complete a context query of the configuration with. */
export function requestContextQueryData(index: number, name: string, parentQuery: string): Promise<ContextQueryData> {
    const requestId = ++lastRequestId;
    return new Promise((resolve) => {
        pendingQueryData.set(requestId, resolve);
        post({ type: "contextQueryData", index, name, requestId, parentQuery });
    });
}

/** Asks the extension what a session to the configuration's agent selects with `query`. */
export function requestContextQueryResult(
    index: number,
    name: string,
    query: string,
): Promise<ContextQueryResult | undefined> {
    const requestId = ++lastRequestId;
    return new Promise((resolve) => {
        pendingQueryResults.set(requestId, resolve);
        post({ type: "runContextQuery", index, name, requestId, query });
    });
}

/** The state VS Code keeps while the webview is hidden or reloaded. */
export function loadState<T>(): Partial<T> {
    return (api.getState() as Partial<T> | undefined) ?? {};
}

export function saveState(state: unknown): void {
    api.setState(state);
}
