import type {
    ExtensionMessage,
    Reply,
    ReplyMessage,
    ReplyValues,
    RequestMessage,
    WebviewMessage,
} from "@/launchSettings/protocol";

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
const pending = new Map<number, (reply: ReplyMessage) => void>();

onMessage((message) => {
    if (message.type !== "state") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
    }
});

/** The requests by type, without the requestId that request() adds. */
type Requests = { [M in RequestMessage as M["type"]]: Omit<M, "requestId"> };

/** Sends a request to the extension and returns its reply. */
export function request<T extends keyof Requests>(message: Requests[T] & { type: T }): Promise<Reply<ReplyValues[T]>> {
    const requestId = ++lastRequestId;
    return new Promise((resolve) => {
        pending.set(requestId, (reply) => resolve(reply as Reply<ReplyValues[T]>));
        post({ ...message, requestId } as unknown as RequestMessage);
    });
}

/** The state VS Code keeps while the webview is hidden or reloaded. */
export function loadState<T>(): Partial<T> {
    return (api.getState() as Partial<T> | undefined) ?? {};
}

export function saveState(state: unknown): void {
    api.setState(state);
}
